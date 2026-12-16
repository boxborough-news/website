// Imports the week's stories from the editors' tracker sheet (Google Sheets) into the website.
// Run by .github/workflows/import-stories.yml ("Import stories from the tracker sheet" in Pages CMS).
//
// Articles tab: rows whose "Abby/ Cassie review" cell is filled in and whose "Publication date(s)"
// is the coming issue (or within the next month). For each, it reads the Google Doc (or Word file)
// in "Link to document", downloads the photos in "Link to photo, if applicable", and saves the
// article, scheduled for its publication date (it goes live at 6 a.m. that day; until then it's
// on the Preview page). "Top story?" and "Flyer, chart, or logo? (no trimming of photo)" (any
// heading containing "flyer") set those options.
//
// Announcements & Events tab: switched off for now ("import_announcements": false in
// src/_data/importer.json). When on, it imports rows with a "Post date"; optional columns fill in
// the event details: "Event or notice", "Event date", "Last day", "Time", "Place", "Town", "Remove after".
//
// Running it again updates what it imported earlier (matched by the Doc), unless someone has since
// edited the item in Pages CMS: those edits are kept and the item is listed as "kept".
// Settings: src/_data/importer.json. A summary is saved to src/_data/importReport.json and shown
// on the Preview page.
//
// Testing without the internet: IMPORT_FIXTURES=<folder with map.json> maps URLs to local files.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import matter from "gray-matter";
import sharp from "sharp";
import mammoth from "mammoth";
import TurndownService from "turndown";
import { todayET, issueFriday, addDays, ymd, formatDate, cleanEscapes, isPublished } from "../lib/content.js";

const S = JSON.parse(fs.readFileSync("src/_data/importer.json", "utf8"));
const SHEET_ID = (S.sheet_url.match(/\/d\/([\w-]{20,})/) || [])[1];
const ISSUE = (process.env.ISSUE || "").trim();
const FIXTURES = process.env.IMPORT_FIXTURES || "";
const FIXMAP = FIXTURES ? JSON.parse(fs.readFileSync(path.join(FIXTURES, "map.json"), "utf8")) : null;
const today = todayET();

// "Fri., Oct. 23, 1:52 a.m." in Boxborough time, for the summary on the Preview page.
function nowText() {
  const now = new Date();
  const t = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit", hour12: true }).format(now);
  return `${formatDate(todayET(), "eventday")}, ${t.replace(/\s?AM$/i, " a.m.").replace(/\s?PM$/i, " p.m.").replace(/:00 /, " ")}`;
}
const report = { ran_at: new Date().toISOString(), ran_at_text: nowText(), issue: ISSUE || issueFriday(today), added: [], updated: [], unchanged: [], kept: [], already: [], problems: [] };
const problem = (title, message) => {
  report.problems.push({ title, message });
  console.warn(`PROBLEM ${title}: ${message}`);
};

// ---------------------------------------------------------------- Fetching
class NotShared extends Error {}
class TooBig extends Error {}
// Each download gets a minute (Google can be slow to start a big file); files over 100 MB are
// refused rather than filling the computer's memory. The whole import stops taking new rows after
// 20 minutes, so its report is always saved before the workflow's 30-minute limit.
const DOWNLOAD_SECONDS = 60;
const MAX_MB = 100;
const started = Date.now();
let stoppedEarly = false;
function outOfTime() {
  if (Date.now() - started < 20 * 60 * 1000) return false;
  if (!stoppedEarly) problem("Tracker sheet", "the import took more than 20 minutes (Google was very slow), so it stopped before the last rows. Run the import again to bring in the rest.");
  stoppedEarly = true;
  return true;
}

async function get(url) {
  if (FIXMAP) {
    const f = FIXMAP[url];
    if (!f) throw new NotShared("not shared");
    return { buf: fs.readFileSync(path.join(FIXTURES, f.file)), type: f.type || "", name: f.name || "" };
  }
  let last;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, {
        redirect: "follow",
        headers: { "User-Agent": "Mozilla/5.0 (Boxborough News story import)" },
        signal: AbortSignal.timeout(DOWNLOAD_SECONDS * 1000),
      });
      if (res.status === 401 || res.status === 403 || res.status === 404) throw new NotShared(`not shared (HTTP ${res.status})`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const tooBig = (bytes) => new TooBig(`the file is too big to import (${Math.round(bytes / 1048576)} MB; the limit is ${MAX_MB} MB)`);
      const size = Number(res.headers.get("content-length") || 0);
      if (size > MAX_MB * 1048576) throw tooBig(size);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > MAX_MB * 1048576) throw tooBig(buf.length);
      const cd = res.headers.get("content-disposition") || "";
      const m = cd.match(/filename\*=UTF-8''([^;]+)/i) || cd.match(/filename="([^"]+)"/i);
      return { buf, type: res.headers.get("content-type") || "", name: m ? safeDecode(m[1]) : "" };
    } catch (err) {
      if (err instanceof NotShared || err instanceof TooBig) throw err;
      last = /timeout|abort/i.test(err.name) ? new Error(`Google didn't send the file within ${DOWNLOAD_SECONDS} seconds`) : err;
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
    }
  }
  throw last;
}

function sniff(buf) {
  const head = buf.subarray(0, 16);
  if (head[0] === 0xff && head[1] === 0xd8) return "jpeg";
  if (head.subarray(0, 4).toString("hex") === "89504e47") return "png";
  if (head.subarray(0, 4).toString() === "%PDF") return "pdf";
  if (head.subarray(0, 4).toString() === "GIF8") return "gif";
  if (head.subarray(0, 4).toString() === "RIFF" && buf.subarray(8, 12).toString() === "WEBP") return "webp";
  if (buf.subarray(4, 12).toString().startsWith("ftyp")) return "heic";
  if (head[0] === 0x50 && head[1] === 0x4b) return "docx";
  const text = buf.subarray(0, 600).toString("utf8").toLowerCase();
  if (text.includes("<html") || text.includes("<!doctype html")) return "html";
  return "text";
}

const fileId = (url) => (url.match(/\/d\/([\w-]{15,})/) || url.match(/[?&]id=([\w-]{15,})/) || [])[1] || "";
// A link to a whole Drive folder can't be imported: each photo or Doc needs its own link.
const isFolder = (url) => /drive\.google\.com\/(?:drive\/(?:u\/\d+\/)?folders\/|folderview|open\?.*\bfolder)/i.test(url);
const FOLDER_NOTE = "the link is to a Google Drive folder. The import needs a link to each file: in Drive, right-click the photo (or Doc), choose Share, then Copy link, and paste that into the tracker sheet";
const download = (id) => get(`https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t`);
const urlsIn = (text) => (String(text || "").match(/https?:\/\/[^\s,;]+/g) || []).map((u) => u.replace(/[).]+$/, ""));

// ---------------------------------------------------------------- Sheet
function parseCsv(text) {
  const rows = [];
  let row = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else if (c !== "\r") cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

async function readTab(name) {
  const url = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:csv&headers=1${name ? `&sheet=${encodeURIComponent(name)}` : ""}`;
  const { buf } = await get(url);
  if (sniff(buf) === "html") throw new NotShared("the tracker sheet isn't shared with \"anyone with the link\"");
  const rows = parseCsv(buf.toString("utf8"));
  const header = (rows.shift() || []).map((h) => h.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim());
  // Find a column by its heading: every word given must appear in it.
  const col = (...words) => header.findIndex((h) => words.every((w) => h.split(" ").includes(w) || h.includes(w)));
  const exact = (word) => header.findIndex((h) => h === word);
  return { rows: rows.filter((r) => r.some((c) => c.trim())), col, exact };
}

// decodeURIComponent, but a stray "%" leaves the text as it was instead of failing.
const safeDecode = (s) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
// "10.23.26", "10/23/2026", "2026-10-23", "Oct. 23, 2026" or "Nov 7" → "2026-10-23". The first
// date in the cell. { date, typed, year }: date is "" when there's no date, or when what was typed
// isn't a real date ("12/81/26"; typed and year then say what it looked like).
function readSheetDate(value, nearYear = today.slice(0, 4)) {
  const s = String(value || "");
  const pad = (n) => String(n).padStart(2, "0");
  const real = (y, mo, d) => {
    const typed = `${y}-${pad(mo)}-${pad(d)}`;
    return { date: ymd(typed), typed, year: Number(y) };
  };
  // Without a year ("12.18", "Nov 7"): this year, or next year for a date long past (in December,
  // "1/8" is next January).
  const yearless = (mo, d) => {
    let y = Number(nearYear);
    if (`${y}-${pad(mo)}-${pad(d)}` < addDays(today, -60)) y += 1;
    return real(y, mo, d);
  };
  let m = s.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/);
  if (m) return real(m[1], m[2], m[3]);
  m = s.match(/(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})/);
  if (m) return real(Number(m[3]) < 100 ? 2000 + Number(m[3]) : Number(m[3]), m[1], m[2]);
  m = s.match(/(?:^|[^\d./-])(\d{1,2})[./](\d{1,2})(?![\d./-])/);
  if (m) return yearless(m[1], m[2]);
  m = s.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?!\d)(?:,?\s+(\d{4}))?/i);
  if (m) {
    const mo = MONTHS.indexOf(m[1].toLowerCase()) + 1;
    return m[3] ? real(m[3], mo, m[2]) : yearless(mo, m[2]);
  }
  m = s.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(?:,?\s+(\d{4}))?/i);
  if (m) {
    const mo = MONTHS.indexOf(m[2].toLowerCase()) + 1;
    return m[3] ? real(m[3], mo, m[1]) : yearless(mo, m[1]);
  }
  return { date: "", typed: "", year: 0 };
}
const sheetDate = (value, nearYear) => readSheetDate(value, nearYear).date;

// A filled review cell approves a story, unless it says plainly that it isn't approved yet:
// "no", "hold", "not yet", "pending", "TBD", "false" (an unticked checkbox) and the like.
const NOT_APPROVED = /^(?:no|n|not yet|not approved|hold|on hold|held|false|pending|tbd|tba|wait|waiting|later|maybe|none|n\/?a|0|\?+|-+|–|—)$/i;
const approved = (text) => {
  const t = String(text || "").trim().replace(/[.!]+$/, "").trim();
  return Boolean(t) && !NOT_APPROVED.test(t);
};
// A yes/no cell (Top story, Flyer): "Yes", "Y", "x", "TRUE" (a ticked checkbox), "✓" or "1".
const ticked = (text) => {
  const t = String(text || "").trim();
  return /^y/i.test(t) || /^(?:true|x|✓|✔|☑|✅|1|on)$/i.test(t);
};

function wantedDate(d) {
  if (!d) return false;
  if (ISSUE) return d === ISSUE;
  const from = [S.import_from || "", addDays(today, -7)].sort().pop();
  return d >= from && d <= addDays(today, 30);
}

// ---------------------------------------------------------------- Documents
const turndown = new TurndownService({ headingStyle: "atx", emDelimiter: "*", bulletListMarker: "-" });
const decode = (s) => s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");

async function docTitle(id) {
  try {
    const { buf } = await get(`https://docs.google.com/document/d/${id}/edit`);
    const h = buf.toString("utf8");
    const m = h.match(/<meta property="og:title" content="([^"]*)"/) || h.match(/<title>([^<]*?)(?: - Google Docs)?<\/title>/);
    return m ? decode(m[1]).trim() : "";
  } catch {
    return "";
  }
}

// Reads the text at a link: a Google Doc, a Word file or a text file in Drive.
// Returns { markdown, title } or { file: { buf, kind } } for a PDF or picture (a flyer).
async function readDocument(url) {
  if (isFolder(url)) throw new Error(FOLDER_NOTE);
  const id = fileId(url);
  if (!id) throw new Error(`the link isn't a Google Docs or Drive link: ${url}`);
  const isNativeDoc = /docs\.google\.com\/document\//.test(url) && !/rtpof=true/.test(url);
  if (isNativeDoc) {
    try {
      const { buf } = await get(`https://docs.google.com/document/d/${id}/export?format=md`);
      if (sniff(buf) !== "html") return withPictureCount({ markdown: cleanEscapes(buf.toString("utf8")), title: await docTitle(id) });
    } catch (err) {
      if (!(err instanceof NotShared)) throw err;
    }
  }
  const { buf, name } = await download(id);
  const kind = sniff(buf);
  if (kind === "html") throw new NotShared("not shared");
  const title = (name || "").replace(/\.[a-z0-9]+$/i, "");
  if (kind === "docx") {
    const { value } = await mammoth.convertToHtml({ buffer: buf });
    return withPictureCount({ markdown: cleanEscapes(turndown.turndown(value)), title });
  }
  if (kind === "text") return { markdown: cleanEscapes(buf.toString("utf8")), title };
  return { file: { buf, kind }, title };
}

// Pictures placed in a Doc's text (a chart, a screenshot, a pasted photo) can't come in with the
// text: the import counts them, so the Preview page can say so.
function withPictureCount(doc) {
  doc.pictures = (doc.markdown.match(/!\[[^\]]*\](?:\[image\d+\]|\(data:)/g) || []).length;
  return doc;
}
const pictureNote = (n) =>
  `the Doc has ${n === 1 ? "a picture" : `${n} pictures`} in its text (a chart, screenshot or pasted photo), which the import can't bring in, so ${n === 1 ? "it was" : "they were"} left out. ` +
  `To include ${n === 1 ? "it" : "one"}, save it to Google Drive and add its link to the story's photo cell in the tracker sheet (skip this if it's there already).`;

// The words of a line without Markdown marks: links become their text, and **bold**, _italics_
// and a heading's or quote's leading "#" or ">" go (a "#" inside a headline, as in "Drive #5", stays).
const plain = (b) =>
  String(b || "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/^\s*(?:#{1,6}|>+)\s*/gm, "").replace(/[*_`\\]/g, "").replace(/\s+/g, " ").trim();
const norm = (s) => plain(s).toLowerCase().replace(/[’‘]/g, "'").replace(/[^a-z0-9]+/g, " ").trim();

function blocksOf(markdown) {
  let md = String(markdown || "").replace(/\r/g, "").replace(/ /g, " ");
  md = md.replace(/^\[image\d+\]:\s*<?data:.*$/gm, "").replace(/!\[[^\]]*\]\[image\d+\]/g, "").replace(/!\[[^\]]*\]\(data:[^)]*\)/g, "");
  md = md.replace(/https:\/\/www\.google\.com\/url\?q=([^&)\s]+)[^)\s]*/g, (m, u) => safeDecode(u));
  // Google's export can put a divider line (---) directly above the headline; give it its own block.
  md = md.replace(/^[ \t]*(-{3,}|\*{3,}|_{3,})[ \t]*$/gm, "\n$1\n");
  const blocks = md.split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
  const isRule = (b) => /^(-{3,}|\*{3,}|_{3,})$/.test(b);
  while (blocks.length && isRule(blocks[0])) blocks.shift();
  while (blocks.length && isRule(blocks[blocks.length - 1])) blocks.pop();
  return blocks;
}

// Splits a story into headline, byline and body. The headline is the Doc's first line when it's
// bold (or a heading); otherwise the Doc's title; otherwise the sheet's working title. A line
// starting "By …" right after it becomes the byline.
// A byline names its writer: "By Jane Smith", "Written by the Boxborough Historical Society". A
// first sentence that happens to start with "By" ("By Friday, the library will be closed.") isn't
// one, so it stays in the story.
const BYLINE = /^(?:(?:written|story|article|reported)\s+)?by:?\s+(.+)$/i;
const NOT_A_NAME = new Set(["the", "a", "an", "this", "that", "these", "those", "next", "last", "then", "now", "noon", "midnight",
  "today", "tomorrow", "tonight", "popular", "request", "law", "all", "far", "way", "contrast", "comparison", "design", "chance",
  "appointment", "phone", "email", "mail", "car", "foot", "hand", "registering", "signing", "visiting", "calling", "joining", "using",
  "early", "late", "mid", "spring", "summer", "fall", "autumn", "winter", "order", "doing", "making", "taking"]);
// A month or day ("By June 5", "By Friday,"), though June or April Smith can write a story.
const WHEN = /^(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?,?$|^(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?,?$/i;
function isByline(b) {
  if (!b || b.includes("\n")) return false;
  const text = plain(b);
  const m = text.match(BYLINE);
  if (!m || text.split(" ").length > 12) return false;
  let words = m[1].trim().split(/\s+/);
  // "By the Boxborough Historical Society" is a byline; "By the way, …" isn't.
  if (/^the$/i.test(words[0]) && words.length > 1) words = words.slice(1);
  const first = words[0].replace(/^[^A-Za-z]+|[^A-Za-z'’.-]+$/g, "");
  if (!/^[A-Z]/.test(first) || NOT_A_NAME.has(first.toLowerCase())) return false;
  if (WHEN.test(words[0]) && (words.length === 1 || /,$/.test(words[0]) || /^\d/.test(words[1]) || /(?:day|\.),?$/i.test(words[0]))) return false;
  // A sentence, not a name: it has a verb like "will" or "is", or ends with "!" or "?".
  return !/[!?]$/.test(text) && !/\b(?:is|are|was|were|will|would|be|been|has|have|had|can|could|should|may|might|must|do|does|did)\b/i.test(words.slice(1).join(" "));
}
// A line that is all bold, or a heading: "**Title**", "## Title".
const isBoldLine = (b) => b && !b.includes("\n") && (/^#{1,3}\s+\S/.test(b) || /^(\*\*|__)(?:(?!\1).)+\1$/.test(b));
// Some writers end paragraphs with a line break (Shift+Return) instead of a new paragraph, so a
// whole story arrives as one paragraph with line breaks in it. A line break after a full sentence
// (or after a long line) becomes a paragraph break; a line break in mid-sentence (the next line
// starts with a small letter) becomes a space; short lines without a full stop, such as an
// address or a sign-off, keep their line breaks. Tables, lists and quotes are left alone.
function paragraphsFromLineBreaks(markdown) {
  return String(markdown || "").split(/\n{2,}/).map((block) => {
    if (/^\s*(\||[-*+]\s|\d+[.)]\s|>|```)/.test(block) || !/( {2,}|\\)\n/.test(block)) return block;
    const lines = block.split(/( {2,}|\\)\n/);
    let out = lines[0];
    for (let i = 1; i < lines.length; i += 2) {
      const prev = out.slice(out.lastIndexOf("\n") + 1).replace(/[\s\\]+$/, "");
      const next = (lines[i + 1] || "").replace(/^[ \t]+/, "");
      const fullStop = /[.!?:]["”’)\]*_]*$/.test(prev);
      // A break in the middle of a sentence (the next line starts with a small letter, as in
      // "interviews with" / "the three finalists") was never meant: it becomes a space.
      const midSentence = !fullStop && /[\p{L}\d,;)”’"'*_-]$/u.test(prev) && /^\p{Ll}/u.test(next);
      const endsParagraph = !midSentence && (fullStop || prev.length >= 120);
      out = out.replace(/[ \t]+$/, "") + (endsParagraph ? "\n\n" : midSentence ? " " : "  \n") + next;
    }
    return out;
  }).join("\n\n");
}

// Google's export loses the indent of a second paragraph inside a bullet ("- Winterfest: …" then
// a paragraph that belongs to the same bullet), so the paragraph comes in as ordinary text and
// ends the list. A paragraph (or several) sitting between two bullets of the same list is put
// back inside the bullet above it. A paragraph after the last bullet is left as ordinary text,
// since that is usually where the story carries on.
function keepParagraphsInBullets(markdown) {
  const blocks = String(markdown || "").split(/\n{2,}/);
  const marker = (b) => (b.match(/^(\s*)([-*+]|\d+[.)])(\s+)/) || null);
  const kind = (m) => (m ? (/\d/.test(m[2]) ? "ol" : "ul") : "");
  for (let i = 0; i < blocks.length; i++) {
    const m = marker(blocks[i].split("\n").pop()) || marker(blocks[i]);
    if (!m || m[1]) continue;
    let j = i + 1;
    while (j < blocks.length && !marker(blocks[j]) && blocks[j].trim() && !/^\s*(#|!\[|\||>|```)/.test(blocks[j])) j++;
    if (j === i + 1 || j >= blocks.length || kind(marker(blocks[j])) !== kind(m) || marker(blocks[j])[1]) continue;
    const pad = " ".repeat(m[2].length + m[3].length);
    for (let k = i + 1; k < j; k++) blocks[k] = blocks[k].split("\n").map((l) => pad + l.trimStart()).join("\n");
    i = j - 1;
  }
  return blocks.join("\n\n");
}

function splitStory(markdown, docTitleText, fallbackTitle) {
  const blocks = blocksOf(paragraphsFromLineBreaks(markdown));
  const dateLine = /^\(?\s*\d{1,2}[-\s][a-z]{3,9}\.?[-\s]\d{2,4}\s*\)?$/i;
  // The headline, byline and date are often typed on back-to-back lines (Shift+Enter or a line
  // break) rather than as separate paragraphs. Give each of those leading lines its own block.
  for (let k = 0; k < Math.min(2, blocks.length); k++) {
    const raw = blocks[k].split("\n");
    if (raw.length < 2) continue;
    const clean = (l) => l.replace(/\\$/, "").trim();
    let n = 0;
    while (n < raw.length && (isBoldLine(clean(raw[n])) || isByline(clean(raw[n])) || dateLine.test(plain(raw[n])))) n++;
    if (!n) continue;
    const rest = raw.slice(n).join("\n").trim();
    blocks.splice(k, 1, ...raw.slice(0, n).map(clean), ...(rest ? [rest] : []));
    k += n - 1;
  }
  for (let i = 0; i < Math.min(4, blocks.length); i++) if (dateLine.test(plain(blocks[i]))) blocks.splice(i--, 1);
  const words = (b) => plain(b).split(" ").length;
  const shortLine = (b) => b && !b.includes("\n") && words(b) <= 22 && !/[.!?:]["”’)]?$/.test(plain(b));
  const dt = (docTitleText || "").replace(/\.(docx?|pdf|txt)$/i, "").trim();
  const usefulDocTitle = dt && !/^(untitled|copy of)/i.test(dt);
  let title = "";
  if (blocks.length && isBoldLine(blocks[0]) && words(blocks[0]) <= 40 && !/:["”’)]?$/.test(plain(blocks[0]))) {
    title = plain(blocks.shift());
  } else if (blocks.length && usefulDocTitle && shortLine(blocks[0]) && norm(blocks[0]) === norm(dt)) {
    title = plain(blocks.shift());
  } else {
    title = usefulDocTitle ? dt : fallbackTitle;
  }
  // Don't repeat the headline at the top of the story: drop a first line that is the headline, or
  // a bold first line that starts the same way (the Doc's title is often a shortened headline).
  const same = (b) => {
    const a = norm(b), t = norm(title);
    return a && t && (a === t || (isBoldLine(b) && (a.startsWith(t) || t.startsWith(a))));
  };
  while (blocks.length && same(blocks[0])) {
    const b = blocks.shift();
    if (norm(b).length > norm(title).length) title = plain(b);
  }
  let byline = "";
  if (blocks.length && isByline(blocks[0])) byline = plain(blocks.shift()).replace(/^(?:(?:written|story|article|reported)\s+)?by:?\s+/i, "By ");
  if (blocks.length) blocks[0] = blocks[0].replace(/^\(\s*\d{1,2}-[a-z]{3}-\d{2}\s*\)\s*/i, "");
  return { title, byline, body: keepParagraphsInBullets(blocks.join("\n\n")) };
}

function slugify(t) {
  const words = String(t).toLowerCase().replace(/[’'‘"“”]/g, "").replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/);
  let s = "";
  for (const w of words) {
    if (s && (s + "-" + w).length > 60) break;
    s = s ? `${s}-${w}` : w;
  }
  return s || "story";
}

// ---------------------------------------------------------------- Photos
// The first page of a PDF as a JPEG, and how many pages the PDF has.
function pdfToJpeg(buf) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "flyer-"));
  try {
    fs.writeFileSync(path.join(dir, "in.pdf"), buf);
    execFileSync("pdftoppm", ["-jpeg", "-r", "150", "-f", "1", "-l", "1", "-singlefile", path.join(dir, "in.pdf"), path.join(dir, "out")], { timeout: 60000 });
    let pages = 1;
    try {
      pages = Number((execFileSync("pdfinfo", [path.join(dir, "in.pdf")], { timeout: 30000 }).toString().match(/^Pages:\s+(\d+)/m) || [])[1]) || 1;
    } catch { /* page count unknown */ }
    return { jpeg: fs.readFileSync(path.join(dir, "out.jpg")), pages };
  } catch (err) {
    throw new Error(err.code === "ETIMEDOUT" ? "the PDF took too long to turn into a picture"
      : err.code === "ENOENT" ? "PDFs couldn't be turned into pictures this time (a tool was missing); import again later"
      : "the PDF couldn't be turned into a picture (it may be damaged)");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// Makes a web-sized JPEG of a picture (or the first page of a PDF). Returns { src: its /media/…
// address, file, buf }. The file is written only once its story is saved (writePictures), so a
// story the import leaves alone (edited in Pages CMS, or already on the site) keeps its photos.
async function preparePicture(source, destNoExt) {
  let { buf, kind } = source;
  let pages = 1;
  if (kind === "pdf") ({ jpeg: buf, pages } = pdfToJpeg(buf));
  else if (kind === "heic") throw new Error("the photo is in iPhone HEIC format; please save it as a JPG");
  else if (!["jpeg", "png", "gif", "webp"].includes(kind)) throw new Error("the photo link isn't a picture or PDF");
  const out = await sharp(buf, { failOn: "none" })
    .rotate()
    .flatten({ background: "#ffffff" })
    .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 82, mozjpeg: true })
    .toBuffer();
  const file = destNoExt + ".jpg";
  return { src: "/" + path.relative("src", file).split(path.sep).join("/"), file, buf: out, pages };
}

async function fetchPicture(url, destNoExt) {
  if (isFolder(url)) throw new Error(FOLDER_NOTE);
  const id = fileId(url);
  if (!id) throw new Error(`the photo link isn't a Google Drive link: ${url}`);
  const { buf } = await download(id);
  const kind = sniff(buf);
  if (kind === "html") throw new NotShared("the photo isn't shared with \"anyone with the link\"");
  return preparePicture({ buf, kind }, destNoExt);
}

function writePictures(pictures) {
  for (const p of pictures) {
    fs.mkdirSync(path.dirname(p.file), { recursive: true });
    fs.writeFileSync(p.file, p.buf);
  }
}

// Where an imported story's photos go: src/media/YEAR/MONTH/<the story's file name>.jpg (then
// -2.jpg, -3.jpg … for its other photos). Named after the whole file name, date included, so a
// story never overwrites the photo of an earlier story with the same headline (a monthly
// "Recreation Commission Briefs"), and filed by month so no folder of the photo library grows big
// enough to slow Pages CMS down. A story imported before this keeps its photos' names.
function photoBase(mdFile, existingImage) {
  const own = /^\/media\/([^?#]+)\.jpg$/.exec(String(existingImage || ""));
  if (own) return path.join("src/media", own[1]);
  const name = path.basename(mdFile, ".md");
  return path.join("src/media", name.slice(0, 4), name.slice(5, 7), name);
}

// "top photo (thumbnail…): URL  Nathan Soule: URL" → [{ label, url }]
// A photo credit written in the sheet's photo cell, as "Photo credit to LCTV", "Photo credit:
// Jane Smith", "Photo by Jane Smith", "Credit: LCTV" or "Courtesy of LCTV". Returns the credit as
// the website shows it after "Photo:" (so "LCTV", or "Photo courtesy of LCTV" for a courtesy), and
// the rest of the cell without it.
function photoCredit(cellText) {
  const text = String(cellText || "");
  const lines = text.split(/\n+/);
  const patterns = [
    [/^(?:.*?\b)?(?:photos?|pictures?|images?)\s+credits?\s*(?:to|:|-|–|—)?\s*(.+)$/i, (x) => x],
    [/^(?:.*?\b)?(?:photos?|pictures?)\s+by\s*:?\s*(.+)$/i, (x) => x],
    [/^(?:.*?\b)?(?:photos?\s+)?courtesy\s+(?:of\s+)?(.+)$/i, (x) => `Photo courtesy of ${x}`],
    [/^\s*credits?\s*(?:to|:|-|–|—)\s*(.+)$/i, (x) => x],
  ];
  for (const [i, raw] of lines.entries()) {
    const line = raw.replace(/https?:\/\/[^\s,;]+/g, " ").trim();
    for (const [re, shape] of patterns) {
      const m = line.match(re);
      if (!m) continue;
      const who = m[1].replace(/^[\s:–—-]+|[\s.;,]+$/g, "").trim();
      if (!who || who.split(/\s+/).length > 12) continue;
      return { credit: shape(who), rest: lines.filter((_, k) => k !== i).join("\n") };
    }
  }
  return { credit: "", rest: text };
}

function labeledLinks(cell) {
  const out = [];
  const re = /https?:\/\/[^\s,;]+/g;
  let last = 0, m;
  while ((m = re.exec(cell))) {
    const label = cell.slice(last, m.index).replace(/[:\-–—\s]+$/, "").replace(/^[\s,;]+/, "").trim();
    out.push({ label, url: m[0].replace(/[).]+$/, "") });
    last = m.index + m[0].length;
  }
  return out;
}

// Puts the article's other photos where they belong in the text:
//  1. where the Doc has a line like "[Photo: Nathan Soule]" or "[Photo 2]" (2 = its place in the
//     sheet's photo cell), the photo replaces that line;
//  2. otherwise just above the first short or bold line that contains the photo's label, such as
//     "Captain Tim Blankenship:" for a photo labeled "Tim Blankenship";
//  3. otherwise at the end of the article, with its label as a caption (and a note in the summary).
function placePhotos(story, extras) {
  const blocks = story.body ? story.body.split(/\n\n/) : [];
  const labelOf = (x) => (x.label && !/\b(photo|image|picture)\b/i.test(x.label) ? x.label : "");
  const picture = (x, caption) => `![${labelOf(x) || story.title}](${x.saved})${caption && labelOf(x) ? `\n\n*${labelOf(x)}*` : ""}`;
  const marker = (b) => (plain(b).match(/^\[\s*(?:photo|picture|image)\s*(?:#|no\.?)?\s*:?\s*([^\]]*)\]$/i) || [])[1];
  const isPicture = (b) => b.trim().startsWith("![");
  const atEnd = [];
  for (const x of extras) {
    const label = norm(labelOf(x));
    let i = blocks.findIndex((b) => {
      const m = marker(b);
      return m !== undefined && ((label && norm(m) === label) || norm(m) === String(x.n));
    });
    if (i >= 0) {
      const next = blocks[i + 1] || "";
      blocks[i] = picture(x, !(label && norm(next).includes(label)));
      continue;
    }
    if (label) {
      i = blocks.findIndex((b, k) => {
        if (k === 0 || isPicture(b) || marker(b) !== undefined || !norm(b).includes(label)) return false;
        const lead = (b.match(/^\s*(\*\*|__)(.+?)\1/) || [])[2];
        return plain(b).split(" ").length <= 12 || (lead && norm(lead).includes(label));
      });
      if (i >= 0) {
        blocks.splice(i, 0, picture(x, false));
        continue;
      }
    }
    atEnd.push(x);
  }
  for (const x of atEnd) {
    blocks.push(picture(x, true));
    problem(story.title, `photo ${x.n}${labelOf(x) ? ` (${labelOf(x)})` : ""} was put at the end of the article. To place it, type [Photo: ${labelOf(x) || x.n}] on its own line in the Doc where it belongs, then import again.`);
  }
  // A "[Photo: …]" line with no photo to go there must not show on the website.
  const unused = blocks.filter((b) => marker(b) !== undefined);
  for (const b of unused) {
    problem(story.title, `the Doc's line "${plain(b)}" has no photo to go with it (no photo with that label or number in the tracker sheet's photo cell, or it couldn't be downloaded), so the line was left out.`);
  }
  return blocks.filter((b) => marker(b) === undefined).join("\n\n");
}

// Photos already on the site that match the words of a note like "use firestation": each
// photo is known by its file name and by the headline and description of the stories that use
// it. Best matches first, then the most recently used. Returns up to three short descriptions.
let photoIndex = null;
function suggestPhotos(note) {
  const compact = (x) => String(x || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
  const STOP = new Set(["use", "used", "using", "same", "photo", "photos", "picture", "pic", "pics", "image", "images", "the", "a", "an", "of", "from",
    "as", "at", "for", "and", "or", "one", "old", "last", "week", "weeks", "see", "existing", "file", "jpg", "jpeg", "png", "please", "our", "in", "on", "with", "to"]);
  const words = [...new Set(String(note).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !STOP.has(w)))];
  if (!words.length) return [];
  if (!photoIndex) {
    photoIndex = new Map();
    const walk = walkDir;
    for (const f of walk("src/media")) if (/\.(jpe?g|png|gif|webp)$/i.test(f)) {
      photoIndex.set("/" + path.relative("src", f).split(path.sep).join("/"), { text: path.basename(f), used: "", title: "" });
    }
    for (const f of [...walk("src/articles"), ...walk("src/past-articles"), ...walk("src/announcements"), ...walk("src/past-announcements")]) {
      if (!f.endsWith(".md")) continue;
      let d;
      try { d = matter(fs.readFileSync(f, "utf8")).data; } catch { continue; }
      const p = photoIndex.get(d.image);
      if (!p) continue;
      p.text += ` ${d.title || ""} ${d.image_alt || ""}`;
      const when = ymd(d.date);
      if (when > p.used) Object.assign(p, { used: when, title: d.title || "" });
    }
  }
  const scored = [];
  // Long words may run together ("firestation" finds fire-station); short ones must be whole words.
  const need = words.length <= 2 ? words.length : Math.ceil(words.length / 2);
  for (const [src, p] of photoIndex) {
    const text = compact(p.text), own = new Set(p.text.toLowerCase().split(/[^a-z0-9]+/));
    const hits = words.filter((w) => (w.length >= 5 ? text.includes(w) : own.has(w))).length;
    if (hits >= need) scored.push({ src, hits, ...p });
  }
  scored.sort((a, b) => b.hits - a.hits || b.used.localeCompare(a.used) || a.src.localeCompare(b.src));
  const best = scored.length ? scored[0].hits : 0;
  return scored.filter((x) => x.hits === best).slice(0, 3).map((x) =>
    `${x.src.replace(/^\/media\//, "")}${x.title ? ` (used with "${x.title}", ${formatDate(x.used)})` : ""}`);
}

// ---------------------------------------------------------------- Writing files
const DATE_FIELDS = new Set(["date", "start_date", "end_date", "expires"]);
// Dates inside lists (an event's sessions) as "YYYY-MM-DD".
const plainValue = (v) =>
  v instanceof Date ? ymd(v)
  : Array.isArray(v) ? v.map(plainValue)
  : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plainValue(x)]))
  : v;
function frontMatter(data) {
  const lines = Object.entries(data).map(([k, v]) => {
    if (typeof v === "boolean" || typeof v === "number") return `${k}: ${v}`;
    if (v instanceof Date) return `${k}: ${ymd(v) || '""'}`;
    if (DATE_FIELDS.has(k) && /^\d{4}-\d{2}-\d{2}$/.test(v || "")) return `${k}: ${v}`;
    if (v && typeof v === "object") return `${k}: ${JSON.stringify(plainValue(v))}`;
    return `${k}: ${JSON.stringify(v == null ? "" : String(v))}`;
  });
  return `---\n${lines.join("\n")}\n---\n`;
}
const fieldText = (v) => (v instanceof Date ? ymd(v) : typeof v === "boolean" ? String(v) : String(v ?? ""));
// The photo credit counts only when there is one, so stories imported before credits were read keep
// the same fingerprint.
const hashOf = (data, body, fields) =>
  crypto.createHash("sha1").update(JSON.stringify([
    [...fields.map((f) => fieldText(data[f])), ...(data.image_credit ? [`credit:${data.image_credit}`] : [])],
    String(body || "").trim(),
  ])).digest("hex").slice(0, 16);

// The Doc (or file) an item was imported from, as recorded in its settings; "" for an item typed
// into Pages CMS, or one that can't be read.
function sourceOf(file) {
  try {
    return String(matter(fs.readFileSync(file, "utf8")).data.import_source || "");
  } catch {
    return "";
  }
}

// Every file in a folder and its subfolders.
const walkDir = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []).flatMap((e) =>
  e.isDirectory() ? walkDir(path.join(dir, e.name)) : [path.join(dir, e.name)]);
const inFolder = (file, dir) => path.normalize(file).startsWith(path.normalize(dir) + path.sep);

// What earlier imports made, by the Doc (or file) each came from: lists of { file, data }, from
// the current folders and the archive alike (read once, then kept up to date as files are saved).
let imported = null;
function remember(file, data) {
  const source = String(data.import_source || "");
  if (!source) return;
  imported.set(source, [...(imported.get(source) || []).filter((x) => x.file !== file), { file, data }]);
}
function importedFrom(source) {
  if (!imported) {
    imported = new Map();
    for (const f of ["src/articles", "src/past-articles", "src/announcements", "src/past-announcements"].flatMap(walkDir)) {
      if (!f.endsWith(".md")) continue;
      try { remember(f, matter(fs.readFileSync(f, "utf8")).data); } catch { /* unreadable: listed on the Preview page */ }
    }
  }
  return imported.get(source) || [];
}

// The article an earlier import of this Doc made for this date: { file, from, out }. When the
// Doc's row has a new date and its story hasn't come out yet (or is a draft), that story moves to
// the new date ("from" is its old date). A story that has come out stays as it is: the Doc used
// again for a later issue makes a new story ("out" lists the stories already out). Without an
// earlier import, a story typed in by hand with the very same file name counts too.
function findStory(source, file, date) {
  const earlier = importedFrom(source).filter((x) => inFolder(x.file, "src/articles") || inFolder(x.file, "src/past-articles"));
  const same = earlier.find((x) => ymd(x.data.date) === date);
  if (same) return { file: same.file, out: [] };
  const waiting = earlier.find((x) => inFolder(x.file, "src/articles") && !isPublished(x.data));
  if (waiting) return { file: waiting.file, from: ymd(waiting.data.date), out: [] };
  const out = earlier.filter((x) => isPublished(x.data));
  if (fs.existsSync(file) && [source, ""].includes(sourceOf(file))) return { file, out };
  return { file: null, out };
}

// The event or notice an earlier import of this row made: the one with the same post date (in
// the archive too, for an import of an older issue), else one in the current folder (its post
// date then changes to the row's); or else a file with the very same name typed in by hand.
function findExisting(source, file, date) {
  const earlier = importedFrom(source).filter((x) => inFolder(x.file, "src/announcements") || inFolder(x.file, "src/past-announcements"));
  const hit = earlier.find((x) => ymd(x.data.date) === date) || earlier.find((x) => inFolder(x.file, "src/announcements"));
  if (hit) return hit.file;
  if (fs.existsSync(file) && [source, ""].includes(sourceOf(file))) return file;
  return null;
}

// A file name for a new item: "2026-12-18-letter-to-the-editor.md", or "-2", "-3" … added when
// a different Doc's story already has that name.
function freeFile(dir, stem) {
  for (let n = 1; ; n++) {
    const file = path.join(dir, `${stem}${n > 1 ? `-${n}` : ""}.md`);
    if (!fs.existsSync(file)) return file;
  }
}

// A story someone already put on the site another way, most often typed into Pages CMS by hand
// for the same issue (possibly with a slightly different date): same headline, or the same
// opening words. The import leaves it alone instead of adding a second copy. Only stories dated
// within a week of this one count, so a later story that reuses a headline (a monthly
// "Recreation Commission Briefs", an update two weeks on) is still imported; so do stories
// imported from another Doc (two letters to the editor with the same headline).
function findSameStory(dir, data, body) {
  const opening = (s) => norm(String(s || "").replace(/!\[[^\]]*\]\([^)]*\)/g, " ")).split(" ").slice(0, 50).join(" ");
  const title = norm(data.title);
  const start = opening(body);
  const day = (d) => (ymd(d) ? new Date(ymd(d) + "T12:00:00Z").getTime() / 86400000 : NaN);
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith(".md")) continue;
    const p = path.join(dir, f);
    let other;
    try { other = matter(fs.readFileSync(p, "utf8")); } catch { continue; }
    if (other.data.import_source) continue; // imported from a Doc: this one's is found by findExisting
    if (!(Math.abs(day(other.data.date) - day(data.date)) <= 6)) continue;
    if ((title && norm(other.data.title) === title) || (start.split(" ").length >= 40 && opening(other.content) === start)) return { file: p, data: other.data };
  }
  return null;
}

// Writes an item, unless an earlier import of it has since been edited in Pages CMS, or the same
// story is already on the site (entered by hand). Returns what happened: "added", "updated",
// "unchanged", "kept" or "already".
function save({ dir, file, existing, data, body, fields, label }) {
  const same = existing ? null : findSameStory(dir, data, body);
  if (same) {
    const d = ymd(same.data.date);
    report.already.push(`${label} (matches "${same.data.title || path.basename(same.file)}"${d ? ` for ${formatDate(d)}` : ""}${same.data.draft === true ? ", a draft" : ""})`);
    return "already";
  }
  data.import_hash = hashOf(data, body, fields);
  if (existing) {
    const old = matter(fs.readFileSync(existing, "utf8"));
    const untouched = old.data.import_hash && hashOf(old.data, old.content, fields) === String(old.data.import_hash);
    if (!untouched) return report.kept.push(label), "kept";
    if (String(old.data.import_hash) === data.import_hash) return report.unchanged.push(label), "unchanged";
    data.draft = old.data.draft === true ? true : data.draft; // keep a Draft tick
    // What an editor added in Pages CMS that the import leaves blank (a summary, a photo
    // description or caption, an event's sessions or cost) stays.
    for (const [k, v] of Object.entries(old.data)) {
      if (fields.includes(k) || ["image_credit", "import_source", "import_hash"].includes(k)) continue;
      if ((data[k] === undefined || data[k] === "") && v !== "" && v != null) data[k] = v;
    }
    fs.writeFileSync(existing, frontMatter(data) + body.trim() + "\n");
    importedFrom(data.import_source), remember(existing, data);
    return report.updated.push(label), "updated";
  }
  fs.writeFileSync(file, frontMatter(data) + body.trim() + "\n");
  importedFrom(data.import_source), remember(file, data);
  report.added.push(label);
  return "added";
}
const writesPhotos = (status) => ["added", "updated", "unchanged"].includes(status);

// ---------------------------------------------------------------- Articles
const ARTICLE_FIELDS = ["title", "date", "section", "byline", "image", "image_fit", "top_story", "draft"];

async function importArticles() {
  const tab = await readTab(S.articles_tab);
  const c = {
    title: tab.exact("article") >= 0 ? tab.exact("article") : tab.col("article"),
    type: tab.col("content", "type"),
    top: tab.col("top", "story"),
    flyer: tab.col("flyer"),
    pub: tab.col("publication", "date"),
    review: tab.col("abby", "review") >= 0 ? tab.col("abby", "review") : tab.col("cassie", "review"),
    doc: tab.col("link", "document"),
    photo: tab.col("link", "photo"),
  };
  const NEEDED = { title: "Article", type: "Content type", pub: "Publication date", review: "Abby/Cassie review", doc: "Link to document" };
  for (const [k, heading] of Object.entries(NEEDED)) {
    if (c[k] < 0) throw new Error(`the articles tab has no "${heading}" column (its heading may have been changed), so nothing was imported. Put the heading back as it was, then import again`);
  }
  // A missing photo, Top story or Flyer column (its heading changed, say) mustn't strip what
  // stories already have.
  const missing = [["photo", "Link to photo"], ["top", "Top story?"], ["flyer", "Flyer, chart, or logo?"]].filter(([k]) => c[k] < 0).map(([, h]) => `"${h}"`);
  if (missing.length) {
    problem("Tracker sheet", `the articles tab has no ${missing.join(" or ")} column (its heading may have been changed). ` +
      (c.photo < 0 ? "Stories already on the site were left as they were, and new stories came in without photos. " : "Stories already on the site keep their own setting for it. ") +
      "Put the heading back as it was, then import again.");
  }
  const thisYear = Number(today.slice(0, 4));
  const cellsOf = (r) => (i) => (i >= 0 ? (r[i] || "").trim() : "");
  // A Doc on more than one approved row for these weeks is imported once, for its latest date
  // (the newest plan for it); the other rows are listed under Please check.
  const latestFor = new Map();
  for (const r of tab.rows) {
    const cell = cellsOf(r);
    const pub = readSheetDate(cell(c.pub)).date;
    const id = fileId(urlsIn(cell(c.doc))[0] || "");
    if (id && approved(cell(c.review)) && wantedDate(pub) && !(latestFor.get(id) >= pub)) latestFor.set(id, pub);
  }
  const seen = new Set();
  for (const r of tab.rows) {
    if (outOfTime()) break;
    const cell = cellsOf(r);
    const when = readSheetDate(cell(c.pub));
    const pub = when.date;
    const ok = approved(cell(c.review));
    const working = cell(c.title) || "(untitled)";
    // An approved story whose date was mistyped ("12/81/26") would otherwise be skipped silently.
    if (ok && !pub && when.typed && when.year >= thisYear && when.year <= thisYear + 1) {
      problem(working, `the publication date "${cell(c.pub)}" isn't a real date, so the story wasn't imported. Correct the date in the tracker sheet, then import again.`);
      continue;
    }
    if (!wantedDate(pub)) continue;
    const docUrl = urlsIn(cell(c.doc))[0];
    const docId = docUrl ? fileId(docUrl) : "";
    if (!ok) {
      // Taking back an approval in the sheet doesn't take a story off the site: say so when one
      // from this Doc is still on its way (or already out).
      const out = docId && importedFrom(`doc:${docId}`).find((x) => inFolder(x.file, "src/articles") && x.data.draft !== true &&
        (ymd(x.data.date) === pub || !isPublished(x.data)));
      if (out) {
        problem(out.data.title || working, `the review cell in the tracker sheet is ${cell(c.review) ? `"${cell(c.review)}"` : "empty"} now, but the story ` +
          `${isPublished(out.data) ? "is on the website" : `is still scheduled for ${formatDate(ymd(out.data.date))}`}. To take it off the site, open it in Pages CMS and tick Draft.`);
      }
      continue;
    }
    if (!docUrl) { problem(working, "no link in \"Link to document\""); continue; }
    if (!docId) {
      problem(working, isFolder(docUrl) ? FOLDER_NOTE : `the link in "Link to document" isn't a Google Docs or Drive link: ${docUrl}`);
      continue;
    }
    if (seen.has(docId) || latestFor.get(docId) !== pub) {
      const later = latestFor.get(docId);
      problem(working, later === pub
        ? "its Doc is also linked on another approved row for the same issue, so this row was skipped (each Doc is imported once)."
        : `its Doc is also linked on an approved row for ${formatDate(later)}, so this row (for ${formatDate(pub)}) was skipped: each Doc is imported once, for its latest date. ` +
          `A story already on the site from this row stays as it is. To run the story in both issues, make a copy of the Doc for one of them.`);
      continue;
    }
    seen.add(docId);
    try {
      const doc = await readDocument(docUrl);
      if (doc.file) throw new Error("the document link is a picture or PDF, not a Doc or Word file");
      const story = splitStory(doc.markdown, doc.title, working);
      if (!story.body) throw new Error("the document is empty");
      if (doc.pictures) problem(story.title, pictureNote(doc.pictures));
      const type = cell(c.type).toLowerCase();
      const section = /feature/.test(type) ? "features" : /news/.test(type) ? "news" : "";
      if (!section) problem(story.title, `"Content type" is "${cell(c.type)}"; filed under News`);
      const slug = slugify(story.title);
      const source = `doc:${docId}`;
      const found = findStory(source, path.join("src/articles", `${pub}-${slug}.md`), pub);
      const existing = found.file;
      const file = existing || freeFile("src/articles", `${pub}-${slug}`);
      let old = {};
      if (existing) try { old = matter(fs.readFileSync(existing, "utf8")).data; } catch { /* unreadable: new names */ }
      // Without the photo column, a story already on the site is left as it was (see above).
      if (existing && c.photo < 0) continue;
      const base = photoBase(file, old.image || "");
      // Photos: the one labeled "top"/"thumbnail" (or the first) is the main photo; the rest go
      // at the end of the article, each with its label as a caption.
      let image = "";
      const extras = [];
      const pictures = [];
      const failed = [];
      const photos = c.photo >= 0 ? labeledLinks(cell(c.photo)) : [];
      // A photo cell with words but no link (e.g. "use firestation"): say so on the Preview page
      // and suggest photos already on the site that match, so an editor can pick one.
      const photoNote = photoCredit(cell(c.photo)).rest.replace(/https?:\/\/[^\s,;]+/g, "").trim();
      if (!photos.length && photoNote) {
        const matches = suggestPhotos(photoNote);
        problem(story.title, `the photo cell says "${photoNote}" but has no link, so the story came in without a photo. ` +
          `Choose one in Pages CMS (open the article, click Main photo and pick it from the photo library).` +
          (matches.length ? ` Photos already on the site that may match: ${matches.join("; ")}.` : ` No photo on the site has a name matching those words.`));
      }
      const mainIdx = Math.max(0, photos.findIndex((p) => /\b(top|thumbnail|main|lead)\b/i.test(p.label)));
      for (const [i, p] of photos.entries()) {
        try {
          const pic = await fetchPicture(p.url, i === mainIdx ? base : `${base}-${extras.length + 2}`);
          pictures.push(pic);
          if (pic.pages > 1) problem(story.title, `photo ${i + 1} is a PDF with ${pic.pages} pages; only the first page is shown.`);
          if (i === mainIdx) image = pic.src;
          else extras.push({ ...p, saved: pic.src, n: i + 1 });
        } catch (err) {
          failed.push(`photo ${i + 1}: ${err instanceof NotShared ? "it isn't shared with \"anyone with the link\"" : err.message}`);
        }
      }
      // A photo that couldn't be downloaded this time (Google was slow, or its sharing changed)
      // mustn't take away the photos a story already has: that story is left as it was.
      if (failed.length && existing) {
        problem(story.title, `${failed.join("; ")}. So the story was left as it was, photos included; once the photo works, import again to bring in any changes.`);
        continue;
      }
      for (const f of failed) problem(story.title, f);
      const body = placePhotos(story, extras);
      const status = save({
        dir: "src/articles",
        file,
        existing,
        fields: ARTICLE_FIELDS,
        label: story.title,
        body,
        data: {
          title: story.title,
          date: pub,
          section: section || "news",
          byline: story.byline,
          summary: "",
          image,
          image_alt: "",
          image_caption: "",
          image_fit: c.flyer >= 0 ? (ticked(cell(c.flyer)) ? "full" : "photo") : old.image_fit || "photo",
          image_credit: image ? photoCredit(cell(c.photo)).credit : "",
          top_story: c.top >= 0 ? ticked(cell(c.top)) : old.top_story === true,
          draft: false,
          import_source: source,
        },
      });
      if (writesPhotos(status)) writePictures(pictures);
      // The row's date changed before the story came out: it moved (or should have).
      if (found.from && status === "updated") {
        report.updated[report.updated.length - 1] += ` (moved from ${formatDate(found.from)} to ${formatDate(pub)})`;
        problem(story.title, `moved from ${formatDate(found.from)} to ${formatDate(pub)}, as the tracker sheet now says (it hadn't come out yet).`);
      }
      if (found.from && status === "kept") {
        problem(story.title, `the tracker sheet now has it for ${formatDate(pub)}, but the story (for ${formatDate(found.from)}) was edited in Pages CMS, so the import left it alone. If it should move, change its date in Pages CMS.`);
      }
      if (found.from && old.draft === true && writesPhotos(status)) {
        problem(story.title, `it's still ticked as a Draft in Pages CMS, so it won't appear on ${formatDate(pub)} until the tick is cleared.`);
      }
      // The Doc was used for a story that has already come out: that story stays, and this is a new one.
      if (!existing && found.out.length && ["added"].includes(status)) {
        const o = found.out[0].data;
        problem(story.title, `its Doc was used before, for "${o.title}" (${formatDate(ymd(o.date))}), which has already come out. That story stays as it is, and this one was added as a new story for ${formatDate(pub)}. ` +
          `If the change was meant as a correction to the earlier story, delete the new one in Pages CMS and correct the earlier story there instead.`);
      }
    } catch (err) {
      problem(working, err instanceof NotShared ? "the document isn't shared with \"anyone with the link\"" : err.message);
    }
  }
}

// ---------------------------------------------------------------- Announcements & events
const ANNOUNCEMENT_FIELDS = ["title", "date", "type", "start_date", "end_date", "time", "location", "town", "organizer", "expires", "image", "draft"];

async function importAnnouncements() {
  let tab;
  try {
    tab = await readTab(S.announcements_tab);
  } catch (err) {
    return problem(S.announcements_tab, err.message);
  }
  const c = {
    post: tab.col("post", "date"),
    title: tab.exact("notice") >= 0 ? tab.exact("notice") : tab.col("notice"),
    organizer: tab.col("submitting"),
    inbox: tab.col("in", "box"),
    text: tab.col("link", "announcement"),
    flyer: tab.col("flyer"),
    kind: tab.col("event", "or", "notice"),
    start: tab.col("event", "date"),
    end: tab.col("last", "day"),
    time: tab.col("time"),
    place: tab.col("place"),
    town: tab.col("town"),
    expires: tab.col("remove", "after"),
  };
  if (c.post < 0) {
    console.log(`The "${S.announcements_tab}" tab has no "Post date" column yet, so no announcements were imported.`);
    return;
  }
  const seen = new Set();
  for (const r of tab.rows) {
    if (outOfTime()) break;
    const cell = (i) => (i >= 0 ? (r[i] || "").trim() : "");
    const post = sheetDate(cell(c.post));
    if (!wantedDate(post)) continue;
    const title = cell(c.title);
    if (!title) continue;
    const textCell = cell(c.text);
    const links = urlsIn(textCell);
    const key = links[0] ? `file:${fileId(links[0])}` : `title:${slugify(title)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    try {
      const slug = slugify(title);
      const existing = findExisting(key, path.join("src/announcements", `${post}-${slug}.md`), post);
      const file = existing || freeFile("src/announcements", `${post}-${slug}`);
      // Flyers go in src/media/announcements/, named after the whole file name (date included), so
      // a repeated title ("Boxborough Museum Open") never overwrites an earlier flyer.
      let base = path.join("src/media/announcements", path.basename(file, ".md"));
      if (existing) try {
        const own = /^\/media\/([^?#]+)\.jpg$/.exec(String(matter(fs.readFileSync(existing, "utf8")).data.image || ""));
        if (own) base = path.join("src/media", own[1]);
      } catch { /* unreadable: new name */ }
      let body = "";
      let flyerSource = null;
      if (links[0]) {
        const doc = await readDocument(links[0]);
        if (doc.file) flyerSource = doc.file;
        else body = splitStory(doc.markdown, title, title).body;
        if (doc.pictures) problem(title, pictureNote(doc.pictures));
      } else {
        body = textCell;
      }
      let image = "";
      const pictures = [];
      const flyerUrl = urlsIn(cell(c.flyer))[0];
      try {
        const pic = flyerUrl ? await fetchPicture(flyerUrl, base) : flyerSource ? await preparePicture(flyerSource, base) : null;
        if (pic) { pictures.push(pic); image = pic.src; }
        if (pic && pic.pages > 1) problem(title, `the flyer is a PDF with ${pic.pages} pages; only the first page is shown, so make sure the details are typed into the notice too.`);
      } catch (err) {
        problem(title, `flyer: ${err.message}`);
      }
      if (!body && image) problem(title, "there's only a flyer; please type the key facts (date, time, place) into the details");
      const kindText = cell(c.kind).toLowerCase();
      const start = sheetDate(cell(c.start), post.slice(0, 4));
      const type = /event/.test(kindText) ? "event" : /notice/.test(kindText) ? "notice" : start ? "event" : "notice";
      let draft = false;
      if (type === "event" && !start) {
        draft = true;
        problem(title, "it's an event but has no \"Event date\"; saved as a draft until the date is added in Pages CMS");
      }
      const town = cell(c.town) || (/in\s*box/i.test(cell(c.inbox)) ? "Boxborough" : "");
      const status = save({
        dir: "src/announcements",
        file,
        existing,
        fields: ANNOUNCEMENT_FIELDS,
        label: title,
        body,
        data: {
          title,
          date: post,
          type,
          start_date: start,
          end_date: sheetDate(cell(c.end), post.slice(0, 4)),
          time: cell(c.time),
          location: cell(c.place),
          town,
          organizer: cell(c.organizer),
          cost: "",
          registration: "",
          link: "",
          expires: type === "notice" ? sheetDate(cell(c.expires), post.slice(0, 4)) : "",
          summary: "",
          image,
          image_alt: "",
          image_fit: "full",
          image_caption: "",
          draft,
          import_source: key,
        },
      });
      if (writesPhotos(status)) writePictures(pictures);
    } catch (err) {
      problem(title, err instanceof NotShared ? "the announcement link isn't shared with \"anyone with the link\"" : err.message);
    }
  }
}

// ---------------------------------------------------------------- Run
try {
  if (!SHEET_ID) throw new Error("src/_data/importer.json has no valid sheet_url");
  await importArticles();
  if (S.import_announcements) await importAnnouncements();
} catch (err) {
  problem("Tracker sheet", err instanceof NotShared ? "the tracker sheet isn't shared with \"anyone with the link\"" : err.message);
}
fs.writeFileSync("src/_data/importReport.json", JSON.stringify(report, null, 2) + "\n");
const lines = [
  `## Story import for ${report.issue}`,
  `New: ${report.added.length} · Updated: ${report.updated.length} · Unchanged: ${report.unchanged.length} · Kept as edited in Pages CMS: ${report.kept.length} · Already on the site: ${report.already.length} · Problems: ${report.problems.length}`,
  ...report.added.map((t) => `- New: ${t}`),
  ...report.updated.map((t) => `- Updated: ${t}`),
  ...report.kept.map((t) => `- Kept as edited in Pages CMS: ${t}`),
  ...report.already.map((t) => `- Already on the site (entered by hand), not imported again: ${t}`),
  ...report.problems.map((p) => `- Problem with "${p.title}": ${p.message}`),
];
console.log(lines.join("\n"));
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join("\n") + "\n");
