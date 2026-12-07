import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.join(__dirname, '..', 'dist');

const API_KEY = process.env.API_KEY;
const API_BASE_URL = process.env.API_BASE_URL || 'https://ai-api.k8s.plzen.eu/v1';
const PORT = process.env.PORT || 3001;

if (!API_KEY) {
    console.error('Missing API_KEY in .env');
    process.exit(1);
}

const app = express();
app.disable('x-powered-by');
// Deployed behind one reverse proxy (Render / Docker host): trust its X-Forwarded-For so req.ip is the real client. TRUST_PROXY=0 turns this off.
app.set('trust proxy', Number.parseInt(process.env.TRUST_PROXY ?? '1', 10) || false);
app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
});

// The GitHub Pages build (static, no backend of its own) calls this server cross-origin
// as a fallback, so /api/* needs CORS headers - same-origin use (Render serving its own
// dist/) doesn't send an Origin header and is unaffected. Local frontend-only dev
// (`npm run dev-nolog` without the local API server) falls back the same way, from
// whatever port Vite picks, so localhost/127.0.0.1 on any port is allowed too.
const ALLOWED_ORIGINS = ['https://miky8745.github.io'];
const isLocalDevOrigin = origin => /^https?:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin);
app.use('/api', (req, res, next) => {
    const origin = req.headers.origin;
    if (origin && (ALLOWED_ORIGINS.includes(origin) || isLocalDevOrigin(origin))) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
});

app.use(express.json({ limit: '256kb' }));

app.get('/api/models', async (_req, res) => {
    let upstream;
    try {
        upstream = await fetch(`${API_BASE_URL}/models`, {
            headers: { Authorization: `Bearer ${API_KEY}` }
        });
    } catch (err) {
        return res.status(502).json({ error: 'Failed to reach model API', detail: String(err) });
    }

    const text = await upstream.text();
    if (!upstream.ok) {
        console.error(`GET /models -> ${upstream.status}: ${text}`);
        return res.status(upstream.status).json({ error: 'Upstream error', detail: text });
    }

    try {
        res.status(upstream.status).json(JSON.parse(text));
    } catch {
        res.status(502).json({ error: 'Upstream returned non-JSON response', detail: text });
    }
});

// Per-IP fixed-window limit so one runaway client can't burn the shared AI quota. A whole class
// often shares one school IP, hence the generous default; tune with CHAT_RATE_LIMIT_PER_MIN (0 = off).
const CHAT_LIMIT = Number.parseInt(process.env.CHAT_RATE_LIMIT_PER_MIN ?? '600', 10);
const chatHits = new Map(); // ip -> { count, resetAt }
setInterval(() => {
    const now = Date.now();
    for (const [ip, h] of chatHits) if (h.resetAt <= now) chatHits.delete(ip);
}, 60_000).unref();
function chatRateLimit (req, res, next) {
    if (!(CHAT_LIMIT > 0)) return next();
    const now = Date.now();
    let h = chatHits.get(req.ip);
    if (!h || h.resetAt <= now) { h = { count: 0, resetAt: now + 60_000 }; chatHits.set(req.ip, h); }
    if (++h.count > CHAT_LIMIT) {
        res.setHeader('Retry-After', String(Math.ceil((h.resetAt - now) / 1000)));
        return res.status(429).json({ error: 'Too many requests - wait a moment and try again' });
    }
    next();
}

app.post('/api/chat', chatRateLimit, async (req, res) => {
    const { messages, model, tools, tool_choice, verifier } = req.body || {};

    if (!Array.isArray(messages)) {
        return res.status(400).json({ error: 'messages must be an array' });
    }

    // Stop the (paid) upstream stream as soon as the browser goes away.
    const abort = new AbortController();
    res.on('close', () => { if (!res.writableEnded) abort.abort(); });

    try {
        const upstream = await fetch(`${API_BASE_URL}/chat/completions`, {
            method: 'POST',
            signal: abort.signal,
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${API_KEY}`
            },
            body: JSON.stringify({
                // verifier = the second model that checks texts written by the main one (e.g. the certificate summary is pure Czech).
                model: verifier ? (process.env.VERIFY_MODEL_NAME || process.env.QWEN_MODEL || 'qwen3') : (model || process.env.MODEL_NAME),
                messages,
                stream: true,
                ...(tools ? { tools, tool_choice: tool_choice ?? 'auto' } : {})
            })
        });

        if (!upstream.ok || !upstream.body) {
            const text = await upstream.text().catch(() => '');
            console.error(`POST /chat/completions -> ${upstream.status}: ${text}`);
            if (upstream.status === 429) {
                return res.status(429).json({ error: 'Rate limit exceeded (600k tokens/min per team) — wait a bit and try again', detail: text });
            }
            return res.status(upstream.status || 502).json({ error: 'Upstream error', detail: text });
        }

        res.setHeader('Content-Type', 'text/event-stream');
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Connection', 'keep-alive');
        res.flushHeaders();

        for await (const chunk of upstream.body) {
            res.write(chunk);
        }
        res.end();
    } catch (err) {
        if (!res.headersSent) {
            res.status(502).json({ error: 'Failed to reach model API', detail: String(err) });
        } else {
            res.end();
        }
    }
});

// ---- Worksheets (stored data: src/data/worksheets.json, two levels: lehci = 10-12, tezsi = 13-15) ----
// The teacher's page downloads the stored worksheet instead of asking the AI each time; edit the JSON to change it.
const worksheetsFile = path.join(__dirname, '..', 'src', 'data', 'worksheets.json');
app.get('/api/worksheets/:level', (req, res) => {
    try {
        const all = JSON.parse(fs.readFileSync(worksheetsFile, 'utf8'));
        const sheet = all[req.params.level];
        if (!sheet) return res.status(404).json({ error: 'unknown worksheet level' });
        res.json(sheet);
    } catch (err) {
        res.status(500).json({ error: 'worksheets unavailable', detail: String(err) });
    }
});

// ---- Players & progress (in-memory) ----
const TOTAL_TASKS = 9;
const players = new Map(); // id -> player
let nextPlayerId = 1;

// Classes: every new game on the teacher side registers a fresh class; students join by its code.
const classes = new Map(); // id -> { id, skola, kategorie, createdAt }
const kicked = new Set();

// Classes and students survive a server restart: the state is kept in server/data/state.json (written shortly after every change).
const stateFile = path.join(__dirname, 'data', 'state.json');
let saveTimer = null;
function saveState () {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
        try {
            fs.mkdirSync(path.dirname(stateFile), { recursive: true });
            fs.writeFileSync(stateFile, JSON.stringify({ nextPlayerId, classes: [...classes.values()], players: [...players.values()], kicked: [...kicked] }));
        } catch (err) { console.warn('state not saved:', String(err)); }
    }, 300);
}
try {
    const saved = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    for (const c of saved.classes ?? []) classes.set(c.id, c);
    for (const p of saved.players ?? []) players.set(p.id, p);
    for (const k of saved.kicked ?? []) kicked.add(k);
    if (Number.isFinite(saved.nextPlayerId)) nextPlayerId = saved.nextPlayerId;
} catch { /* no saved state yet */ }
const CLASS_ID_RE = /^[A-Z0-9]{4,12}$/;
// Sanity caps so a single client can't grow the in-memory state (and state.json) without bound.
const MAX_CLASSES = 5000;
const MAX_PLAYERS_PER_CLASS = 200;
// Points can legitimately be negative (a trap taken costs points), maxima never are.
const clampPoints = (v) => Math.max(-1000, Math.min(1000, v));
const clampMax = (v) => Math.max(0, Math.min(1000, v));

app.post('/api/classes', (req, res) => {
    const { id, skola, kategorie } = req.body || {};
    if (typeof id !== 'string' || !CLASS_ID_RE.test(id)) return res.status(400).json({ error: 'invalid class id' });
    if (classes.has(id)) return res.status(409).json({ error: 'class already exists' });
    if (classes.size >= MAX_CLASSES) return res.status(503).json({ error: 'too many classes' });
    const cls = {
        id,
        skola: typeof skola === 'string' ? skola.trim().slice(0, 100) : '',
        kategorie: typeof kategorie === 'string' ? kategorie.slice(0, 20) : '',
        createdAt: Date.now()
    };
    classes.set(id, cls);
    saveState();
    res.status(201).json(cls);
});

app.get('/api/classes/:id', (req, res) => {
    const cls = classes.get(String(req.params.id).trim().toUpperCase());
    if (!cls) return res.status(404).json({ error: 'class not found' });
    res.json(cls);
});

const sameRoom = (p, skola, kategorie, trida) =>
    (!trida || p.trida === trida) &&
    (!skola || p.skola.toLowerCase() === String(skola).trim().toLowerCase()) &&
    (!kategorie || p.kategorie === kategorie);

app.get('/api/players', (req, res) => {
    const { skola, kategorie } = req.query;
    const trida = typeof req.query.trida === 'string' ? req.query.trida.trim().toUpperCase() : '';
    // Never list every student of every class: the class code is what scopes the roster.
    if (!trida) return res.status(400).json({ error: 'trida is required' });
    res.json({
        totalTasks: TOTAL_TASKS,
        players: [...players.values()].filter((p) => sameRoom(p, skola, kategorie, trida))
    });
});

app.post('/api/players', (req, res) => {
    const { name, trida } = req.body || {};
    if (typeof name !== 'string' || name.trim() === '') {
        return res.status(400).json({ error: 'name is required' });
    }
    const cls = typeof trida === 'string' ? classes.get(trida.trim().toUpperCase()) : null;
    if (!cls) return res.status(404).json({ error: 'class not found' });
    // Nicknames are unique within a class (case and surrounding spaces ignored).
    const wanted = name.trim().slice(0, 50).toLowerCase();
    if ([...players.values()].some((p) => p.trida === cls.id && p.name.toLowerCase() === wanted)) {
        return res.status(409).json({ error: 'nickname taken' });
    }
    if ([...players.values()].filter((p) => p.trida === cls.id).length >= MAX_PLAYERS_PER_CLASS) {
        return res.status(409).json({ error: 'class is full' });
    }
    const now = Date.now();
    const player = {
        id: String(nextPlayerId++),
        name: name.trim().slice(0, 50),
        trida: cls.id,
        skola: cls.skola,
        kategorie: cls.kategorie,
        completedTasks: 0,
        score: 0,
        maxScore: 0,
        gender: 'm',
        results: [],
        joinedAt: now,
        lastSeen: now
    };
    players.set(player.id, player);
    saveState();
    res.status(201).json(player);
});

// Removed players: their client learns it (410) and leaves the class instead of re-registering.
app.delete('/api/players/:id', (req, res) => {
    if (!players.delete(req.params.id)) return res.status(404).json({ error: 'player not found' });
    kicked.add(req.params.id);
    saveState();
    res.json({ ok: true });
});

app.delete('/api/players', (req, res) => {
    const trida = typeof req.query.trida === 'string' ? req.query.trida.trim().toUpperCase() : '';
    if (!trida) return res.status(400).json({ error: 'trida is required' });
    let removed = 0;
    for (const [id, p] of players) {
        if (p.trida === trida) { players.delete(id); kicked.add(id); removed++; }
    }
    if (removed) saveState();
    res.json({ removed });
});

app.patch('/api/players/:id/progress', (req, res) => {
    if (kicked.has(req.params.id)) return res.status(410).json({ error: 'player was removed' });
    const player = players.get(req.params.id);
    if (!player) return res.status(404).json({ error: 'player not found' });
    const { completedTasks, score, maxScore, gender, results } = req.body || {};
    if (gender === 'm' || gender === 'f') player.gender = gender;
    if (Array.isArray(results)) {
        const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
        player.results = results.slice(0, 20).map((r) => ({
            id: str(r?.id, 30),
            title: str(r?.title, 80),
            points: Number.isFinite(r?.points) ? clampPoints(r.points) : 0,
            max: Number.isFinite(r?.max) ? clampMax(r.max) : 0,
            note: str(r?.note, 600)
        }));
    }
    if (Number.isFinite(completedTasks)) {
        player.completedTasks = Math.max(0, Math.min(TOTAL_TASKS, Math.floor(completedTasks)));
    }
    if (Number.isFinite(score)) player.score = clampPoints(score);
    if (Number.isFinite(maxScore)) player.maxScore = clampMax(maxScore);
    player.lastSeen = Date.now();
    saveState();
    res.json(player);
});

if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get(/^(?!\/api).*/, (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
    });
}

app.listen(PORT, () => {
    console.log(`Chat API server listening on http://localhost:${PORT}`);
});
