// Friday job: turn this week's newsletter into a DRAFT in Kit (kit.com).
// Nothing is ever sent automatically: an editor reviews the draft in Kit and presses Send.
//
// Needs the site to be built first (it reads _site/newsletter/this-week.json).
// Settings:
//   KIT_API_KEY   (GitHub secret)  Kit → Settings → Developer → "Add a new key" (V4)
//   --dry-run                      print what would be sent without contacting Kit
//   NEWSLETTER_TEST=1              make a test draft ("TEST – …") from the most recent published
//                                  issue instead of the coming Friday's (for trying it out)
//   SCHEDULED_RUN=1                the automatic Friday run (after 6 a.m.): the issue that has just gone
//                                  live. It waits until at least one of the issue's stories is live (an
//                                  event or notice alone doesn't make a draft), so stories imported later
//                                  on Friday morning aren't missed; each update of the website tries again.
// Run by hand (the Pages CMS button): from Friday (once the issue is live at 6 a.m.) through
// Tuesday, it makes the draft for the issue on the home page, so stories added or fixed late
// (Friday evening, the weekend) go into that Friday's email. On Wednesday and Thursday (and early
// Friday), it makes the draft for the coming Friday if a story for it is already live (a mid-week
// story; an event or notice alone doesn't count); otherwise it makes no draft: that Friday's draft
// is made automatically once the issue goes live at 6 a.m.
//
// An issue's email in Kit is recognized by its description ("Weekly newsletter for 2026-12-18 …"),
// which editors don't see or change, or else by its subject when that includes the date. Once an
// issue's email has been sent (or scheduled) in Kit, no further draft is made for it.
import fs from "node:fs";
import { todayET, addDays, formatDate, GO_LIVE_HOUR, siteAddress } from "../lib/content.js";
import { bostonTime } from "../lib/go-live.js";

const API = process.env.KIT_API_BASE || "https://api.kit.com/v4";
const KEY = process.env.KIT_API_KEY;
const DRY = process.argv.includes("--dry-run");
const summaryFile = process.env.GITHUB_STEP_SUMMARY;

function report(lines) {
  const text = lines.join("\n");
  console.log(text);
  if (summaryFile) fs.appendFileSync(summaryFile, text + "\n");
}

const TEST = Boolean(process.env.NEWSLETTER_TEST);
const SCHEDULED = Boolean(process.env.SCHEDULED_RUN);
const readJson = (p) => (fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : { count: 0 });
// The articles in an issue (older copies of the file have only "count", which includes events).
const storiesIn = (j) => (typeof j.stories === "number" ? j.stories : j.count || 0);
let useLatest = TEST;
if (!TEST && !SCHEDULED) {
  const coming = readJson("_site/newsletter/this-week.json");
  const latest = readJson("_site/newsletter/latest.json");
  const today = todayET();
  const latestIsRecent = latest.count && latest.issueDate && latest.issueDate >= addDays(today, -4) && latest.issueDate <= today;
  if (latestIsRecent) useLatest = true;
  else if (storiesIn(coming)) useLatest = false;
  else {
    report([
      "## No email draft made",
      `No story for the ${coming.issueDate ? formatDate(coming.issueDate, "long") : "coming"} issue is on the website yet, so there's nothing to put in its email. Its draft is made automatically once the issue goes live at 6 a.m. that Friday.`,
    ]);
    process.exit(0);
  }
}
const issuePath = useLatest ? "_site/newsletter/latest.json" : "_site/newsletter/this-week.json";
if (!fs.existsSync(issuePath)) {
  console.error(`Couldn't find ${issuePath}. Build the site first (npx eleventy).`);
  process.exit(1);
}
const issue = JSON.parse(fs.readFileSync(issuePath, "utf8"));
const settings = JSON.parse(fs.readFileSync("src/_data/newsletter.json", "utf8"));
const site = JSON.parse(fs.readFileSync("src/_data/site.json", "utf8"));
const previewUrl = siteAddress(process.env.SITE_URL || site.url) + (useLatest ? "/newsletter/latest/" : "/newsletter/this-week/");

if (!issue.count && TEST) {
  report(["## No test draft", "There is no published issue yet to make a test draft from."]);
  process.exit(0);
}
if (!issue.count) {
  report([
    "## No newsletter draft this week",
    `Nothing was published in the 7 days up to ${issue.issueDate}, so no draft was created.`,
    ...(SCHEDULED || TEST ? [] : [`(This Friday's draft is made automatically as soon as the issue goes live at 6 a.m.)`]),
  ]);
  process.exit(0);
}
// Friday morning with only events or notices live so far (the stories may be imported later that
// morning): no draft yet, so the real one isn't left half-empty. Each later update of the website
// that day tries again; the button makes one for an issue that really has no stories.
if (SCHEDULED && !storiesIn(issue)) {
  report([
    "## No email draft yet",
    `None of the ${formatDate(issue.issueDate, "long")} issue's stories is on the website yet (only events or notices), so no draft was made. ` +
      `It's made automatically when the first story goes live. If this issue has no stories, click “Create this week's email draft now” in Pages CMS.`,
  ]);
  process.exit(0);
}

const payload = {
  subject: (TEST ? "TEST – " : "") + issue.subject,
  preview_text: issue.previewText.length > 140 ? issue.previewText.slice(0, 140).replace(/\s+\S*$/, "") + "…" : issue.previewText,
  content: issue.bodyHtml,
  description: TEST
    ? `Test copy of the ${issue.issueDate} newsletter (safe to delete)`
    : `Weekly newsletter for ${issue.issueDate} (created automatically)`,
  public: false,
  published_at: new Date().toISOString(),
  send_at: null,
};
if (settings.kit_email_template_id) payload.email_template_id = Number(settings.kit_email_template_id);

if (DRY) {
  console.log(JSON.stringify({ ...payload, content: payload.content.slice(0, 400) + " …" }, null, 2));
  process.exit(0);
}

if (!KEY) {
  report([
    "## Newsletter is ready to copy",
    `No Kit API key is set up, so no draft was created in Kit.`,
    `Open ${previewUrl} , select everything (Ctrl+A / Cmd+A), copy, and paste into a new email.`,
    `Subject: ${issue.subject}`,
  ]);
  process.exit(0);
}

// Each request to Kit gets 30 seconds.
async function kit(method, path, body) {
  let res;
  try {
    res = await fetch(API + path, {
      method,
      headers: { "Content-Type": "application/json", Accept: "application/json", "X-Kit-Api-Key": KEY },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30000),
    });
  } catch (err) {
    throw new Error(/timeout|abort/i.test(err.name) ? "Kit didn't answer within 30 seconds" : `couldn't reach Kit (${err.message})`);
  }
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = { raw: text }; }
  if (!res.ok) {
    const msg = json.errors ? json.errors.join("; ") : text.slice(0, 300);
    throw new Error(`Kit said ${res.status}: ${msg}`);
  }
  return json;
}

try {
  // This issue's emails already in Kit: drafts, and any sent (or scheduled to send).
  let drafts = [];
  let sent = [];
  try {
    // All of Kit's emails, page by page (a page holds up to 1,000), trying each page twice.
    const all = [];
    let after = "";
    for (let page = 0; page < 20; page++) {
      let list;
      try {
        list = await kit("GET", `/broadcasts?per_page=1000${after ? `&after=${encodeURIComponent(after)}` : ""}`);
      } catch {
        await new Promise((r) => setTimeout(r, 5000));
        list = await kit("GET", `/broadcasts?per_page=1000${after ? `&after=${encodeURIComponent(after)}` : ""}`);
      }
      all.push(...(list.broadcasts || []));
      after = list.pagination && list.pagination.has_next_page ? list.pagination.end_cursor : "";
      if (!after) break;
    }
    const subjectHasDate = issue.subject.includes(formatDate(issue.issueDate, "long"));
    const forThisIssue = (b) =>
      TEST
        ? b.subject === payload.subject
        : String(b.description || "").startsWith(`Weekly newsletter for ${issue.issueDate}`) || (subjectHasDate && b.subject === payload.subject);
    // A draft has no send time (and, where Kit says, the status "draft").
    const isDraft = (b) => (b.status ? b.status === "draft" : !b.send_at);
    const mine = all.filter(forThisIssue);
    drafts = mine.filter(isDraft);
    sent = mine.filter((b) => !isDraft(b));
  } catch (err) {
    // Without the list, a new draft could be a second copy of one already there, so none is made.
    // (The automatic Friday run is started again by each later update of the website that day.)
    report(["## No email draft yet", `Kit didn't list its emails (${err.message}), so no draft was made this time, to avoid making a second copy. ` +
      (SCHEDULED ? "The next website update today tries again; or use “Create this week's email draft now” in Pages CMS." : "Try “Create this week's email draft now” again in a few minutes.")]);
    process.exit(1);
  }
  // Once this issue's email has been sent (or scheduled), no second copy is made.
  if (sent.length && !TEST) {
    report([`## Email already in Kit`, `The email for the ${formatDate(issue.issueDate, "long")} issue (**${sent[0].subject}**) has already been sent or scheduled in Kit, so no new draft was made.`]);
    process.exit(0);
  }
  const existing = drafts[0] || null;
  // The automatic Friday run (started after every Friday update of the website) leaves a draft
  // made since the issue went live alone, so it never overwrites changes an editor has made in
  // Kit. A draft made before then (with the button, for a mid-week story) lacks the issue's other
  // stories, so it's brought up to date. (The Pages CMS button always refreshes the draft.)
  if (SCHEDULED && existing) {
    const madeBeforeIssue = existing.created_at && new Date(existing.created_at) < bostonTime(issue.issueDate, GO_LIVE_HOUR);
    if (!madeBeforeIssue) {
      report([`## Email already in Kit`, `**${existing.subject}** was already created; it was left as is.`]);
      process.exit(0);
    }
  }
  const result = existing
    ? await kit("PUT", `/broadcasts/${existing.id}`, payload)
    : await kit("POST", "/broadcasts", payload);
  const id = result.broadcast?.id ?? existing?.id;
  if (!id) throw new Error("Kit didn't confirm that it saved the draft. Look in Kit's Broadcasts list before trying again, so you don't end up with two drafts");
  report([
    `## Newsletter draft ${existing ? "updated" : "created"} in Kit`,
    `**${issue.subject}**. ${storiesIn(issue)} ${storiesIn(issue) === 1 ? "story" : "stories"}. Draft #${id}.`,
    "",
    "Next: log in to Kit, click **Broadcasts** in the menu on the left, find the draft, check it, and click **Send**.",
    `Web preview: ${previewUrl}`,
  ]);
} catch (err) {
  report([
    "## Could not create the Kit draft",
    String(err.message),
    "",
    `The newsletter is still available to copy and paste from ${previewUrl}`,
  ]);
  process.exit(1);
}
