// Things shown at the top of the Preview page (/preview/) for editors:
//   updated   when this copy of the website was made, so editors can tell whether the site is
//             still updating after they save (it normally updates within about 10 minutes)
//   clashes   items whose title repeats an earlier item's, so they got "-2" added to their
//             address (lib/addresses.js)
//   oldLinks  recent articles, events and notices with links to old-site stories whose new
//             address isn't known (lib/old-links.js), to be fixed by hand
import fs from "node:fs";
import path from "node:path";
import matter from "gray-matter";
import { formatDate, todayET, isPublished, ymd, cleanTitle } from "../../lib/content.js";
import { addressSlug, clashes } from "../../lib/addresses.js";
import { unknownOldLinks } from "../../lib/old-links.js";

// "Wed., Dec. 9, 6:07 a.m." in Boxborough time.
function nowText() {
  const t = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit", hour12: true }).format(new Date());
  return `${formatDate(todayET(), "eventday")}, ${t.replace(/\s?AM$/i, " a.m.").replace(/\s?PM$/i, " p.m.").replace(/:00 /, " ")}`;
}

function mdFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((f) => {
    const p = path.join(dir, f.name);
    if (f.isDirectory()) return mdFiles(p);
    return f.name.endsWith(".md") ? [p] : [];
  });
}

// Title and address (the live page, or its preview page if it isn't live yet) for one file.
function describe(file) {
  const { data, content } = matter(fs.readFileSync(file, "utf8"));
  const isAnn = file.split(path.sep).includes("announcements");
  const slug = addressSlug(file);
  const d = ymd(data.date);
  const where = isAnn ? `announcements/${slug}` : `${d.slice(0, 4)}/${d.slice(5, 7)}/${slug}`;
  const live = isPublished(data);
  return {
    title: cleanTitle(String(data.title || slug)),
    url: live ? `/${where}/` : `/preview/${where}/`,
    address: `/${where}/`,
    live,
    content,
  };
}

export default function () {
  const repeated = clashes()
    .filter((c) => /-\d+$/.test(c.slug))
    .map((c) => {
      const { title, url, address } = describe(c.file);
      return { title, url, address };
    });
  const oldLinks = [];
  for (const file of [...mdFiles("src/articles"), ...mdFiles("src/announcements")]) {
    const text = fs.readFileSync(file, "utf8");
    if (!/boxboroughnews\.org/i.test(text)) continue;
    const item = describe(file);
    const links = unknownOldLinks(item.content);
    if (links.length) oldLinks.push({ title: item.title, url: item.url, links });
  }
  return { updated: nowText(), clashes: repeated, oldLinks };
}
