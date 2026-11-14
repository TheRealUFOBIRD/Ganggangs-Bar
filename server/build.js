// Bundles src/ into dist/game.js. Runs at server start so that edits to src/
// (by hand or by an AI agent) always go live without a separate build step.
// If esbuild is not installed, the committed dist/game.js is served as-is.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export async function buildClient(root, { quiet = false } = {}) {
  let esbuild;
  try {
    esbuild = await import('esbuild');
  } catch {
    if (!quiet) console.warn('[build] esbuild not installed; serving the committed dist/game.js');
    return false;
  }
  const t0 = Date.now();
  await esbuild.build({
    entryPoints: [path.join(root, 'src', 'main.js')],
    outfile: path.join(root, 'dist', 'game.js'),
    bundle: true,
    minify: true,
    format: 'iife',
    target: 'es2020',
    logLevel: 'warning',
  });
  if (!quiet) console.log(`[build] dist/game.js built in ${Date.now() - t0} ms`);
  return true;
}

// `node server/build.js` builds without starting the server.
const self = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === self) {
  buildClient(path.resolve(path.dirname(self), '..')).catch((e) => { console.error(e); process.exit(1); });
}
