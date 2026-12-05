# Notes for coding agents

This is a finished, working app. Change it in place; do not convert it to another framework (no React/Vite/TypeScript rewrite).

- Hosting: **GitHub Pages**, static files only (`index.html`, `style.css`, `dist/`, `assets/`). There is no game server.
- Multiplayer is peer to peer (WebRTC via PeerJS, `src/net.js`): the browser that opens a table runs it (`src/hub.js` lobby, `src/game.js` rules and bots); the others connect to it by the table code.
- The client is plain ES modules in `src/`, bundled by esbuild into `dist/game.js`. After editing `src/` run `npm run build` (or `npm start`, which builds and serves http://localhost:3000) and **commit the rebuilt `dist/game.js`**: Pages serves it as it is.
- 3D: `src/world.js` (scene, camera, animations), `src/characters.js` (GLB rigs posed with IK; models in `assets/models`).
- The radio's song list is `assets/music/playlist.json` (add new songs there).
- Do not add API keys or paid services.
- Keep the project small (`npm run check-size`): GitHub Pages caps a site at 1 GB, and players download every asset. Compress new 3D models before adding them (see README, "Adding a character").
