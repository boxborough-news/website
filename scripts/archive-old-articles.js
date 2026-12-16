// Keeps the editors' lists in Pages CMS short, so they open quickly (a list of about 1,000 files
// times out):
//   Articles          more than two months old move from src/articles/ into
//                     src/past-articles/YEAR/MONTH/ (the "Archive: older articles" list)
//   Events & Notices  events whose last day was more than two months ago, and notices whose
//                     "remove after" date was, move from src/announcements/ into
//                     src/past-announcements/YEAR/ (the "Archive: past events & notices" list)
// Drafts stay where they are (they're unfinished), and so do notices with no "remove after" date
// (they're still on the Notices page) and events without a date. Nothing changes on the website:
// addresses, the Events and Notices pages, Past events and the calendar files read both folders,
// and the file names stay the same.
// Run monthly by .github/workflows/archive-old-articles.yml, or locally:
//   node scripts/archive-old-articles.js            (move)
//   node scripts/archive-old-articles.js --dry-run  (just list what would move)
import fs from "node:fs";
import path from "node:path";
import matter from "gray-matter";
import { todayET, ymd } from "../lib/content.js";

const MONTHS_KEPT = 2;
const dryRun = process.argv.includes("--dry-run");

// The cutoff: the first day of the month two months back (on Jan. 1, or any day in January,
// anything that finished before Nov. 1 moves).
const [y, m] = todayET().split("-").map(Number);
const cutoff = new Date(Date.UTC(y, m - 1 - MONTHS_KEPT, 1)).toISOString().slice(0, 10);

function read(file) {
  try {
    return matter(fs.readFileSync(file, "utf8")).data || {};
  } catch {
    console.warn(`Skipped ${file}: its settings can't be read (it's listed on the Preview page).`);
    return null;
  }
}

function move(file, destDir) {
  const name = path.basename(file);
  const dest = path.join(destDir, name);
  if (fs.existsSync(dest)) {
    console.warn(`Skipped ${name}: a file with that name is already in ${destDir}.`);
    return false;
  }
  console.log(`${dryRun ? "Would move" : "Moved"} ${name} → ${destDir}/`);
  if (!dryRun) {
    fs.mkdirSync(destDir, { recursive: true });
    fs.renameSync(file, dest);
  }
  return true;
}

const mdIn = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".md")).sort() : []);

// ---- Articles: by publication date, into YEAR/MONTH -------------------------------------------
let articles = 0;
for (const name of mdIn("src/articles")) {
  const file = path.join("src/articles", name);
  const data = read(file);
  if (!data || data.draft === true) continue;
  const date = ymd(data.date) || (name.match(/^(\d{4}-\d{2}-\d{2})-/) || [])[1];
  if (!date || date >= cutoff) continue;
  if (move(file, path.join("src/past-articles", date.slice(0, 4), date.slice(5, 7)))) articles++;
}

// ---- Events and notices: by the day they finished, into YEAR ----------------------------------
// The same rule the website uses to tell them apart (src/announcements/announcements.11tydata.js).
function finished(data) {
  const isEvent = data.type === "notice" ? false : data.type === "event" || !!ymd(data.start_date);
  if (!isEvent) return ymd(data.expires);
  const sessions = (Array.isArray(data.sessions) ? data.sessions : []).map((s) => ymd(s && s.date));
  const days = [ymd(data.start_date), ymd(data.end_date), ...sessions].filter(Boolean).sort();
  return days.at(-1) || "";
}
let announcements = 0;
for (const name of mdIn("src/announcements")) {
  const file = path.join("src/announcements", name);
  const data = read(file);
  if (!data || data.draft === true) continue;
  const done = finished(data);
  if (!done || done >= cutoff) continue;
  if (move(file, path.join("src/past-announcements", done.slice(0, 4)))) announcements++;
}

const would = dryRun ? "would be " : "";
console.log(`${articles} article(s) and ${announcements} event(s) and notice(s) ${would}moved (cutoff ${cutoff}).`);
