# Ganggang's Bar

**Play it: https://therealufobird.github.io/Ganggangs-Bar/** (in the browser, on PC or phone; nothing to install)

Online multiplayer, first-person 3D bluffing card game for 2–6 players (bots can fill empty seats). A static three.js site that runs on GitHub Pages: players connect to each other directly (peer to peer), no game server needed. Voice lines, a narrator and a bartender bring the bar to life.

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
| Pick a shot | Aim at one of your glasses and click, or `1`–`6` |
| Ready up / back to the table after a game | `E` |
| Free the mouse | `Esc` |

Options → **Buttons above the cards** shows Play / LIAR buttons floating over your hand (aim the dot at one and click).

**Phones and tablets** are detected automatically (upright or sideways): drag to look around, tap a card or a shot to pick it, and use the Play / LIAR buttons above your cards. Tap **Deck** for the card counts; when you are out, the arrow buttons switch between players.

Every player sits on their own chair; where you look is sent to the others, so your character turns its head with you.

## Lobbies

Open a table as public (listed for everyone) or private (code only), optionally with a password. In the lobby everyone picks a character by its profile picture (20 to choose from, listed in `src/roster.js`); the host can add or remove bots and starts the game.

### Adding a character

1. Put the model in `assets/models/<id>.glb` and add an entry to `src/roster.js` (`rig: 'static'` for models without a skeleton).
   Compress it first, so the game loads fast (GitHub Pages also caps a site at 1 GB).
   Rigged / static-as-is models: `npx @gltf-transform/cli optimize in.glb out.glb --compress meshopt --texture-compress webp --texture-size 1024 --simplify false --join false --flatten false --instance false --palette false`.
   Models the game bends (`tpose` or `pose: 'sit'`): same, but `--compress false --weld false` (textures only, the geometry must stay unquantized).
2. Run the server with `GG_DEV=1` and open `http://localhost:3000/?portraits=<id>` to render its profile picture into `assets/portraits/<id>.png` (`?portraits=1` renders all). `?cast=4,5,6,7` seats those characters at the menu table for a quick look.

## Run locally

```bash
npm install
npm start
```

Then open http://localhost:3000. Open it in several tabs to try multiplayer on one machine (needs an internet connection: players find each other through the PeerJS server).

The local server only serves the files, like GitHub Pages does, and bundles `src/` into `dist/game.js` with esbuild every time it starts. **Commit the rebuilt `dist/game.js`**: GitHub Pages serves it as it is. `npm run build` only builds.

## Layout

| Path | What it is |
| --- | --- |
| `server/server.js` | Local test server: builds the bundle and serves the files (plus the portrait tool) |
| `server/build.js` | esbuild step: `src/` → `dist/game.js` |
| `src/net.js` | Multiplayer over WebRTC (PeerJS): hosting a table, joining by code, the open-tables list, reconnects |
| `src/hub.js` | The table: lobby, seats, password, bots. Runs in the host's browser |
| `src/game.js` | The rules and the bots, run by the host. Players only ever receive their own hand |
| `src/main.js` | Menus, lobby, first-person controls, HUD, and the player for game events |
| `src/world.js` | 3D bar, furniture, lighting, shaders, first-person camera, card and glass animations |
| `src/characters.js` | Loads the rigged GLB characters; IK posing, head look, ragdoll |
| `src/textures.js` | All textures (cards, signs, posters…) painted on canvases at start-up |
| `src/post.js` | Post-processing: ambient occlusion (GTAO), bloom, lens pass |
| `src/radio.js` | The bar radio: plays `assets/music` in random order, quietly, from the radio's position |
| `assets/models/` | Character models (GLB) |
| `assets/music/` | Radio songs (32 kbps mono Opus in WebM) + `playlist.json` with display titles |
| `assets/fonts/` | Playfair Display + Barlow (SIL Open Font License) |

## Hosting on GitHub Pages

The game is plain static files (`index.html`, `style.css`, `dist/`, `assets/`), so GitHub Pages can host it:

1. Push the repository to GitHub (with the rebuilt `dist/game.js`).
2. On GitHub open **Settings → Pages**, set **Source: Deploy from a branch**, branch **main**, folder **/ (root)**, and save.
3. After a minute the game is live at `https://<user>.github.io/<repository>/` (this one: https://therealufobird.github.io/Ganggangs-Bar/). Every later push to main updates it.

How multiplayer works without a server:

- **Opening a table**: your browser runs the table (lobby, bots, rules) and gets a 4-letter code. The other players' browsers connect straight to yours (WebRTC). The free PeerJS cloud server only introduces the browsers to each other; no account or key is needed.
- **The host's tab must stay open.** If the host closes it, the table ends for everyone ("The host closed the table"). A player whose connection drops for a moment (phone screen locked) gets their seat back if they return within 20 seconds; otherwise a bot plays it out.
- **Open tables list**: one of the players' browsers keeps the list of public tables; hosts report to it every few seconds. If that browser closes, the next one takes over, so the list may be empty for a few seconds.
- Invite links (`?code=ABCD`) work as before.
- A few strict networks (some offices, schools) block direct connections between browsers; joining fails there.

## Assets

The character models in `assets/models/` were downloaded from Sketchfab. Check each model's licence (most require attribution) before publishing the game.
