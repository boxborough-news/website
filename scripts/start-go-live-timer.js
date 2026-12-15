// Starts the go-live timer (.github/workflows/go-live-timer.yml) when something saved in Pages CMS
// is due to go live within the next 30 hours. Run by the "Publish website" workflow after each
// build. The timer waits until 6:02 a.m. on the day and then updates the website, so scheduled
// stories appear on time even when GitHub runs its own schedules hours late (as on Dec. 11, 2026).
// Starting a new timer replaces any timer already waiting.
//   node scripts/start-go-live-timer.js            (in GitHub Actions: start it)
//   node scripts/start-go-live-timer.js --dry-run  (just say what it would do; always so elsewhere)
import { execFileSync } from "node:child_process";
import { nextGoLive } from "../lib/go-live.js";

const WITHIN_HOURS = 30;
// Only GitHub Actions really starts the timer; anywhere else this just says what it would do.
const dryRun = process.argv.includes("--dry-run") || !process.env.GITHUB_ACTIONS;

const next = nextGoLive();
if (!next) {
  console.log("Nothing is scheduled, so no timer is needed.");
  process.exit(0);
}
const hours = (next.at - Date.now()) / 3600000;
const at = next.at.toISOString().replace(/\.\d+Z$/, "Z");
if (hours <= 0) {
  console.log(`Items dated ${next.date} should already be live; not starting a timer.`);
} else if (hours > WITHIN_HOURS) {
  console.log(`Next go-live is ${next.date} (${at}), more than ${WITHIN_HOURS} hours away. A later update will start the timer.`);
} else if (dryRun) {
  console.log(`Would start the go-live timer for ${next.date}: update the website at ${at} (in ${hours.toFixed(1)} hours).`);
} else {
  execFileSync("gh", ["workflow", "run", "go-live-timer.yml", "--ref", "main", "-f", `at=${at}`], { stdio: "inherit" });
  console.log(`Started the go-live timer: the website will update at ${at} (in ${hours.toFixed(1)} hours) for items dated ${next.date}.`);
}
