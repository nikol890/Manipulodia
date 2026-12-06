# Manipulodia

An educational browser game that shows kids, teachers and the public how online
manipulation, scams and grooming work. Players walk around a 2D pixel-art world
(Phaser), open mocked apps (WhatsApp, Instagram, SMS, ...) and chat with
AI-driven characters whose handling is scored. Teachers run a class, watch live
progress and print certificates.

See [ARCHITECTURE.md](ARCHITECTURE.md) for how the pieces fit together.

**Stack:** React 19, Phaser 4, Vite 6, TypeScript, Express (AI proxy + class/player state).

## Requirements

Node.js 20+ and npm.

## Setup

```bash
npm install
cp .env.example .env   # then fill in API_KEY (and optionally API_BASE_URL, MODEL_NAME, VERIFY_MODEL_NAME, PORT)
```

The server refuses to start without `API_KEY`. Never commit `.env`.

## Commands

| Command | Description |
|---|---|
| `npm run dev:all` | Frontend dev server and the API server together |
| `npm run dev-nolog` | Frontend only (Vite, port 8080) |
| `npm run server` | API server only (serves `dist/` too when it exists) |
| `npm run build-nolog` | Production build into `dist/` |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint over `src` |

`npm run dev` / `npm run build` also run `log.js`, the Phaser template's anonymous
usage ping; prefer the `-nolog` variants.

## Deployment

- Frontend: GitHub Pages (workflow `.github/workflows/deploy-pages.yml`, branch `gh_pages`).
- Backend: `Dockerfile` / `docker-compose.yml`. Mount a volume at `server/data`
  to keep classes and students across restarts.

## License

MIT, see [LICENSE](LICENSE).
