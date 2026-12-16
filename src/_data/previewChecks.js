// Things shown at the top of the Preview page (/preview/) for editors, under "Please check":
//   clashes     items whose title repeats an earlier item's, so they got "-2" added to their
//               address (lib/addresses.js)
//   pages       pages whose name the website already uses for something else ("Events",
//               "About Us"), so they got "-2" added to their address (lib/addresses.js)
//   unreadable  files whose settings (the part Pages CMS fills in) can't be read: they're left
//               off the website, instead of stopping it from updating
//   undated     articles, events and notices without a real publication date: left off too
//   eventDates  events saved without their date, and sessions of a series without one: not
//               listed on the Events page or in calendars until the date is added
//   photos      photos an item uses that aren't in the photo library (renamed or deleted), or that
//               the website can't show (an iPhone HEIC file, say)
//   oldLinks    recent articles, events and notices with links to old-site stories whose new
//               address isn't known (lib/old-links.js), to be fixed by hand
//   nextGoLive  the date (YYYY-MM-DD) the next scheduled item goes live at 6 a.m., for the
//               warning shown when the website hasn't updated since that moment
import fs from "node:fs";
import path from "node:path";
import matter from "gray-matter";
import { isPublished, ymd, cleanTitle } from "../../lib/content.js";
import { addressSlug, clashes, movedPages, pageSlug } from "../../lib/addresses.js";
import { unknownOldLinks } from "../../lib/old-links.js";
import { nextGoLiveDate } from "../../lib/go-live.js";

function mdFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((f) => {
    const p = path.join(dir, f.name);
    if (f.isDirectory()) return mdFiles(p);
    return f.name.endsWith(".md") && !f.name.startsWith(".") ? [p] : [];
  });
}

// Reads a file's settings and text; { error } when the settings aren't valid.
function read(file) {
  try {
    const { data, content } = matter(fs.readFileSync(file, "utf8"));
    return { data: data || {}, content: content || "" };
  } catch (err) {
    return { error: String(err.message || err).split("\n")[0].replace(/:\s*$/, ""), data: {}, content: "" };
  }
}

// Title and address (the live page, or its preview page if it isn't live yet) for one file.
function describe(file, parsed = read(file)) {
  const { data, content } = parsed;
  const parts = file.split(path.sep);
  const kind = parts.includes("announcements") || parts.includes("past-announcements") ? "announcement" : parts.includes("pages") ? "page" : "article";
  const name = path.basename(file);
  if (kind === "page") {
    return { title: cleanTitle(String(data.title || name)), url: `/${pageSlug(file)}/`, address: `/${pageSlug(file)}/`, live: true, content, data, kind, name };
  }
  const slug = addressSlug(file);
  const d = ymd(data.date);
  const where = kind === "announcement" ? `announcements/${slug}` : `${d.slice(0, 4) || "undated"}/${d.slice(5, 7) || "00"}/${slug}`;
  const live = d ? isPublished(data) : false;
  return {
    title: cleanTitle(String(data.title || name)),
    url: live ? `/${where}/` : `/preview/${where}/`,
    address: `/${where}/`,
    live,
    content,
    data,
    kind,
    name,
  };
}

// Photos used by an item (its main photo and any in the text) that the website can't show.
const SHOWABLE = /\.(jpe?g|png|gif|webp|avif|svg)$/i;
function photoProblems(data, content) {
  const refs = [];
  if (data.image) refs.push(String(data.image));
  for (const m of String(content).matchAll(/!\[[^\]]*\]\(\s*<?([^)>]+?)>?(?:\s+"[^"]*")?\s*\)/g)) refs.push(m[1]);
  for (const m of String(content).matchAll(/<img\b[^>]*\bsrc=["']([^"']+)["']/gi)) refs.push(m[1]);
  const out = [];
  for (const ref of new Set(refs.map((r) => r.trim()).filter(Boolean))) {
    if (/^(https?:)?\/\//i.test(ref) || /^data:/i.test(ref)) continue; // pictures from other websites
    let rel = ref.split(/[?#]/)[0];
    try { rel = decodeURIComponent(rel); } catch { /* keep as typed */ }
    const file = path.join("src", rel.replace(/^\/+/, ""));
    const shown = rel.replace(/^\/?media\//, "");
    if (!fs.existsSync(file)) out.push({ photo: shown, problem: "missing" });
    else if (!SHOWABLE.test(file)) out.push({ photo: shown, problem: "format" });
  }
  return out;
}

export default function () {
  const repeated = clashes()
    .filter((c) => /-\d+$/.test(c.slug))
    .map((c) => {
      const { title, url, address } = describe(c.file);
      return { title, url, address };
    });
  const pages = movedPages().map((p) => {
    const { title, address } = describe(p.file);
    return { title, url: address, address, wanted: `/${path.basename(p.file, ".md").replace(/^\d{4}-\d{2}-\d{2}-/, "")}/` };
  });

  const current = [...mdFiles("src/articles"), ...mdFiles("src/announcements"), ...mdFiles("src/pages")];
  const unreadable = [];
  const undated = [];
  const eventDates = [];
  const photos = [];
  const oldLinks = [];
  for (const file of [...current, ...mdFiles("src/past-articles"), ...mdFiles("src/past-announcements")]) {
    const parsed = read(file);
    const recent = current.includes(file);
    if (parsed.error) {
      unreadable.push({ file: file.replace(/^src\//, ""), name: path.basename(file), problem: parsed.error });
      continue;
    }
    const item = describe(file, parsed);
    const { data } = parsed;
    if (item.kind !== "page" && !ymd(data.date)) {
      undated.push({ title: item.title, file: file.replace(/^src\//, ""), date: data.date == null ? "" : String(data.date) });
      continue;
    }
    if (!recent) continue;
    if (item.kind === "announcement" && data.draft !== true) {
      const isEvent = data.type === "notice" ? false : data.type === "event" || !!ymd(data.start_date);
      const sessions = Array.isArray(data.sessions) ? data.sessions : [];
      const dated = sessions.filter((s) => s && ymd(s.date));
      if (isEvent && !dated.length && !ymd(data.start_date)) eventDates.push({ title: item.title, url: item.url, missing: "event" });
      sessions.forEach((s, n) => {
        if (s && !ymd(s.date)) eventDates.push({ title: item.title, url: item.url, missing: "session", session: s.title ? String(s.title) : `session ${n + 1}` });
      });
    }
    const bad = photoProblems(data, parsed.content);
    if (bad.length) photos.push({ title: item.title, url: item.url, photos: bad });
    if (item.kind !== "page" && /boxboroughnews\.org/i.test(parsed.content)) {
      const links = unknownOldLinks(parsed.content);
      if (links.length) oldLinks.push({ title: item.title, url: item.url, links });
    }
  }
  return { clashes: repeated, pages, unreadable, undated, eventDates, photos, oldLinks, nextGoLive: nextGoLiveDate() };
}
