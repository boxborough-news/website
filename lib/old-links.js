// Links to the old Google Sites website (boxboroughnews.org/…#h.code) are pointed straight at the
// same story on this site, using the list of old codes in src/_data/oldLinks.json (made by the
// archive import; codes for stories posted on the old site later are added by hand). Other
// old-site addresses with a known new home (src/_data/redirects.json) are pointed there too.
import fs from "node:fs";

const oldCodes = JSON.parse(fs.readFileSync("src/_data/oldLinks.json", "utf8"));
const oldPages = new Map(JSON.parse(fs.readFileSync("src/_data/redirects.json", "utf8")).map((r) => [r.from, r.to]));

export function isOldSiteLink(href) {
  try {
    return /^(www\.)?boxboroughnews\.org$/i.test(new URL(href).host);
  } catch {
    return false;
  }
}

// The new address (without the /website/ prefix) for an old-site link, or null when the link
// isn't to the old site or its story isn't known.
export function newHomeFor(href) {
  if (!isOldSiteLink(href)) return null;
  let u;
  try {
    u = new URL(href);
  } catch {
    return null;
  }
  // A stray "%" in a link ("…#budget-50%") can't be decoded; it's then compared as typed, rather
  // than stopping the whole website from building.
  let code = u.hash.slice(1);
  try { code = decodeURIComponent(code); } catch { /* keep as typed */ }
  code = code.toLowerCase();
  if (oldCodes[code]) return oldCodes[code];
  const page = u.pathname.replace(/\/?$/, "/").toLowerCase();
  return !u.hash && oldPages.has(page) ? oldPages.get(page) : null;
}

// Links in a piece of Markdown to a story on the old site ("…#h.code") whose new address isn't
// known. Links to whole old-site pages are left out: once boxboroughnews.org points at this
// site, those addresses lead here anyway.
export function unknownOldLinks(markdown) {
  const found = new Set();
  for (const m of String(markdown || "").matchAll(/https?:\/\/(?:www\.)?boxboroughnews\.org[^\s)"'<>\]]*#h\.[a-z0-9]+/gi)) {
    if (!newHomeFor(m[0])) found.add(m[0]);
  }
  return [...found];
}
