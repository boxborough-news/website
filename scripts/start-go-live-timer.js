// Starts the go-live timer (.github/workflows/go-live-timer.yml) when something saved in Pages CMS
// is due to go live within the next 30 hours. Run by the "Publish website" workflow after each
// build. The timer waits until 6:02 a.m. on the day and then updates the website, so scheduled
// stories appear on time even when GitHub runs its own schedules hours late (as on Dec. 11, 2026).
// Starting a new timer replaces any timer already waiting.
//
// What counts as "not live yet" is judged as at the moment the website was BUILT (_site/build.json),
// not when this step runs: a build that starts at 5:58 a.m. on a Friday and gets here after 6:00
// has published the site without Friday's stories, so the timer must still bring them in (here,
// at once). Judging by the clock instead would skip Friday and could even replace Friday's
// waiting timer with one for the next day.
//   node scripts/start-go-live-timer.js            (in GitHub Actions: start it)
//   node scripts/start-go-live-timer.js --dry-run  (just say what it would do; always so elsewhere)
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { nextGoLive } from "../lib/go-live.js";

const WITHIN_HOURS = 30;
// Only GitHub Actions really starts the timer; anywhere else this just says what it would do.
const dryRun = process.argv.includes("--dry-run") || !process.env.GITHUB_ACTIONS;

let builtAt = new Date();
try {
  const built = new Date(JSON.parse(fs.readFileSync("_site/build.json", "utf8")).built);
  if (!isNaN(built)) builtAt = built;
} catch {
  console.log("No _site/build.json, so judging by the time now.");
}

const iso = (d) => d.toISOString().replace(/\.\d+Z$/, "Z");
const next = nextGoLive(builtAt);
if (!next) {
  console.log("Nothing is scheduled, so no timer is needed.");
  process.exit(0);
}
let hours = (next.at - Date.now()) / 3600000;
let at = iso(next.at);
if (hours <= 0) {
  // Built just before the go-live time, but it has passed now: update again straight away.
  console.log(`Items dated ${next.date} went live at 6 a.m., after this copy of the website was built (${iso(builtAt)}), so the website is updated again now.`);
  at = iso(new Date());
  hours = 0;
}
if (hours > WITHIN_HOURS) {
  console.log(`Next go-live is ${next.date} (${at}), more than ${WITHIN_HOURS} hours away. A later update will start the timer.`);
} else if (dryRun) {
  console.log(`Would start the go-live timer for ${next.date}: update the website at ${at} (in ${hours.toFixed(1)} hours).`);
} else {
  // Tried a few times: a rare hiccup at GitHub would otherwise leave the stories waiting for the
  // next daily update.
  for (let attempt = 1; ; attempt++) {
    try {
      execFileSync("gh", ["workflow", "run", "go-live-timer.yml", "--ref", "main", "-f", `at=${at}`], { stdio: "inherit" });
      break;
    } catch (err) {
      if (attempt === 4) throw err;
      console.log(`Couldn't start the go-live timer (${err.message}); trying again in ${attempt * 15} seconds.`);
      execFileSync("sleep", [String(attempt * 15)]);
    }
  }
  console.log(`Started the go-live timer: the website will update at ${at} (in ${hours.toFixed(1)} hours) for items dated ${next.date}.`);
}
