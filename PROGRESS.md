# PROGRESS

## Done
- ESLint migrated to flat config (`eslint.config.mjs`); `lint` / `typecheck` scripts; both run in CI before the build.
- Fixed `CLASS_BLOCKED` regex in `storySequence.ts` (escapes were control characters, filter never matched).
- Server: abort upstream AI stream when the client disconnects; `DELETE /api/players` saves state once.
- Server endpoints smoke-tested (classes, players, progress, 409/410/400 paths, worksheets).
- README rewritten for this project (was the Phaser template readme).
- StorySequence now unregisters its EventBus listeners on scene shutdown (was leaking anonymous listeners).
- Server: nosniff + Referrer-Policy headers, x-powered-by off, explicit 256kb JSON body limit (verified with curl).
- Security grep: no innerHTML/eval sinks, no secrets in src.
- Privacy: `GET /api/players` now requires `trida` (previously listed every student of every class); client already always sends it. Verified with curl.
- Headless Chrome smoke test against the built `dist` served by the Express server: `/`, `/zaci`, `/ucitel`, `/verejnost`, `/navod`, unknown path (-> welcome page) and `/play` (Phaser WebGL scene renders, character and HUD visible) load with no console errors; 390px-wide `/zaci` loads without errors.
- `index.html`: `lang="cs"` (content is Czech) and a meta description. Every `<img>` already has `alt`.
- `npm audit fix` (no --force): 7 moderate dev-dependency vulnerabilities -> 0; only package-lock.json changed; typecheck/lint/build re-verified.
- `/api/chat` per-IP rate limit (`CHAT_RATE_LIMIT_PER_MIN`, default 600, 0 = off) with `trust proxy` (`TRUST_PROXY`, default 1); verified: 3rd request with limit 2 -> 429, other IP unaffected. Documented in `.env.example`.
- Server input caps: max 5000 classes, 200 students per class, `kategorie` <= 20 chars, points/score clamped to -1000..1000 (the game awards negative points, e.g. -5), maxima to 0..1000 (verified with curl, incl. negative values).
- `/api/chat` verified end to end against a local mock OpenAI-compatible SSE upstream (`API_BASE_URL`): full stream with `[DONE]` passes through, `model` is forwarded, `verifier` switches to `qwen3`, and a client disconnect aborts the upstream stream (upstream saw the close).

## Pending / ideas
- 6 lint warnings left on purpose (react-refresh export style; exhaustive-deps cases verified harmless: setters and a constant).
- No authorization on teacher endpoints (class/player management): needs a design decision (teacher token / login). Chat now has a rate limit only.
- (done) Removed dead Phaser-template code; unknown URLs now show the welcome page instead of the template demo.
- Real AI quality (prompts, Czech output, scoring) and the browser UI for chat/certificate/teacher dashboard are untested: need a real `API_KEY` and scripted input. The transport layer is verified with a mock.
- Performance: character sprite sheets are very large PNGs (tadeas 3.0 MB, bully 1.9 MB, house_on_tree 1.5 MB, strejda 1.4 MB, babka 1.4 MB); lossless/palette compression (e.g. oxipng, pngquant, or WebP) would cut first-load size substantially. Not done: needs an image tool and visual review of the pixel art.
- All runtime dependencies are in use (checked by grep); `concurrently` is used by `dev:all`.
- Image experiment (scratchpad only, repo untouched): re-encoding `tadeas.png` with sharp (level 9) shrinks it 3.0 MB -> 1.1 MB, but decoded RGBA differs (about 1.77M visible pixels, alpha identical), so it is NOT lossless as-is. Needs a real lossless optimizer (oxipng) or a visual diff before touching any asset.

## Status (2026-12-07, work stopped on user request)
- typecheck OK, lint 0 errors / 6 warnings, production build OK, `npm audit` 0 vulnerabilities.
- All changes above are saved in the working tree but NOT committed. `src/main.tsx` (unused `React` import removed) must be committed, otherwise `npm run typecheck` fails in CI.
- Open: teacher/class endpoints have no authorization; real AI quality and browser UI of chat/certificate/teacher dashboard untested (needs `API_KEY`); sprite PNG compression (needs a real lossless optimizer + visual check).
- Local leftover: `server/data/state.json` holds test classes from smoke tests (gitignored).
