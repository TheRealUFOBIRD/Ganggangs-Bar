// Size budget for GitHub Pages: a site may be at most 1 GB, and players
// download every asset, so keep it well under that. This adds up every file
// git tracks and fails above the limit.
//
//   npm run check-size          report (exit code 1 when over the limit)
//
// A local git pre-commit hook runs it too, so an oversized commit is blocked.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const LIMIT_MB = 900; // GitHub Pages caps a site at 1 GB
const WARN_MB = 600;

const files = execFileSync('git', ['ls-files', '-z', '--cached'], { encoding: 'utf8' }).split('\0').filter(Boolean);
const byDir = new Map();
let total = 0;
for (const f of files) {
  let size = 0;
  try { size = fs.statSync(f).size; } catch { continue; } // deleted in the working tree
  total += size;
  const dir = f.split('/').slice(0, 2).join('/');
  byDir.set(dir, (byDir.get(dir) || 0) + size);
}
const mb = (b) => (b / 1024 / 1024).toFixed(1);
const top = [...byDir].sort((a, b) => b[1] - a[1]).slice(0, 5);
console.log(`Project size: ${mb(total)} MB of ${LIMIT_MB} MB (${files.length} files)`);
for (const [dir, size] of top) console.log(`  ${mb(size).padStart(6)} MB  ${dir}`);
if (total / 1024 / 1024 > LIMIT_MB) {
  console.error(`\nOver the ${LIMIT_MB} MB budget: GitHub Pages allows 1 GB per site. Compress or remove assets first (see README, "Adding a character").`);
  process.exit(1);
}
if (total / 1024 / 1024 > WARN_MB) console.warn(`\nWarning: close to the ${LIMIT_MB} MB budget.`);
