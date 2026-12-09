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

const FOLDERS = { articles: ["src/articles", "src/past-articles"], announcements: ["src/announcements"] };

export function fileSlug(file) {
  return path.basename(file, ".md").replace(/^\d{4}-\d{2}-\d{2}-/, "");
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
  if (m) return m[1];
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
    for (const file of dirs.flatMap(mdFiles)) {
      const slug = fileSlug(file);
      const date = kind === "articles" ? articleDate(file) : "";
      const key = kind === "articles" ? `${date.slice(0, 7)}/${slug}` : slug;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ file, slug, date });
    }
    for (const list of groups.values()) {
      // Oldest first: file names start with the date they were made, so name order works.
      list.sort((a, b) => path.basename(a.file).localeCompare(path.basename(b.file)) || a.file.localeCompare(b.file));
      list.forEach((item, n) => map.set(path.resolve(item.file), { ...item, slug: n ? `${item.slug}-${n + 1}` : item.slug, clash: list.length > 1 }));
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
