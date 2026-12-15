// When the next scheduled article, event or notice goes live: 6 a.m. Boston time (GO_LIVE_HOUR)
// on its date. Used to start the go-live timer (scripts/start-go-live-timer.js), which makes sure
// the website updates right at that moment, and by the warning on the Preview page.
import fs from "node:fs";
import path from "node:path";
import matter from "gray-matter";
import { isPublished, ymd, GO_LIVE_HOUR } from "./content.js";

const FOLDERS = ["src/articles", "src/announcements"];

// The earliest date (YYYY-MM-DD) of anything saved but not yet live, drafts left out; "" if none.
export function nextGoLiveDate() {
  let next = "";
  for (const dir of FOLDERS) {
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir).filter((f) => f.endsWith(".md"))) {
      const { data } = matter(fs.readFileSync(path.join(dir, name), "utf8"));
      if (data.draft === true || isPublished(data)) continue;
      const d = ymd(data.date);
      if (d && (!next || d < next)) next = d;
    }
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
export function nextGoLive() {
  const date = nextGoLiveDate();
  return date ? { date, at: bostonTime(date, GO_LIVE_HOUR, 2) } : null;
}
