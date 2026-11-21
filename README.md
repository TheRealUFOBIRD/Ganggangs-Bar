# Ganggang's Bar

Online multiplayer, first-person 3D bluffing card game for 2–6 players (bots can fill empty seats). Plain Node.js server + three.js client, ready for Google AI Studio. Voice lines, a narrator and a bartender bring the bar to life.

## Rules

- 24-card deck for 2–4 players: 8 Aces, 8 Kings, 8 Queens (no Jokers). A bigger table for 5 or 6 players gets 10 or 12 of each (30 or 36 cards), so the odds stay the same.
- Each round has a **table card** (Aces, Kings or Queens). It floats over the table for a few seconds when the round starts. Everyone gets 5 cards.
- On your turn lay 1–3 cards face down. You always claim they are the table card.
- Instead of playing, you may call the previous player a **liar**. The cards are flipped.
- Get rid of all your cards and you are **safe** for the rest of the round: nobody can call your last play, and you are skipped until the next round.
- The last player still holding cards (everyone else emptied their hand) drinks.
- Whoever was wrong picks one of their 6 shots on the table and drinks it. One of the six is spiked: drink it and you fall off your stool. You're out.
- Whoever was right starts the next round: the caller if the liar was caught, the accused if they told the truth.
- The last player still sitting wins.

## Controls

| Action | Input |
| --- | --- |
| Look around | Click the table to lock the mouse, then move it (or drag with the mouse) |
| Select a card | Aim the crosshair at it and click, or `1`–`5` |
| Lay the selected cards | `E` |
| Zoom in a little | hold right mouse button |
| Call liar | `Q` |
| Show how many cards of each kind are in the deck | hold `F` |
| Out of the game: watch through another player's eyes | `A` / `D` (back to your own seat: the previous view) |

Options → **Buttons above the cards** shows Play / LIAR buttons floating over your hand (aim the dot at one and click).

**Phones and tablets** are detected automatically (upright or sideways): drag to look around, tap a card or a shot to pick it, and use the Play / LIAR buttons above your cards. Tap **Deck** for the card counts; when you are out, the arrow buttons switch between players.
| Pick a shot | Aim at one of your glasses and click, or `1`–`6` |
| Free the mouse | `Esc` |

Every player sits on their own chair; where you look is sent to the others, so your character turns its head with you.

## Lobbies

Open a table as public (listed for everyone) or private (code only), optionally with a password. In the lobby everyone picks a character by its profile picture (15 to choose from, listed in `src/roster.js`); the host can add or remove bots and starts the game.

### Adding a character

1. Put the model in `assets/models/<id>.glb` and add an entry to `src/roster.js` (`rig: 'static'` for models without a skeleton).
   Compress it first: Google AI Studio drops files once a project grows past roughly 200 MB, so keep models small.
   Rigged / static-as-is models: `npx @gltf-transform/cli optimize in.glb out.glb --compress meshopt --texture-compress webp --texture-size 1024 --simplify false --join false --flatten false --instance false --palette false`.
   Models the game bends (`tpose` or `pose: 'sit'`): same, but `--compress false --weld false` (textures only, the geometry must stay unquantized).
2. Run the server with `GG_DEV=1` and open `http://localhost:3000/?portraits=<id>` to render its profile picture into `assets/portraits/<id>.png` (`?portraits=1` renders all). `?cast=4,5,6,7` seats those characters at the menu table for a quick look.

## Run locally

```bash
npm install
npm start
```

Then open http://localhost:3000. Open it in several tabs to try multiplayer on one machine.

The server bundles `src/` into `dist/game.js` with esbuild every time it starts, so edits to `src/` go live on the next start. `dist/game.js` is also committed, so it still runs if esbuild is missing. `npm run build` only builds.

## Layout

| Path | What it is |
| --- | --- |
| `server/server.js` | Web server, lobbies (public / password), WebSocket with reconnect + long-poll fallback, music list, static files |
| `server/game.js` | The rules and the bots. The server is authoritative; clients only ever receive their own hand |
| `server/build.js` | esbuild step run at start-up |
| `src/main.js` | Menus, lobby, first-person controls, HUD, and the player for server events |
| `src/world.js` | 3D bar, furniture, lighting, shaders, first-person camera, card and glass animations |
| `src/characters.js` | Loads the rigged GLB characters; IK posing, head look, ragdoll |
| `src/textures.js` | All textures (cards, signs, posters…) painted on canvases at start-up |
| `src/post.js` | Post-processing: ambient occlusion (GTAO), bloom, lens pass |
| `src/radio.js` | The bar radio: plays `assets/music` in random order, quietly, from the radio's position |
| `assets/models/` | Character models (GLB) |
| `assets/music/` | Radio songs (32 kbps mono Opus in WebM) + `playlist.json` with display titles |
| `assets/fonts/` | Playfair Display + Barlow (SIL Open Font License) |

## Hosting on Google AI Studio

AI Studio's Build mode runs a Node.js server next to the page and deploys it to Cloud Run.

1. In AI Studio open **Build**, and in the prompt box use **Add files (+) → Import from GitHub** with this repository.
2. Tell the agent: *"This is a finished Node.js app. Do not rewrite it. Install dependencies and start it with `npm start`; the server listens on the `PORT` environment variable."*
3. Test in the preview, opening it in two tabs to check multiplayer.
4. Publish/deploy. You get a Cloud Run URL to share.

Notes:

- Lobbies live in the server's memory. On Cloud Run set **maximum instances to 1**, otherwise players can land on different instances and not find each other's lobbies. A restart ends running games.
- No database and no API keys are needed.
- If WebSockets are blocked by a proxy, the client falls back to HTTP long-polling automatically.
- Mouse lock may be blocked inside AI Studio's preview iframe; dragging to look still works there.

## Assets

The character models in `assets/models/` were downloaded from Sketchfab. Check each model's licence (most require attribution) before publishing the game.
