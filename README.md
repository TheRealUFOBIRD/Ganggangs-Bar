# Ganggang's Bar

Online multiplayer 3D bluffing card game for 2–4 players (bots can fill empty seats).

## Rules

- Each round has a **table card** (Aces, Kings or Queens). Everyone gets 5 cards from a 20-card deck (6 A, 6 K, 6 Q, 2 Jokers). Jokers count as anything.
- On your turn, lay 1–3 cards face down. You always claim they are the table card.
- Instead of playing, you may call the previous player a **liar**. The cards are flipped.
- Whoever was wrong picks one of their 6 shots and drinks it. One of the six is spiked: drink it and you are out.
- The last player still in the game wins.

## Run locally

```bash
npm install
npm run dev
```

Then open http://localhost:3000. Open it in several tabs to try multiplayer on one machine.

`npm run build` bundles `src/` into `dist/game.js`. `npm start` only starts the server (the built `dist/game.js` is committed, so a host does not need to build).

## Layout

| Path | What it is |
| --- | --- |
| `server/server.js` | Web server, lobbies (public / password), WebSocket + long-poll fallback |
| `server/game.js` | The rules. The server is authoritative; clients only ever receive their own hand |
| `src/world.js` | 3D bar, lighting, shaders, card and glass animations |
| `src/characters.js` | Loads the rigged GLB characters and poses them |
| `src/post.js` | Post-processing: ambient occlusion (GTAO), bloom, lens pass |
| `src/main.js` | Menus, lobby, HUD, and the player for server events |
| `assets/models/` | Character models (GLB) |

## Hosting on Google AI Studio

AI Studio's Build mode runs a Node.js server next to the page and deploys it to Cloud Run.

1. Push this folder to a GitHub repository (without `node_modules`).
2. In AI Studio open **Build**, and in the prompt box use **Add files (+) → Import from GitHub**.
3. Tell the agent: *"This is a finished Node.js app. Do not rewrite it. Install dependencies and start it with `npm start`; the server listens on the `PORT` environment variable."*
4. Test in the preview, opening it in two tabs to check multiplayer.
5. Publish/deploy. You get a Cloud Run URL to share.

Notes:

- Lobbies live in the server's memory. On Cloud Run set **maximum instances to 1**, otherwise players can land on different instances and not find each other's lobbies. A restart ends running games.
- The server listens on `PORT` (default 3000) and needs nothing else: no database, no API keys.
- If WebSockets are blocked by a proxy, the client falls back to HTTP long-polling automatically.

## Assets

The character models in `assets/models/` were downloaded from Sketchfab. Check each model's licence (most require attribution) before publishing the game.
