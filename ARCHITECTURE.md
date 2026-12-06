# Architecture

Manipulodia is an educational game that teaches kids (and shows teachers/the
public) how online manipulation, scams and grooming work. A player walks
around a 2D pixel-art world (Phaser), can open an in-world "PC" into a mocked
phone/desktop UI (plain React pages imitating WhatsApp, SMS, Instagram,
TikTok, Facebook, YouTube, Google, etc.), and chats with AI-driven characters
(an old man in the park, older boys, online strangers/scammers) that score how
the player handled each encounter. Teachers get a dashboard to spin up a
class, watch live progress, and print certificates/diplomas for students who
score well enough.

## Stack

| Layer | Tech |
|---|---|
| UI framework | React 19 (no router library — see "Routing" below) |
| Game engine | Phaser 4 |
| Build tool | Vite 6 |
| Language | TypeScript 5.7 |
| Backend | Express 4 (Node, ESM) |
| AI | OpenAI-chat-compatible API, proxied server-side, streamed via SSE |
| Persistence | Browser `localStorage`/`sessionStorage` (per-player client state) + a single flat JSON file on the server (`server/data/state.json`, classes & players) |
| Styling | One global stylesheet (`public/style.css`), plus a few CSS files colocated with features (`apps.css`, `sms.css`, `guideDrawer.css`, `notify.css`, `InstagramPage.css`, `link.css`) |
| Fonts | Self-hosted via `@fontsource` (Press Start 2P, VT323, DM Sans) |
| Deployment | Static frontend → GitHub Pages; backend → Docker container (Render or any Docker host) |

This repo started from the official `phaser3-react-typescript` template; the
template's demo code has since been removed.

## Routing: no router, just `main.tsx`

There is no React Router / TanStack Router. `src/main.tsx` reads
`window.location.pathname` (via `routePath()` in `src/lib/basePath.ts`, which
strips a GitHub Pages repo-name prefix when present) and does a big
`if/else if` chain mounting exactly one top-level page component into
`#root`. Each "navigation" is a full `window.location.href = ...` page load,
not client-side routing — there is no single-page-app navigation between
top-level routes. State that must survive a reload (nickname, role, chosen
character, class code, chat history, etc.) is persisted to `localStorage`
(see `src/lib/session.ts`).

Because GitHub Pages is a static host with no server-side routing, any
unmatched path 404s there — `vite/config.prod.mjs` works around this by
copying the built `index.html` to `dist/404.html` (`spaFallback404` plugin),
so GitHub Pages serves the app shell (with a 404 HTTP status) for every path
and `main.tsx` still gets to route it client-side on load.

Top-level routes (non-exhaustive, see `src/main.tsx`):
- `/`, `/welcome` — landing page, pick a role
- `/zaci`, `/verejnost`, `*/postava` — "for students" / "for the public" flows, character picker
- `/ucitel`, `/ucitel/prehled` — teacher setup and live class dashboard
- `/play` — the Phaser game itself
- `/instagram`, `/snapchat`, `/odkaz` (phishing link page), `/tiktok`, `/whatsapp`, `/sms`, `/facebook`, `/youtube`, `/games`, `/music`, `/photos`, `/google` — the mocked "online world" apps (the last 9 are driven generically by `AppPage.tsx` + `appIds.ts`)
- `/navod`, `/gamemode`, `/dialog`, `/konec` — instructions, game-mode picker, a generic AI dialog screen, and the end-of-game certificate screen

## The game (Phaser side)

- `src/game/playMain.ts` boots the real scene (`PlayDemo`) into a fixed
  1024×768 canvas, mounted into `#game-container` by `PlayPage.tsx`.
- `src/game/scenes/PlayDemo.ts` is the single large scene: the player
  avatar, room/outdoor movement, the maze, the pen, the tree house, entering
  "the online world" (a static desktop image with clickable app tiles — see
  `createOnlineHotspots`), and the hacked/locked-PC state.
- `src/game/scenes/playdemo/*` are per-encounter mini-modules plugged into
  that scene: NPC dialog/story sequences (`storySequence.ts`, `introStory.ts`,
  `mazeStory.ts`, `hayStory.ts`), specific characters (`babka.ts`, `strejda.ts`,
  `bully.ts`, `momChat.ts`), animal interactions (`catInteraction.ts`,
  `treeCats.ts`, `penRabbits.ts`), hit-box bookkeeping (`borders.ts`,
  `characterSheets.ts`), and `debugTool.ts` (an in-scene tool for authoring
  hit-boxes against background art, gated behind a flag).
- `src/game/EventBus.ts` is a tiny Phaser-event-emitter-based bus used to
  cross the Phaser ⇄ React boundary (e.g. `computer-zone`, `bed-zone`,
  `online-world-state`, `story-dialog-state`) — React components
  (`ComputerButton`, `BedButton`, `StoryDialogBox`, `OnlineWorldButton`, etc.
  in `src/components/buttons`) subscribe to it instead of polling Phaser
  state directly.
- `src/game/smsBridge.ts` and `src/game/scenes/progressBridge.ts` push
  game-world events (an SMS arriving, a task completing) into the shared
  state the React side reads.
- All HUD chrome (movement joystick, buttons, dialog boxes, notifications,
  the "leave root" buttons) is plain React rendered as siblings/overlays of
  the canvas in `PlayPage.tsx`, positioned via CSS so it lines up with
  `game-stage`'s coordinate space (see `useStageFit.ts`).

### Mobile layout: the CSS "force landscape" trick

The stage is a fixed 1024×768 (4:3, landscape) canvas. On a coarse-pointer
portrait phone, `public/style.css` rotates the whole `#app.play-app` tree 90°
(`transform: rotate(90deg) translateY(-100%)`) so the limiting viewport
dimension becomes the generous one, making the stage render much larger
without the user actually turning their phone. `useStageFit.ts` computes the
`--stage-scale` CSS variable that `.game-stage` reads, swapping which
viewport axis caps the fit calculation to match this same rotation.

Because Phaser's own pointer-to-canvas mapping (`ScaleManager.transformX/Y`)
scales `pageX`/`pageY` independently per axis against the canvas's on-screen
bounding box — a model with no notion of rotation — this CSS trick alone
breaks every tap: Phaser computes the wrong canvas-local point whenever the
rotation is active. `src/game/rotatedTouchFix.ts` fixes this: a
window-level, capture-phase touch/mouse listener (installed in `PlayPage.tsx`)
that, only while the same rotated-portrait media query matches, rewrites each
event's `pageX`/`pageY` to whatever value makes Phaser's existing (otherwise
axis-swapped) formula reconstruct the correct point — before Phaser's own
bubble-phase listeners on the canvas ever see the event.

`TouchControls.tsx` (the on-screen joystick/interact button) is unaffected by
any of this: it never goes through Phaser's input system, reading raw
`clientX/clientY` against its own un-rotated DOM element instead (it is kept
a *sibling*, not a child, of the rotated `.game-stage` tree specifically so
its `position: fixed` math and touch handling stay simple).

## The "online world" apps (React side)

Once the player's avatar sits at the computer and enters the online world,
every clickable app tile is its own full page, not an in-game overlay:
`window.location.href` to `/whatsapp`, `/sms`, `/tiktok`, etc. Nine of these
(`tiktok`, `youtube`, `facebook`, `whatsapp`, `games`, `music`, `photos`,
`sms`, `google`) share one generic shell, `src/apps/AppPage.tsx`, driven by
`appIds.ts`; each renders its own component from `src/apps/*App.tsx`.
`whatsapp`/`sms` additionally get a right-hand "Návod" (guide) drawer
(`GuideDrawer.tsx`) walking the player through that app's goal.

Two apps are big enough to be standalone top-level pages instead:
`InstagramPage.tsx` (DMs + feed + follow requests, the main scam/grooming
simulation surface) and `SnapchatPage.tsx` (its own smaller case system,
`src/snapchat/cases.ts`).

`src/apps/dm.ts`-style chat state (actually `src/instagram/dm.ts`) backs both
the Instagram and WhatsApp/SMS conversations: persona definitions, message
history (persisted per-player in `localStorage`), and the glue to the AI
chat endpoint.

Faked "online danger" mechanics:
- `src/lib/hack.ts` — clicking a fake prize link can "hack" the in-fiction PC;
  while hacked, every app route bounces back to a lock screen
  (`showHackScreen` in `PlayDemo.ts`) until the player resets.
- `src/pages/LinkPage.tsx` (`/odkaz`) — the phishing-link landing page itself.
- `src/instagram/report.ts` / `src/apps/mamka.ts` — reporting a
  conversation and the "mom" chat/intervention flow.

## AI-driven characters & scoring

- `src/ai/chatApi.ts` — single client for `POST /api/chat`, shared by every
  AI persona; streams an SSE response from the server and reassembles it into
  one reply (plus any tool calls).
- `src/system_prompts/*.prompt` — the system prompts for each persona
  (`default`, `starik` = the old man, `vydiraci` = the blackmailer/extortion
  case), fetched by the chat layer.
- `src/instagram/judge.ts` — after an encounter reaches a clear outcome, asks
  the model to grade how the player handled it on a **-5..5** scale with a
  one-sentence Czech justification; ratings are cached in `localStorage` per
  contact and surfaced via `ContactRatingCard`/`ContactScoreToast`.
- `src/ai/review.ts` / `src/ai/sections.ts` / `src/ai/progress.ts` — track
  which of the game's tasks/sections are complete, aggregate a score, and
  periodically push it to the backend (`syncProgress`, a heartbeat started in
  `main.tsx`) so the teacher dashboard updates close to live.
- The server (`server/index.mjs`) proxies `/api/chat` to an upstream
  OpenAI-compatible endpoint (`API_BASE_URL`, configured for a university/city
  AI gateway in `.env.example`), injecting the server-held `API_KEY` so it
  never reaches the client. A **second, cheaper "verifier" model**
  (`verifier: true` in the request) double-checks model output that must come
  out in clean Czech (e.g. the certificate summary) before it's shown.

## Teacher / class flow & scoring

- `src/pages/UcitelPage.tsx` — a teacher creates a class (`POST /api/classes`,
  a short alphanumeric code), picks a difficulty/level.
  `src/components/TridaQr.tsx` renders that code as a scannable QR
  (`qrcode-generator`) students can join from; `TridaScanner.tsx` is the
  student-side camera scanner.
- `src/pages/UcitelPrehledPage.tsx` — live dashboard: polls
  `GET /api/players?trida=...` to list students in the class with completed
  tasks/score, lets the teacher remove a student (`DELETE /api/players/:id`,
  tracked server-side in a `kicked` set so that student's client gets a 410
  and leaves gracefully instead of re-registering) or the whole class, and
  bulk-downloads certificates/diplomas.
- `src/lib/certificate.ts` — `CERT_THRESHOLD` (currently 40%) decides whether
  a player's `score/maxScore` earns a certificate; also builds the
  printable certificate/diploma files for one or many players.
- `src/lib/worksheet.ts` + `src/data/worksheets.json` + `GET
  /api/worksheets/:level` — a static (hand-edited, not AI-generated per
  request) classroom worksheet the teacher can download per difficulty
  level.
- Server-side state (`classes`, `players`, a `kicked` set, `nextPlayerId`) is
  all in-memory `Map`/`Set`s, debounce-written to
  `server/data/state.json` (300ms after each change) and reloaded on boot —
  there is no real database. The Docker setup mounts a volume at
  `/app/server/data` so this file survives container restarts
  (`docker-compose.yml`).

## Client-side persistence model

There is no client-side database — everything is `localStorage`/
`sessionStorage` keys, namespaced with a `manipulodia-` prefix (see
`src/lib/session.ts`): role, nickname, gender (for Czech grammatical
agreement — `genderize()` picks `-l`/`-la`-style endings), class code, player
id, per-contact AI ratings, chat histories, "navod seen" flags, the hack
lock, etc. `resetGameState()`/`restartPlatform()` selectively clear this to
either fully restart or just restart the playthrough while keeping
role/class membership. Because state is per-browser, a student always resumes
on the same device; there is no cross-device sync beyond what the server
tracks (name, class, score).

## Build & deployment

- **Dev**: `npm run dev` (Vite dev server + anonymous Phaser telemetry ping
  via `log.js`) or `npm run dev:all` (same, plus the Express API server
  concurrently, so AI features work locally). Vite binds `host: true` so a
  phone on the same LAN can open the dev server directly (e.g. to scan a
  class QR code) — `vite/config.dev.mjs` computes that LAN URL and exposes it
  as `import.meta.env.VITE_LAN_ORIGIN`.
- **Build**: `npm run build` → static `dist/` (frontend only). Chunked so
  `phaser` is its own bundle (`manualChunks`); minified with `terser`
  (2 passes, comments stripped).
- **Static hosting**: GitHub Pages serves `dist/` directly (`base: './'` in
  Vite config, repo-name prefix handled by `basePath.ts`).
- **Backend hosting**: `Dockerfile` is a two-stage build — stage 1 `npm ci` +
  `npm run build-nolog` to produce `dist/`; stage 2 installs only prod deps,
  copies `server/`, `src/data/` (worksheets) and the built `dist/`, and runs
  `node server/index.mjs`, which both serves the static `dist/` and answers
  `/api/*`. This is meant to run on Render (or anywhere Docker runs) rather
  than GitHub Pages, since GitHub Pages can't run Node.
- **CORS**: `server/index.mjs` only sets `Access-Control-Allow-Origin` for
  `https://miky8745.github.io` and any `localhost`/`127.0.0.1` origin — the
  GitHub Pages build calls this server cross-origin as its AI backend; a
  same-origin deployment (Render serving its own `dist/`) doesn't need CORS
  at all and is unaffected.
- `scripts/generate-instagram.mjs` / `scripts/fetch-instagram-photos.mjs` are
  one-off content-authoring scripts (not part of the runtime) that generate
  `src/instagram/posts.json`/`credits.json` and fetch the photos they
  reference.
