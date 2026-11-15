# Notes for coding agents (Gemini in AI Studio, Claude, …)

This is a finished, working app. Change it in place; do not convert it to another framework (no React/Vite/TypeScript rewrite).

- Start: `npm start` (= `node server/server.js`). The server listens on `process.env.PORT` (default 3000).
- The client is plain ES modules in `src/`, bundled by esbuild into `dist/game.js` **automatically when the server starts** (`server/build.js`). After editing `src/`, restart the server; also commit the rebuilt `dist/game.js`.
- `index.html` + `style.css` are served as-is. Static files are only served from `index.html`, `style.css`, `dist/` and `assets/`.
- Game rules and bots: `server/game.js` (server-authoritative). Networking: `server/server.js` + `src/net.js` (WebSocket with session resume, long-poll fallback). Keep both transports working.
- 3D: `src/world.js` (scene, camera, animations), `src/characters.js` (GLB rigs posed with IK; models in `assets/models`).
- Do not add API keys or external services; the game needs none.
- **Size budget: keep the whole project under ~195 MB** (check with `npm run check-size`). AI Studio leaves files empty once a project grows past about 200 MB. Compress new 3D models before adding them (see README, "Adding a character"), and don't add big audio or image files without removing others.
