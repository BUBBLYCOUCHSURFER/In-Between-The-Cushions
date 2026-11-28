#!/usr/bin/env node
/**
 * Downloads the sample clips and poster frames used by the feed.
 *
 *   npm run setup
 *
 * The eight 720x1280 clips total ~37 MB, which is more than is comfortable to
 * keep in git history, so they are fetched on first run instead of committed.
 * Everything else in this repository — all 12 pages, the CSS, the JS, the
 * avatars and the poster frames — is committed and works offline.
 *
 * The clips are free-licence stock footage from Mixkit, served from the
 * original demo build. If that host ever goes away, drop your own 9:16 clips
 * into videos/ using the same names (v1.mp4 … v8.mp4) and the feed picks them
 * up with no code changes.
 */
import { createWriteStream } from "node:fs";
import { mkdir, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)));
const BASE =
  process.env.CUSHIONS_MEDIA_BASE ||
  "https://static.teamily.ai/sites/fae5aa82-20ca-4013-a2e5-b4d2ec99425d/webpages/noodles";

const CLIPS = [1, 2, 3, 4, 5, 6, 7, 8].flatMap((n) => [
  `videos/v${n}.mp4`,
  `videos/v${n}.jpg`
]);

async function exists(path) {
  try {
    const s = await stat(path);
    return s.size > 0;
  } catch {
    return false;
  }
}

async function download(relPath) {
  const dest = join(ROOT, relPath);
  if (await exists(dest)) {
    console.log(`  skip   ${relPath} (already present)`);
    return true;
  }
  await mkdir(dirname(dest), { recursive: true });

  const url = `${BASE}/${relPath}`;
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    await pipeline(Readable.fromWeb(res.body), createWriteStream(dest));
    const { size } = await stat(dest);
    console.log(`  ok     ${relPath} (${(size / 1024 / 1024).toFixed(1)} MB)`);
    return true;
  } catch (err) {
    console.error(`  FAILED ${relPath} — ${err.message}`);
    return false;
  }
}

console.log("\nFetching In-Between The Cushions sample media…\n");

let failed = 0;
for (const clip of CLIPS) {
  if (!(await download(clip))) failed += 1;
}

if (failed) {
  console.error(
    `\n${failed} file(s) could not be downloaded.\n` +
      "The site still runs — the feed will show poster frames instead of video.\n" +
      "You can also drop your own 9:16 clips into videos/ as v1.mp4 … v8.mp4.\n"
  );
  process.exitCode = 1;
} else {
  console.log("\nDone. Start the site with:  npm start\n");
}
