// When the next scheduled article, event or notice goes live: 6 a.m. Boston time (GO_LIVE_HOUR)
// on its date. Used to start the go-live timer (scripts/start-go-live-timer.js), which makes sure
// the website updates right at that moment, and by the warning on the Preview page.
import fs from "node:fs";
import path from "node:path";
import matter from "gray-matter";
import { isPublished, ymd, addDays, todayET, GO_LIVE_HOUR, TIMEZONE } from "./content.js";

// The archive lists are included in case something scheduled is saved there by mistake.
const FOLDERS = ["src/articles", "src/announcements", "src/past-articles", "src/past-announcements"];

function mdFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((f) => {
    const p = path.join(dir, f.name);
    if (f.isDirectory()) return mdFiles(p);
    return f.name.endsWith(".md") ? [p] : [];
  });
}

// Boston's date ("YYYY-MM-DD") and hour (0–23) at a moment.
function bostonDayHour(at) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "numeric", hourCycle: "h23",
  }).formatToParts(at);
  const get = (t) => parts.find((p) => p.type === t)?.value;
  return { day: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")) };
}

// The earliest date (YYYY-MM-DD) of anything saved but not yet live, drafts left out; "" if none.
// `asOf` (a Date): judge "live" as at that moment, such as when the website was built; otherwise
// now (or NEWS_TODAY / NEWS_HOUR when testing).
export function nextGoLiveDate(asOf = null) {
  const when = asOf ? bostonDayHour(asOf) : null;
  const liveNow = (data) => {
    if (!when) return isPublished(data);
    const d = ymd(data.date);
    return !d || d < when.day || (d === when.day && when.hour >= GO_LIVE_HOUR);
  };
  // Older items can't be waiting to go live, so most files are passed over without reading them.
  const recent = addDays(when ? when.day : todayET(), -1);
  let next = "";
  for (const file of FOLDERS.flatMap(mdFiles)) {
    let text;
    try { text = fs.readFileSync(file, "utf8"); } catch { continue; }
    const quick = (text.match(/^date:\s*["']?(\d{4}-\d{2}-\d{2})/m) || [])[1];
    if (quick && ymd(quick) && quick < recent) continue;
    let data;
    try {
      data = matter(text).data || {};
    } catch {
      continue; // can't be read: it's left off the website (and listed on /preview/)
    }
    if (data.draft === true || liveNow(data)) continue;
    const d = ymd(data.date);
    if (d && (!next || d < next)) next = d;
  }
  return next;
}

// The moment (a Date) that is `hour`:`minute` in Boston on date YYYY-MM-DD, summer or winter time.
export function bostonTime(date, hour, minute = 0) {
  const [y, m, d] = date.split("-").map(Number);
  for (const offset of [4, 5]) {
    const t = new Date(Date.UTC(y, m - 1, d, hour + offset, minute));
    const h = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" }).format(t));
    if (h === hour) return t;
  }
  return new Date(Date.UTC(y, m - 1, d, hour + 5, minute));
}

// When the timer should update the website: two minutes after the go-live hour, to be safe.
// `asOf`: as in nextGoLiveDate.
export function nextGoLive(asOf = null) {
  const date = nextGoLiveDate(asOf);
  return date ? { date, at: bostonTime(date, GO_LIVE_HOUR, 2) } : null;
}
