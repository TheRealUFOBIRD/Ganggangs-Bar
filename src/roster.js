// The playable characters. Shared by the client and the server (plain data,
// no imports), so both agree on how many characters exist.
//
// Fields:
//   id      file name in assets/models/<id>.glb and assets/portraits/<id>.png
//   name    shown on hover and in the seat list
//   color   accent colour (name tag dot, seat bar, portrait ring)
//   rig     how the skeleton is animated:
//             'humanoid' (Mixamo / Avatar style names, the default)
//             'valve'    (Source engine biped names, e.g. Terminator)
//             'repo'     (R.E.P.O. robot)
//             'static'   (no usable skeleton: the model is moved as a whole)
//   pose    static models only: 'sit' (human shape: legs are bent at hip/knee and it
//           sits on the stool), 'seat' (placed on top of the stool as it is) or
//           'stand' (at the table, the stool is hidden)
//   hip, knee  'sit' only: joint heights as a fraction of the height (default 0.48 / 0.26)
//   height  static models only: size in metres (standing height, or seated height)
//   yaw     extra turn in degrees if the model faces the wrong way
//   hide    mesh names to remove from the model (e.g. a prop it holds)
//   tpose   static models exported in a T-pose: true (or an angle in degrees)
//           lowers the arms with a small procedural rig (lowerArms in characters.js)
//   elbow   with tpose: bends the forearms forward by this many degrees (relaxed arms)
//   shoulder with tpose: where the arms start, as a fraction of the height (only for
//           bodies that are not human-shaped, e.g. SpongeBob)
//   back    static models only: sit this many metres further back from the table
//   bake    static models whose mesh only looks right with its skeleton applied:
//           the rest pose is baked into the mesh once (Niko)
//   meshFix / palmsUp  fixes for broken exports: rescale/mirror parts by
//             material name, or hands whose rest pose has the palms up (see characters.js)
//   hold    rigged models: where the left hand holds the cards, { x: to the side, y: height }
//           in metres (default 0.1 / 0.985): lower it for short, cartoon bodies
//   portrait  framing for the profile picture tool: { y: aim up/down (m), dist (m),
//             up: camera height as a fraction of dist, negative looks up from below,
//             pitch: head tilt for the photo, > 0 lifts the chin }
export const ROSTER = [
  { id: 'epstein', name: 'Jeffrey', color: '#3df5e0' },
  { id: 'kirk', name: 'Charlie', color: '#ffd24a' },
  { id: 'elon', name: 'Elon', color: '#b99bff' },
  { id: 'biden', name: 'Joe', color: '#6fa8ff' },
  { id: 'spiderman', name: 'Spider-Man', color: '#ff4a4a' },
  { id: 'terminator', name: 'Terminator', color: '#c0c8d0', rig: 'valve' },
  { id: 'repo', name: 'R.E.P.O.', color: '#ff9f40', rig: 'repo', portrait: { y: -0.32, dist: 1.15 } },
  { id: 'cena', name: 'John Cena', color: '#7dff9a', rig: 'static', pose: 'sit', height: 1.85, tpose: true },
  { id: 'walter', name: 'Walter White', color: '#ffe46b', rig: 'static', pose: 'sit', height: 1.8, tpose: 72, elbow: 75 },
  { id: 'baldi', name: 'Baldi', color: '#4be38a', rig: 'static', pose: 'sit', height: 1.85, tpose: true },
  { id: 'steve', name: 'Steve', color: '#3fc7ff', rig: 'static', pose: 'sit', height: 1.8, tpose: true, hip: 0.375, knee: 0.19, portrait: { y: -0.1, dist: 1.9 } },
  { id: 'spongebob', name: 'SpongeBob', color: '#ffe14a', rig: 'static', pose: 'seat', height: 0.75, tpose: 70, elbow: 70, shoulder: 0.34 },
  { id: 'walle', name: 'WALL-E', color: '#e0a040', rig: 'static', pose: 'seat', height: 0.75, yaw: 270, portrait: { y: 0.16, dist: 1.05 } },
  { id: 'maxwell', name: 'Maxwell', color: '#d9d9d9', rig: 'static', pose: 'seat', height: 0.42, yaw: 40, portrait: { y: 0.0, dist: 1.15 } },
  { id: 'squidhouse', name: 'Squidward', color: '#6fb2d6', rig: 'static', pose: 'sit', height: 1.9, tpose: true, back: 0.14, portrait: { y: -0.16, dist: 1.35 } },
  { id: 'eggmannega', name: 'Eggman Nega', color: '#5fc8ff', hold: { x: 0.2, y: 0.8 }, portrait: { y: 0.0, dist: 1.0 } },
  { id: 'mario', name: 'Mario', color: '#ff3b3b', rig: 'static', pose: 'sit', height: 2.0, tpose: true, hip: 0.32, knee: 0.15, portrait: { y: -0.22, dist: 2.4 } },
  { id: 'niko', name: 'Niko', color: '#c9a86a', rig: 'static', pose: 'sit', height: 1.8, tpose: true, bake: true },
  { id: 'bigboss', name: 'Big Boss', color: '#9aa86a' },
  { id: 'ramsay', name: 'Gordon Ramsay', color: '#f2f2f2' },
];
