// Builds the weekly email from this week's articles.
// Email clients are old-fashioned, so this uses tables and inline styles on purpose.
import { escapeHtml as e, formatDate, md, smartQuotes, words, ymd } from "./content.js";

const C = {
  ink: "#1b2547",
  text: "#262b36",
  muted: "#5d6273",
  navy: "#1e2a4d",
  slate: "#696b98",
  red: "#a23a45",
  rule: "#dcdde4",
  tint: "#eeeff6",
  paper: "#f2f3f7",
};
const SERIF = "Georgia, 'Times New Roman', serif";
const SANS = "-apple-system, 'Segoe UI', Helvetica, Arial, sans-serif";

function sectionLabel(text) {
  return `<tr><td style="padding:28px 24px 6px 24px;">
  <div style="font-family:${SANS};font-size:14px;font-weight:700;letter-spacing:1.2px;text-transform:uppercase;color:${C.navy};border-bottom:2px solid ${C.navy};padding-bottom:6px;">${e(text)}</div>
</td></tr>`;
}

// Pictures (Dec. 19): the top story's photo, and that of the first Features story that has one,
// go above the headline at full width; the other stories have none. (The small pictures beside
// each story that came before were too small to make out, were often file photos, and squeezed
// the text on phones.) A square or tall photo is shown narrower and centred, so it is no taller
// than about 360px.
function bigImage(a) {
  const ratio = a.imageRatio || 1.5;
  const w = ratio < 1.25 ? Math.round(360 * ratio) : 552;
  const centred = w < 552;
  return `<a href="${e(a.url)}" style="text-decoration:none;display:block;${centred ? "text-align:center;" : ""}"><img src="${e(a.image)}" alt="${e(a.imageAlt || "")}" width="${w}" style="display:${centred ? "inline-block" : "block"};width:100%;max-width:${w}px;height:auto;border:0;margin:0 0 12px 0;" eleventy:ignore></a>`;
}

// kind: "lead" (the top story: picture, big headline, longer opening), "photo" (a story shown
// with its picture) or "text" (no picture).
function articleBlock(a, kind) {
  const isLead = kind === "lead";
  const img = a.image && kind !== "text" ? bigImage(a) : "";
  const title = `<a href="${e(a.url)}" style="font-family:${SERIF};font-size:${isLead ? 26 : img ? 22 : 20}px;line-height:1.25;font-weight:700;color:${C.ink};text-decoration:none;">${e(smartQuotes(a.title))}</a>`;
  const teaserHtml = `<p style="font-family:${SERIF};font-size:16px;line-height:1.55;color:${C.text};margin:8px 0 8px 0;">${e(isLead ? a.teaser : words(a.teaser, 28))}</p>
  <a href="${e(a.url)}" style="font-family:${SANS};font-size:15px;font-weight:700;color:${C.navy};text-decoration:none;">Read more &rarr;</a>`;
  return `<tr><td style="padding:16px 24px 18px 24px;border-bottom:1px solid ${C.rule};">
  ${img}
  ${title}
  ${teaserHtml}
</td></tr>`;
}

// Type sizes (Dec. 19): nothing smaller than 14px, for older readers.
function eventRows(events) {
  return events
    .map(
      (ev) => `<tr><td style="padding:9px 24px;border-bottom:1px solid ${C.rule};">
  <div style="font-family:${SANS};font-size:14px;line-height:1.4;font-weight:700;color:${C.red};">${e(ev.when || formatDate(ev.event_date, "eventday"))}${ev.event_time ? " &middot; " + e(ev.event_time) : ""}</div>
  <a href="${e(ev.url)}" style="font-family:${SERIF};font-size:17px;line-height:1.35;font-weight:700;color:${C.ink};text-decoration:none;">${e(smartQuotes(ev.title))}</a>
  ${ev.series || ev.location ? `<div style="font-family:${SANS};font-size:15px;line-height:1.4;color:${C.muted};margin-top:2px;">${[ev.series, ev.location].filter(Boolean).map(e).join(" &middot; ")}</div>` : ""}
</td></tr>`
    )
    .join("\n");
}

function subLabel(text) {
  return `<tr><td style="padding:14px 24px 2px 24px;font-family:${SANS};font-size:15px;font-weight:700;color:${C.slate};">${e(text)}</td></tr>`;
}

function moreLink(href, text) {
  return `<tr><td style="padding:10px 24px 0 24px;font-family:${SANS};font-size:15px;"><a href="${e(href)}" style="color:${C.navy};font-weight:700;text-decoration:none;">${e(text)} &rarr;</a></td></tr>`;
}

// A short list of headlines with one line of detail each (later events, community notices).
function briefRows(items, detail) {
  return items
    .map(
      (a) => `<tr><td style="padding:9px 24px;border-bottom:1px solid ${C.rule};">
  <a href="${e(a.url)}" style="font-family:${SERIF};font-size:17px;line-height:1.35;font-weight:700;color:${C.ink};text-decoration:none;">${e(smartQuotes(a.title))}</a>
  ${detail(a) ? `<div style="font-family:${SANS};font-size:15px;line-height:1.4;color:${C.muted};margin-top:2px;">${detail(a)}</div>` : ""}
</td></tr>`
    )
    .join("\n");
}

/**
 * @param {object} o
 * @param {string} o.issueDate   "YYYY-MM-DD" the issue is dated
 * @param {object|null} o.lead  the top story, shown first with a large picture
 * @param {Array}  o.news        [{title,url,teaser,image,imageAlt}]
 * @param {Array}  o.features
 * @param {Array}  o.announcements  all announcements posted this week (counted, not listed)
 * @param {Array}  o.notices     community notices posted this week (listed as headlines)
 * @param {object} o.events      {boxborough, nearby}: the coming week's events [{title,url,when,event_time,location}];
 *                               later: events announced this week that happen after it
 * @param {object} o.site        site settings
 * @param {object} o.settings    newsletter settings
 * @param {object|null} o.townhall  {heading, body} if it should be shown
 */
export function buildNewsletter(o) {
  const { site, settings } = o;
  const siteUrl = site.url.replace(/\/$/, "");
  const dateLong = formatDate(o.issueDate, "weekday");
  const subject = (settings.subject || "Boxborough News – {date}").replace("{date}", formatDate(o.issueDate, "long"));

  const leadTitles = [...(o.lead ? [o.lead] : []), ...o.news, ...o.features].slice(0, 3).map((a) => smartQuotes(a.title));
  const previewText = leadTitles.length ? "This week: " + leadTitles.join(" · ") : "This week in Boxborough";

  const rows = [];
  rows.push(`<tr><td style="padding:22px 24px 14px 24px;text-align:center;border-bottom:4px solid ${C.navy};">
  <a href="${e(siteUrl)}/" style="text-decoration:none;"><img src="${e(siteUrl)}/assets/brand/email-header.png" width="480" alt="${e(site.title)}" style="display:block;margin:0 auto;width:100%;max-width:480px;height:auto;border:0;font-family:${SERIF};font-size:32px;font-weight:700;color:${C.navy};" eleventy:ignore></a>
  <div style="font-family:${SANS};font-size:14px;line-height:1.5;letter-spacing:.6px;text-transform:uppercase;color:${C.muted};margin-top:10px;">${e(dateLong).replace(/ /g, "&nbsp;")} &middot; <a href="${e(siteUrl)}/" style="color:${C.muted};">Read&nbsp;on&nbsp;the&nbsp;web</a></div>
</td></tr>
<tr><td style="height:4px;line-height:4px;font-size:0;background:${C.slate};">&nbsp;</td></tr>`);

  // Kit adds its own font, size and color to every <p>, so each paragraph here states them itself.
  // Links in the editors' note and the Town Hall note: one to the site's own pages needs the full
  // address in an email, and one copied from a story's preview page (/preview/2026/12/…, gone
  // once the story is live) points to the story itself.
  // (The address comes from Markdown, already made safe for HTML.)
  const sitePath = new URL(siteUrl + "/").pathname.replace(/\/$/, ""); // "/website" for now, then ""
  const ownLink = (href) => {
    let h = String(href);
    const relative = /^\/(?!\/)/.test(h);
    const ours = relative || h.startsWith(siteUrl + "/") || /^https?:\/\/(?:(?:www\.)?boxboroughnews\.org|boxborough-news\.github\.io\/website)\//i.test(h);
    if (!ours) return h;
    h = h.replace(/\/preview\/(?=\d{4}\/\d{2}\/[^/"]+|announcements\/[^/"]+)/, "/");
    if (!relative) return h;
    if (sitePath && (h === sitePath || h.startsWith(sitePath + "/"))) h = h.slice(sitePath.length) || "/";
    return e(siteUrl) + h;
  };

  // The editors' note: a few lines about this week's stories, signed, as in the paper's
  // earlier newsletter. It appears only in the issue it was written for (if a date is set).
  const introFor = ymd(settings.intro_issue);
  if (settings.intro && settings.intro.trim() && (!introFor || introFor === o.issueDate)) {
    const note = md
      .render(settings.intro)
      .replace(/<p>/g, `<p style="margin:0 0 12px 0;font-family:${SERIF};font-size:17px;line-height:1.55;color:${C.text};">`)
      .replace(/<li>/g, `<li style="margin:0 0 6px 0;font-family:${SERIF};font-size:17px;line-height:1.55;color:${C.text};">`)
      .replace(/<a /g, `<a style="color:${C.navy};font-weight:700;" `)
      .replace(/href="([^"]*)"/g, (m, href) => `href="${ownLink(href)}"`);
    const sig = settings.intro_signature && settings.intro_signature.trim()
      ? `<p style="margin:0;font-family:${SERIF};font-size:17px;line-height:1.55;font-style:italic;color:${C.muted};">${e(settings.intro_signature.trim())}</p>`
      : "";
    rows.push(`<tr><td style="padding:24px 24px 6px 24px;font-family:${SERIF};font-size:17px;line-height:1.55;color:${C.text};border-bottom:1px solid ${C.rule};">${note}${sig}<div style="height:16px;line-height:16px;font-size:0;">&nbsp;</div></td></tr>`);
  }

  // The order follows the home page: the lead story, News, Features, then Next Week at Town Hall
  // (official town meetings, with the optional Town Hall note), Upcoming Events (submitted by
  // the community) and Notices.
  // Pictures: the top story's, and the first Features story's that has a photo (see bigImage).
  const featured = o.features.find((a) => a.image);
  const kindOf = (a) => (a === featured ? "photo" : "text");
  if (o.lead) rows.push(articleBlock(o.lead, "lead"));
  if (o.news.length) {
    rows.push(sectionLabel("News"));
    o.news.forEach((a) => rows.push(articleBlock(a, kindOf(a))));
  }
  if (o.features.length) {
    rows.push(sectionLabel("Features"));
    o.features.forEach((a) => rows.push(articleBlock(a, kindOf(a))));
  }
  // On the preview page only: a note where the stories go, while the issue has none yet.
  if (o.noStoriesNote && !o.lead && !o.news.length && !o.features.length) {
    rows.push(`<tr><td style="padding:20px 24px 4px 24px;">
  <div style="border:2px dashed ${C.rule};padding:18px 20px;text-align:center;font-family:${SANS};font-size:16px;line-height:1.5;color:${C.muted};">${o.noStoriesNote}</div>
</td></tr>`);
  }

  const hasMeetings = (o.meetings && o.meetings.length) || o.agendas;
  if (o.townhall || hasMeetings) rows.push(sectionLabel("Next Week at Town Hall"));
  if (o.townhall) {
    rows.push(`<tr><td style="padding:12px 24px 0 24px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.tint};border-left:4px solid ${C.slate};"><tr><td style="padding:14px 18px;">
    <div style="font-family:${SERIF};font-size:15px;line-height:1.5;color:${C.text};">${md.render(o.townhall.body || "").replace(/<p>/g, `<p style="margin:6px 0;font-family:${SERIF};font-size:15px;line-height:1.5;color:${C.text};">`).replace(/<li>/g, `<li style="font-family:${SERIF};font-size:15px;line-height:1.5;color:${C.text};">`).replace(/<a /g, `<a style="color:${C.navy};" `).replace(/href="([^"]*)"/g, (m, href) => `href="${ownLink(href)}"`)}</div>
  </td></tr></table>
</td></tr>`);
  }

  if (hasMeetings) {
    const items = (o.meetings || [])
      .map((d) => `<tr><td valign="top" width="108" style="padding:7px 8px 7px 0;font-family:${SANS};font-size:15px;line-height:1.4;font-weight:700;color:${C.navy};white-space:nowrap;">${e(formatDate(d.date, "eventday"))}</td><td style="padding:7px 0;font-family:${SANS};font-size:15px;line-height:1.45;color:${C.text};">${d.events
        .map((ev) => ev.closure
          ? `<span style="color:${C.muted};font-style:italic;">${e(ev.title)}</span>`
          : `<span style="color:${C.red};font-weight:700;">${e(ev.time)}</span> ${e(ev.title)}${ev.location ? ` <span style="color:${C.muted};font-size:14px;">(${e(ev.location)})</span>` : ""}`)
        .join("<br>")}</td></tr>`)
      .join("");
    rows.push(`<tr><td style="padding:${o.townhall ? "14px" : "8px"} 24px 0 24px;">
  ${items ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${items}</table>` : ""}
  ${o.agendas ? `<div style="font-family:${SANS};font-size:15px;line-height:1.45;margin-top:8px;"><a href="${e(o.agendas.url)}" style="color:${C.navy};">Agendas posted for ${e(o.agendas.label)} &rarr;</a></div>` : ""}
  ${o.calendarLink ? `<div style="font-family:${SANS};font-size:15px;line-height:1.45;margin-top:${o.agendas ? "4px" : "8px"};"><a href="${e(o.calendarLink)}" style="color:${C.navy};">Full town calendar and agendas &rarr;</a></div>` : ""}
</td></tr>`);
  }

  const ev = o.events || { boxborough: [], nearby: [], later: [] };
  if (ev.boxborough.length || ev.nearby.length || ev.later.length) {
    rows.push(sectionLabel("Upcoming Events"));
    if (ev.boxborough.length) {
      rows.push(subLabel("In Boxborough"));
      rows.push(eventRows(ev.boxborough));
    }
    if (ev.nearby.length) {
      rows.push(subLabel("Nearby"));
      rows.push(eventRows(ev.nearby));
    }
    if (ev.later.length) {
      rows.push(subLabel("Newly announced"));
      rows.push(briefRows(ev.later, (a) => [a.when, a.location].filter(Boolean).map(e).join(" &middot; ")));
    }
    rows.push(moreLink(`${siteUrl}/events/`, "All events"));
  }


  if (o.notices && o.notices.length) {
    rows.push(sectionLabel("Notices"));
    rows.push(briefRows(o.notices, (a) => (a.organizer ? "From " + e(a.organizer) : "")));
    rows.push(moreLink(`${siteUrl}/notices/`, "All notices"));
  }

  if (settings.include_outside_the_box) {
    rows.push(`<tr><td style="padding:26px 24px 0 24px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.tint};"><tr><td style="padding:14px 18px;font-family:${SERIF};font-size:15px;line-height:1.5;color:${C.text};">
    <a href="${e(siteUrl)}/outside-the-box/" style="font-weight:700;color:${C.navy};">Outside the Box</a>: looking for more local news? Our guide points you to the community newspapers in neighboring towns.
  </td></tr></table>
</td></tr>`);
  }

  rows.push(`<tr><td style="padding:26px 24px 8px 24px;font-family:${SERIF};font-size:15px;line-height:1.55;color:${C.text};">
  ${settings.closing ? `<p style="margin:0 0 12px 0;font-family:${SERIF};font-size:15px;line-height:1.55;color:${C.text};">${e(settings.closing)}</p>` : ""}
  <p style="margin:0;font-family:${SANS};font-size:14px;line-height:1.6;color:${C.muted};">
    <a href="${e(siteUrl)}/" style="color:${C.navy};font-weight:700;">${e(siteUrl.replace(/^https?:\/\//, ""))}</a>
    ${site.facebook_url ? ` &middot; <a href="${e(site.facebook_url)}" style="color:${C.muted};">Facebook</a>` : ""}
    ${site.instagram_url ? ` &middot; <a href="${e(site.instagram_url)}" style="color:${C.muted};">Instagram</a>` : ""}
    ${site.email ? ` &middot; <a href="mailto:${e(site.email)}" style="color:${C.muted};">${e(site.email)}</a>` : ""}
  </p>
</td></tr>`);

  const bodyHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;margin:0 auto;background:#ffffff;">
${rows.join("\n")}
</table>`;

  const fullHtml = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${e(subject)}</title></head>
<body style="margin:0;padding:0;background:${C.paper};">
<div style="display:none;max-height:0;overflow:hidden;">${e(previewText)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.paper};"><tr><td style="padding:24px 8px;">
${bodyHtml}
</td></tr></table>
</body></html>`;

  // stories: the articles alone (an event or notice posted mid-week doesn't make an issue).
  const stories = (o.lead ? 1 : 0) + o.news.length + o.features.length;
  const count = stories + o.announcements.length;
  return { subject, previewText, bodyHtml, fullHtml, count, stories, issueDate: o.issueDate };
}
