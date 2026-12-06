# PROGRESS

## Done
- ESLint migrated to flat config (`eslint.config.mjs`); `lint` / `typecheck` scripts; both run in CI before the build.
- Fixed `CLASS_BLOCKED` regex in `storySequence.ts` (escapes were control characters, filter never matched).
- Server: abort upstream AI stream when the client disconnects; `DELETE /api/players` saves state once.
- Server endpoints smoke-tested (classes, players, progress, 409/410/400 paths, worksheets).
- README rewritten for this project (was the Phaser template readme).

## Pending / ideas
- 6 lint warnings (react-refresh exports, exhaustive-deps in NavodPage/VerejnostPage).
- No authorization on teacher/chat endpoints; add a teacher token and rate limiting.
- Dead template code (`src/App.tsx`, `src/game/main.ts`, `/early-access`) mentioned in ARCHITECTURE.md.
- Browser-level testing of main flows not done (no browser tools available in this session).
- `npm audit`: 7 moderate, dev dependencies only.
