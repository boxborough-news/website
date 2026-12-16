// Web addresses for articles, events and notices.
//
// An address comes from the file name (a leading "2026-10-23-" date is dropped), plus the year
// and month for articles. Two items with the same title (a repeated event such as "Boxborough
// Museum Open", or two articles with the same headline in one month) would get the same
// address, and the website build stops when two pages share one. So when titles clash, the
// oldest file keeps the plain address and the others get "-2", "-3", ... added.
import fs from "node:fs";
import path from "node:path";
import matter from "gray-matter";
import { ymd } from "./content.js";

const FOLDERS = { articles: ["src/articles", "src/past-articles"], announcements: ["src/announcements", "src/past-announcements"] };

export function fileSlug(file) {
  // A title with no letters or numbers (only an emoji, say) leaves nothing after the date.
  return path.basename(file, ".md").replace(/^\d{4}-\d{2}-\d{2}-/, "") || "untitled";
}

function mdFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((f) => {
    const p = path.join(dir, f.name);
    if (f.isDirectory()) return mdFiles(p);
    return f.name.endsWith(".md") ? [p] : [];
  });
}

// Reads only the "date:" line, so scanning ~1,400 articles stays quick.
function articleDate(file) {
  const text = fs.readFileSync(file, "utf8");
  const head = text.startsWith("---") ? text.slice(0, text.indexOf("\n---", 3) + 1) : "";
  const m = head.match(/^date:\s*["']?(\d{4}-\d{2}-\d{2})/m);
  if (m && ymd(m[1])) return m[1];
  try {
    return ymd(matter(text).data.date);
  } catch {
    return "";
  }
}

// Folder path → { slug, date } for every file, rebuilt at most every few seconds (so a running
// preview server notices new files).
let cache = { at: 0, map: null };
function addressMap() {
  if (cache.map && Date.now() - cache.at < 3000) return cache.map;
  const map = new Map();
  for (const [kind, dirs] of Object.entries(FOLDERS)) {
    const groups = new Map();
    const where = (date) => (kind === "articles" ? `${date.slice(0, 7)}/` : "");
    for (const file of dirs.flatMap(mdFiles)) {
      const slug = fileSlug(file);
      const date = kind === "articles" ? articleDate(file) : "";
      const key = where(date) + slug;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ file, slug, date });
    }
    // Every address some file has by its own name is taken, so a "-2" never lands on an item
    // whose own title ends in "2" ("Book Sale" twice, and "Book Sale 2").
    const taken = new Set(groups.keys());
    for (const list of groups.values()) {
      // Oldest first: file names start with the date they were made, so name order works.
      list.sort((a, b) => path.basename(a.file).localeCompare(path.basename(b.file)) || a.file.localeCompare(b.file));
      let n = 1;
      list.forEach((item, i) => {
        let slug = item.slug;
        if (i) {
          do n++; while (taken.has(where(item.date) + `${item.slug}-${n}`));
          slug = `${item.slug}-${n}`;
          taken.add(where(item.date) + slug);
        }
        map.set(path.resolve(item.file), { ...item, slug, clash: list.length > 1 });
      });
    }
  }
  cache = { at: Date.now(), map };
  return map;
}

// The address part for one file: its file slug, or that slug plus "-2", "-3"... on a clash.
export function addressSlug(file) {
  const hit = addressMap().get(path.resolve(file));
  return hit ? hit.slug : fileSlug(file);
}

// Files whose title clashes with another's (listed on the preview page).
export function clashes() {
  return [...addressMap().values()].filter((x) => x.clash);
}

// ---- Pages (About, Contact …) ---------------------------------------------------------------
// A page made in Pages CMS appears at /<its file name>/ ("outside-the-box.md" → /outside-the-box/).
// It can't take an address the website already uses for something else (the Events page, an
// old-site forwarding page such as /about-us/, another page): two pages at one address would stop
// the whole website from building. Such a page gets "-2" added instead, and /preview/ says so.
const BUILT_IN = ["news", "features", "events", "notices", "archive", "search", "submit", "subscribe", "preview",
  "newsletter", "print", "announcements", "img", "assets", "media", "pagefind"];

function takenAddresses() {
  const taken = new Set(BUILT_IN);
  const top = (p) => String(p || "").replace(/^\/+|\/+$/g, "").toLowerCase();
  try {
    for (const s of JSON.parse(fs.readFileSync("src/_data/sections.json", "utf8"))) taken.add(top(s.path));
  } catch { /* the defaults above cover News and Features */ }
  try {
    for (const r of JSON.parse(fs.readFileSync("src/_data/redirects.json", "utf8"))) if (!top(r.from).includes("/")) taken.add(top(r.from));
  } catch { /* no forwarding pages */ }
  taken.delete("");
  return taken;
}

let pageCache = { at: 0, map: null };
function pageMap() {
  if (pageCache.map && Date.now() - pageCache.at < 3000) return pageCache.map;
  const taken = takenAddresses();
  const map = new Map();
  const files = (fs.existsSync("src/pages") ? fs.readdirSync("src/pages") : []).filter((f) => f.endsWith(".md")).sort();
  // Pages with a free address first, so an existing page never loses its address to a new one.
  // (As Eleventy's own page.fileSlug: a leading "2026-10-23-" date isn't part of the address.)
  const wanted = (f) => path.basename(f, ".md").replace(/^\d{4}-\d{2}-\d{2}-/, "") || "page";
  for (const f of [...files.filter((f) => !taken.has(wanted(f).toLowerCase())), ...files.filter((f) => taken.has(wanted(f).toLowerCase()))]) {
    let slug = wanted(f);
    for (let n = 2; taken.has(slug.toLowerCase()); n++) slug = `${wanted(f)}-${n}`;
    taken.add(slug.toLowerCase());
    map.set(path.resolve("src/pages", f), { file: path.join("src/pages", f), slug, moved: slug !== wanted(f) });
  }
  pageCache = { at: Date.now(), map };
  return map;
}

// The address part for a page file ("about-us" → "about-us-2" when /about-us/ is taken).
export function pageSlug(file) {
  const hit = pageMap().get(path.resolve(file));
  return hit ? hit.slug : path.basename(file, ".md").replace(/^\d{4}-\d{2}-\d{2}-/, "") || "page";
}

// Pages that got "-2" because their address was taken (listed on the preview page).
export function movedPages() {
  return [...pageMap().values()].filter((x) => x.moved);
}
