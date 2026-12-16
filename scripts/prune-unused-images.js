// Removes resized photos from _site/img that no page of the website uses any more, before it's
// published. Each build reuses the resized photos of earlier builds (saved between runs, so photos
// aren't resized again every time), and that store keeps every version ever made: of photos that
// were replaced, shrunk or deleted, too. Without this, they would all be published, and the site
// would reach GitHub Pages' 1 GB limit years sooner. Anything removed by mistake is simply made
// again by the next build.
// Run by .github/workflows/publish.yml after "npm run build":  node scripts/prune-unused-images.js
import fs from "node:fs";
import path from "node:path";

const SITE = "_site";
const IMG = path.join(SITE, "img");
if (!fs.existsSync(IMG)) process.exit(0);

// Every /img/… file named anywhere in the built pages, feeds, calendars and email files.
const used = new Set();
const NAME = /\/img\/([\w-]+\.(?:jpe?g|webp|png|gif|avif|svg))/gi;
function scan(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (p !== IMG && p !== path.join(SITE, "pagefind")) scan(p);
    } else if (/\.(html?|json|xml|ics|js|css|txt)$/i.test(entry.name)) {
      for (const m of fs.readFileSync(p, "utf8").matchAll(NAME)) used.add(m[1]);
    }
  }
}
scan(SITE);

// A site this size uses thousands; finding hardly any means something is wrong, so keep everything.
if (used.size < 100) {
  console.log(`::warning::Only ${used.size} photos found in use; nothing removed.`);
  process.exit(0);
}
let removed = 0;
let bytes = 0;
for (const name of fs.readdirSync(IMG)) {
  if (used.has(name)) continue;
  const file = path.join(IMG, name);
  if (!fs.statSync(file).isFile()) continue;
  bytes += fs.statSync(file).size;
  fs.unlinkSync(file);
  removed++;
}
console.log(`${used.size} resized photos in use; removed ${removed} unused (${(bytes / 1048576).toFixed(1)} MB).`);
