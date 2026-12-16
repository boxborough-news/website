import fs from "node:fs";
import QRCode from "qrcode";
import { HtmlBasePlugin } from "@11ty/eleventy";
import { eleventyImageTransformPlugin } from "@11ty/eleventy-img";
import rssPlugin from "@11ty/eleventy-plugin-rss";
import { imageOptions } from "./lib/share-image.js";
import { newHomeFor as oldSiteHome } from "./lib/old-links.js";
import {
  md, todayET, ymd, addDays, formatDate, formatRange, isPublished, teaser, stripHtml, smartQuotes, words, sentences,
  preview, weekStart, issueFriday, parseTimeRange, icsCalendar, googleCalendarUrl, weekdayList, nextOnDays, daysLabel, continued,
  agendasLink, currentIssueFriday, siteAddress,
} from "./lib/content.js";

const site = JSON.parse(fs.readFileSync("src/_data/site.json", "utf8"));
// SITE_URL (set in the GitHub workflow) wins over the value in Site Settings.
const siteUrl = siteAddress(process.env.SITE_URL || site.url);
if (siteUrl.toLowerCase() !== String(process.env.SITE_URL || site.url || "").trim().replace(/\/+$/, "").toLowerCase()) {
  console.warn(`[site] The website address "${process.env.SITE_URL || site.url}" was read as ${siteUrl}. Check "Website address" in Site settings.`);
}
const pathPrefix = new URL(siteUrl + "/").pathname;

const titleOf = (i) => String(i.data.title ?? "");
const byNewest = (a, b) =>
  ymd(b.data.date).localeCompare(ymd(a.data.date)) ||
  (b.data.top_story === true) - (a.data.top_story === true) ||
  titleOf(a).localeCompare(titleOf(b));

// The latest issue that has come out: the most recent Friday, from 6 a.m. that day (before then,
// the Friday before). Until Friday's stories go live, the home page, the flyer and the sample email
// stay on last week's full issue, rather than switching at midnight to an issue with only the
// week's mid-week stories in it.
const lastFriday = () => currentIssueFriday();
// The newest issue (Friday) with articles that has come out. Falls back to the newest issue.
const currentIssue = (all, last = lastFriday()) => {
  const out = all.find((i) => issueFriday(i.data.date) <= last);
  return issueFriday((out || all[0]).data.date);
};

export default function (eleventyConfig) {
  eleventyConfig.setLibrary("md", md);

  eleventyConfig.addPassthroughCopy({ "src/assets": "assets" });
  // Uploaded documents (PDF flyers, agendas…) are published as-is. Uploaded photos are NOT:
  // only the resized versions made below go on the site, which keeps it small and fast.
  eleventyConfig.addPassthroughCopy("src/media/**/*.{pdf,PDF,doc,docx,xls,xlsx,ppt,pptx,txt,csv,mp3,m4a,mp4}");

  eleventyConfig.addGlobalData("siteUrl", siteUrl);
  eleventyConfig.addGlobalData("today", todayET());

  // ---- One bad file never stops the whole website --------------------------------------
  // (On Dec. 6, 2026 a single repeated title stopped every update for a day.) An item that
  // can't be read properly is left off the website instead, and the Preview page lists it
  // under "Please check" (src/_data/previewChecks.js) so an editor can fix it.
  //
  // Settings (front matter) that aren't valid YAML: read as an empty draft.
  const readYaml = eleventyConfig.frontMatterParsingOptions?.engines?.yaml;
  if (typeof readYaml === "function") {
    eleventyConfig.setFrontMatterParsingOptions({
      engines: {
        yaml: (text, options) => {
          try {
            return readYaml(text, options);
          } catch (err) {
            const problem = String(err.message || err).split("\n")[0];
            console.warn(`[front matter] ${options?.filePath || "A file"} can't be read (${problem}); it is left off the website.`);
            return { draft: true, front_matter_error: problem };
          }
        },
      },
    });
  }
  // A "date" typed as text that isn't a real date ("TBD", "Dec 18") would make Eleventy stop with
  // an error. Such an item is left off the website below (it has no publication date), so any
  // date will do for Eleventy's own use. (The site itself only uses the day, "YYYY-MM-DD".)
  const specialDates = new Set(["git last modified", "last modified", "git created", "created"]);
  eleventyConfig.addDateParsing((value) => {
    if (typeof value !== "string" || specialDates.has(value.trim().toLowerCase())) return undefined;
    const day = ymd(value);
    return day ? new Date(day + "T00:00:00Z") : new Date(0);
  });

  // Drafts, and articles dated in the future, are left out until their day comes.
  // (The site rebuilds itself every morning, so scheduled articles appear on time.)
  eleventyConfig.addPreprocessor("unpublished", "md", (data) => {
    if (data.front_matter_error) return false;
    const p = data.page.inputPath;
    if (!/\/(past-)?articles\/|\/(past-)?announcements\//.test(p)) return;
    // Without a real publication date an article, event or notice has no place on the site.
    if (!ymd(data.date)) return false;
    if (!isPublished(data)) return false;
  });

  // ---- Plugins -------------------------------------------------------------
  eleventyConfig.addPlugin(HtmlBasePlugin);

  // Links to other websites open in a new tab, so readers keep our page open (as on the old
  // site). Links within this site, including boxboroughnews.org addresses, stay in the same tab.
  const ownHosts = new Set([new URL(siteUrl).host, "boxboroughnews.org", "www.boxboroughnews.org"]);
  // Links to a story on the old Google Sites site (boxboroughnews.org/…#h.code) are pointed
  // straight at that story on this site (lib/old-links.js).
  const prefix = (pathPrefix || "/").replace(/\/$/, "");
  const newHomeFor = (href) => {
    const to = oldSiteHome(href);
    return to ? prefix + to : null;
  };
  // Links that editors copy from the website while it lives at its temporary address
  // (boxborough-news.github.io/website/…) become links within the site, so they keep working
  // after boxboroughnews.org moves over.
  const TEMPORARY = /^https?:\/\/boxborough-news\.github\.io\/website(\/[^"'\s]*)?$/i;
  // A link copied from a story's preview page (/preview/2026/12/…) points to the story itself:
  // the preview page goes away once the story is live. (Not on the preview pages themselves.)
  const PREVIEW_ITEM = new RegExp(`^(?:${prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})?/preview/(?=\\d{4}/\\d{2}/[^/]+|announcements/[^/]+)`);
  eleventyConfig.addTransform("external-links-new-tab", function (content) {
    if (!(this.page.outputPath || "").endsWith(".html")) return content;
    const onPreview = String(this.page.url || "").startsWith("/preview/");
    // The email's web copies (/newsletter/…, /preview/email/) keep their full addresses, since
    // they're copied into emails, where a link without the website's address doesn't work.
    const email = /^\/(?:newsletter|preview\/email)\//.test(String(this.page.url || ""));
    return content.replace(/<a\s[^>]*>/gi, (tag) => {
      const href = (tag.match(/\shref\s*=\s*["']([^"']*)["']/i) || [])[1] || "";
      const temporary = !email && href.match(TEMPORARY);
      let own = temporary ? prefix + (temporary[1] || "/") : href;
      if (!onPreview && !email) own = own.replace(PREVIEW_ITEM, prefix + "/");
      if (own !== href) return tag.replace(href, own);
      const moved = /^https?:\/\//i.test(href) && newHomeFor(href);
      if (moved) return tag.replace(href, moved);
      if (!/^https?:\/\//i.test(href) || /\starget\s*=/i.test(tag)) return tag;
      let host = "";
      try { host = new URL(href).host.toLowerCase(); } catch { return tag; }
      if (ownHosts.has(host)) return tag;
      const withRel = /\srel\s*=/i.test(tag)
        ? tag.replace(/\srel\s*=\s*(["'])(.*?)\1/i, (m, q, v) => (/\bnoopener\b/.test(v) ? m : ` rel=${q}${v} noopener${q}`))
        : tag.replace(/>$/, ' rel="noopener">');
      return withRel.replace(/>$/, ' target="_blank">');
    });
  });
  eleventyConfig.addPlugin(rssPlugin);
  // A story's text for the feed: photos are left out (feed readers would get the full-size
  // originals, which aren't published), and links within the site get the site's address prefix.
  eleventyConfig.addFilter("feedHtml", (html) =>
    String(html || "")
      .replace(/<figure\b[^>]*>\s*(?:<picture\b[\s\S]*?<\/picture>|<img\b[^>]*>)\s*(?:<figcaption\b[\s\S]*?<\/figcaption>)?\s*<\/figure>/gi, "")
      .replace(/<picture\b[\s\S]*?<\/picture>/gi, "")
      .replace(/<img\b[^>]*>/gi, "")
      .replace(/<p>\s*<\/p>/g, "")
      .replace(/(\s(?:href|src))="\/(?!\/)/g, `$1="${prefix}/`));
  eleventyConfig.addPlugin(eleventyImageTransformPlugin, {
    ...imageOptions,
    formats: ["webp", "jpeg"],
    widths: [640, 1200],
    failOnError: false,
    htmlOptions: {
      imgAttributes: {
        loading: "lazy",
        decoding: "async",
        sizes: "(min-width: 760px) 700px, 100vw",
      },
    },
  });

  // ---- Collections ---------------------------------------------------------
  // Articles: src/articles holds the last two months; older ones live in src/past-articles/YEAR/MONTH/
  // (moved there automatically each month, see scripts/archive-old-articles.js). Where a file
  // lives makes no difference to the website: addresses, sections and search are the same.
  const articles = (api) => api.getFilteredByGlob(["src/articles/*.md", "src/past-articles/**/*.md"]).sort(byNewest);
  // Events and notices: likewise src/announcements, and src/past-announcements/YEAR/ for those
  // that finished more than two months ago (moved by the same monthly script).
  const announcements = (api) => api.getFilteredByGlob(["src/announcements/*.md", "src/past-announcements/**/*.md"]).sort(byNewest);

  eleventyConfig.addCollection("articles", articles);
  eleventyConfig.addCollection("news", (api) => articles(api).filter((i) => i.data.section === "news"));
  eleventyConfig.addCollection("features", (api) => articles(api).filter((i) => i.data.section === "features"));
  eleventyConfig.addCollection("announcements", announcements);
  eleventyConfig.addCollection("menuPages", (api) =>
    api
      .getFilteredByGlob("src/pages/*.md")
      .filter((p) => p.data.show_in_menu)
      .sort((a, b) => (a.data.menu_order || 99) - (b.data.menu_order || 99))
  );
  eleventyConfig.addCollection("everything", (api) => [...articles(api), ...announcements(api)].sort(byNewest));

  // ---- Events and notices -------------------------------------------------
  // (Worked out here rather than read from computed data, which isn't ready when collections are built.)
  const kindOf = (i) => (i.data.type === "notice" ? "notice" : i.data.type === "event" || ymd(i.data.start_date) ? "event" : "notice");
  const isEvent = (i) => kindOf(i) === "event";
  const isNotice = (i) => kindOf(i) === "notice";
  const startOf = (i) => ymd(i.data.start_date);
  // An event's last day: its last day, or its date, or the date of its last session (so a series
  // isn't listed under Past events while sessions are still to come).
  const endOf = (i) => {
    const sessions = (Array.isArray(i.data.sessions) ? i.data.sessions : []).map((x) => ymd(x && x.date));
    return [ymd(i.data.end_date), ymd(i.data.start_date), ...sessions].filter(Boolean).sort().at(-1) || "";
  };
  const minutes = (t) => (parseTimeRange(t) || { start: -1 }).start;

  // One row per date people can attend: a single event is one row, a series with
  // "sessions" is one row per session. Rows that have ended are dropped. `from`: as at that day
  // (default today); `extra`: more items to include (the scheduled ones, for the email preview).
  function eventRows(api, from, extra = []) {
    const today = from || todayET();
    const rows = [];
    for (const item of [...announcements(api), ...extra].filter(isEvent)) {
      const d = item.data;
      const base = { item, url: item.url, organizer: d.organizer || "" };
      if (Array.isArray(d.sessions) && d.sessions.length) {
        for (const s of d.sessions) {
          if (!s) continue;
          const date = ymd(s.date);
          if (!date || date < today) continue;
          rows.push({ ...base, date, end: date, sort: date, ongoing: false, title: String(s.title || d.title || ""), series: String(d.title || ""),
            time: s.time || "", location: s.location || d.location || "", town: s.town || d.town || "" });
        }
      } else {
        const start = startOf(item);
        const end = ymd(item.data.end_date) > start ? ymd(item.data.end_date) : start;
        if (!start || end < today) continue;
        const days = weekdayList(d.weekdays);
        if (days.length && end > start) {
          // A run on certain days each week (a market every Saturday, a show Thursday to Sunday):
          // list it on its next date, with "Runs through …".
          const next = nextOnDays(start > today ? start : today, end, days);
          if (!next) continue;
          rows.push({ ...base, date: next, end: next, sort: next, ongoing: false, runsThrough: end,
            days: /\b(mon|tue|wed|thu|fri|sat|sun)/i.test(d.time || "") ? "" : daysLabel(d.weekdays),
            title: String(d.title || ""), series: "", time: d.time || "", location: d.location || "", town: d.town || "" });
          continue;
        }
        const ongoing = start < today;
        rows.push({ ...base, date: start, end, sort: ongoing ? today : start, ongoing, title: String(d.title || ""), series: "",
          time: d.time || "", location: d.location || "", town: d.town || "" });
      }
    }
    return rows.sort((a, b) => a.sort.localeCompare(b.sort) || (a.ongoing - b.ongoing) || minutes(a.time) - minutes(b.time) || a.title.localeCompare(b.title));
  }
  eleventyConfig.addCollection("eventRows", (api) => eventRows(api));

  // Upcoming rows grouped into This week / Next week / Later (weeks run Monday to Sunday).
  eleventyConfig.addCollection("eventGroups", (api) => {
    const today = todayET();
    const thisSun = addDays(weekStart(today), 6);
    const nextSun = addDays(thisSun, 7);
    const groups = [
      { key: "this-week", label: "This week", range: formatRange(today, thisSun), rows: [] },
      { key: "next-week", label: "Next week", range: formatRange(addDays(thisSun, 1), nextSun), rows: [] },
      { key: "later", label: "Later", range: "", rows: [] },
    ];
    for (const r of eventRows(api)) {
      groups[r.sort <= thisSun ? 0 : r.sort <= nextSun ? 1 : 2].rows.push(r);
    }
    return groups;
  });

  // The next seven days, for the home page. Tops up from later dates when the week is quiet.
  eleventyConfig.addCollection("eventsThisWeek", (api) => {
    // The home page box: the coming week's events, Boxborough first, then nearby towns.
    // Repeat sessions of the same thing (a two-day show, several performances) become one line.
    const today = todayET();
    const rows = eventRows(api);
    const within = (days) => rows.filter((r) => r.sort <= addDays(today, days - 1));
    const merge = (list) => {
      const out = [];
      for (const r of list) {
        const key = r.url + "|" + r.title;
        const hit = out.find((x) => x.key === key);
        // A run over several days (Dec. 4–11) shows its whole span, not just its first day.
        const last = r.end && r.end > r.date && !r.runsThrough ? r.end : r.date;
        if (hit) { hit.last = [hit.last, last].sort().at(-1); hit.times.add(r.time); continue; }
        out.push({ ...r, key, first: r.date, last, times: new Set([r.time]) });
      }
      return out.map((x) => ({
        ...x,
        time: x.times.size === 1 ? [...x.times][0] : "",
        venue: String(x.location || "").split(/,| \(/)[0].trim(),
      }));
    };
    const isBox = (r) => /boxborough/i.test(r.town || "");
    let box = merge(within(7).filter(isBox));
    if (box.length < 3) box = merge(within(14).filter(isBox)).slice(0, 4);
    const near = merge(within(7).filter((r) => !isBox(r)));
    return { boxborough: box.slice(0, 7), nearby: near.slice(0, 5) };
  });

  // Each upcoming event once (a series appears once, at its next session), for the email
  // and "Other upcoming events".
  eleventyConfig.addCollection("upcomingEvents", (api) => {
    const seen = new Set();
    return eventRows(api).filter((r) => (seen.has(r.url) ? false : seen.add(r.url)));
  });
  // The same, as on the coming Friday, when its email is made (for /newsletter/this-week/), and
  // with the events scheduled to be posted by then too (for /preview/email/).
  const onePerEvent = (rows) => {
    const seen = new Set();
    return rows.filter((r) => (seen.has(r.url) ? false : seen.add(r.url)));
  };
  eleventyConfig.addCollection("issueEvents", (api) => onePerEvent(eventRows(api, issueFriday(todayET()))));
  eleventyConfig.addCollection("previewIssueEvents", (api) =>
    onePerEvent(eventRows(api, issueFriday(todayET()), scheduledItems(api, true))));

  eleventyConfig.addCollection("pastEvents", (api) => {
    const today = todayET();
    return announcements(api)
      .filter((i) => isEvent(i) && endOf(i) && endOf(i) < today)
      .sort((a, b) => endOf(b).localeCompare(endOf(a)));
  });

  eleventyConfig.addCollection("notices", (api) => {
    const today = todayET();
    return announcements(api).filter((i) => isNotice(i) && (!ymd(i.data.expires) || ymd(i.data.expires) >= today));
  });
  eleventyConfig.addCollection("expiredNotices", (api) => {
    const today = todayET();
    return announcements(api).filter((i) => isNotice(i) && ymd(i.data.expires) && ymd(i.data.expires) < today);
  });

  // Every event, past and future, for the subscribable calendar feed.
  eleventyConfig.addCollection("allEvents", (api) => announcements(api).filter(isEvent));

  // ---- Home page story selection ------------------------------------------
  // The home page is built around the latest Friday issue:
  //   lead      the story ticked "Top story" in that issue (otherwise its first News story with a photo)
  //   news      the rest of that issue's News stories
  //   features  that issue's Features (or the three most recent, if the issue has none)
  //   earlier   stories from previous issues, as a compact list
  // Shared by the home page and its preview (/preview/home/).
  function buildHomeStories(all, last) {
    if (!all.length) return { lead: null, issue: "", news: [], features: [], featuresAreCurrent: false, earlier: [], fresh: [] };
    // The current issue is the latest Friday issue that has come out. Articles published
    // after it (dated between Fridays, e.g. breaking news) belong to next Friday's issue; until
    // then they're shown at the top of the current issue, marked "New", instead of replacing it.
    const issue = currentIssue(all, last);
    const inIssue = all.filter((i) => issueFriday(i.data.date) === issue);
    const fresh = all.filter((i) => issueFriday(i.data.date) > issue);
    // On the home page a flyer, chart or logo (image_fit: full) isn't shown, so only real photos count.
    const photo = (i) => i.data.image && i.data.image_fit !== "full";
    const lead =
      fresh.find((i) => i.data.top_story === true) ||
      inIssue.find((i) => i.data.top_story === true) ||
      inIssue.find((i) => i.data.section === "news" && photo(i)) ||
      inIssue.find(photo) || inIssue[0] || fresh[0];
    // Stories with photos first, then those without, so a row never mixes the two.
    const pick = (sec) => {
      const list = [...fresh, ...inIssue].filter((i) => i !== lead && i.data.section === sec);
      return [...list.filter(photo), ...list.filter((i) => !photo(i))];
    };
    const news = pick("news");
    let features = pick("features");
    const featuresAreCurrent = features.length > 0;
    if (!featuresAreCurrent) features = all.filter((i) => i !== lead && i.data.section === "features").slice(0, 3);
    const shown = new Set([lead, ...news, ...features]);
    // The two previous issues, each as its own group.
    const earlier = [];
    for (const i of all.filter((x) => !shown.has(x) && issueFriday(x.data.date) < issue)) {
      const key = issueFriday(i.data.date);
      let g = earlier.find((x) => x.issue === key);
      if (!g) { if (earlier.length === 2) break; earlier.push((g = { issue: key, items: [] })); }
      g.items.push(i);
    }
    return { lead, issue, news, features, featuresAreCurrent, earlier, fresh: fresh.map((i) => i.url) };
  }
  eleventyConfig.addCollection("homeStories", (api) => buildHomeStories(articles(api), lastFriday()));

  // The home page as it will look when the coming issue goes live at 6 a.m. Friday: the published
  // articles plus those scheduled (not drafts) from src/_data/previewItems.js, whose links go to
  // their preview pages.
  // Scheduled (not draft) articles and announcements from src/_data/previewItems.js, shaped like
  // collection items, with links to their preview pages. Only those due by the coming Friday: a
  // story already scheduled for a later issue (Christmas, say) mustn't lead or fill this Friday's
  // previews. (Later ones stay on the Scheduled list on /preview/.)
  const scheduledItems = (api, wantAnn) => {
    const previewItems = (api.getAll()[0] && api.getAll()[0].data.previewItems) || [];
    const upTo = issueFriday(todayET());
    return previewItems
      .filter((p) => !!p.isAnn === wantAnn && p.status === "scheduled" && p.date && p.date <= upTo)
      .map((p) => ({ url: p.url, preview: true, data: { ...p.data, date: p.date, teaser: p.teaser, opening: p.opening, shareImage: p.shareImage, top_story: p.data.top_story === true } }));
  };
  eleventyConfig.addCollection("previewHomeStories", (api) => {
    const all = [...articles(api), ...scheduledItems(api, false)].sort(byNewest);
    return buildHomeStories(all, issueFriday(todayET()));
  });

  // The first page of News and Features, and the Notices page, as they will look when the coming
  // issue goes live at 6 a.m. Friday (/preview/news/, /preview/features/, /preview/notices/).
  eleventyConfig.addCollection("previewSectionPages", (api) => {
    const sections = JSON.parse(fs.readFileSync("src/_data/sections.json", "utf8"));
    const all = [...articles(api), ...scheduledItems(api, false)].sort(byNewest);
    const asOf = issueFriday(todayET());
    return sections.map((s) => ({
      section: s,
      items: all.filter((i) => i.data.section === s.key).slice(0, 20),
      asOf,
      url: `/preview/${s.key}/`,
    }));
  });
  eleventyConfig.addCollection("previewNotices", (api) => {
    const asOf = issueFriday(todayET());
    const notice = (i) => isNotice(i) && (!ymd(i.data.expires) || ymd(i.data.expires) >= asOf);
    return [...announcements(api), ...scheduledItems(api, true)].filter(notice).sort(byNewest);
  });

  // Section listing pages (News, Features), 20 stories per page: /news/, /news/page-2/ …
  eleventyConfig.addCollection("sectionPages", (api) => {
    const sections = JSON.parse(fs.readFileSync("src/_data/sections.json", "utf8"));
    const pages = [];
    for (const s of sections) {
      const items = articles(api).filter((i) => i.data.section === s.key);
      const size = 20;
      const total = Math.max(1, Math.ceil(items.length / size));
      for (let n = 0; n < total; n++) {
        pages.push({
          section: s,
          items: items.slice(n * size, (n + 1) * size),
          number: n + 1,
          total,
          url: n === 0 ? s.path : `${s.path}page-${n + 1}/`,
          prev: n === 0 ? null : n === 1 ? s.path : `${s.path}page-${n}/`,
          next: n + 1 < total ? `${s.path}page-${n + 2}/` : null,
        });
      }
    }
    return pages;
  });

  // Archive grouped by Friday issue, newest first, one page per year at /archive/2025/ and
  // so on. /archive/ shows the latest year as well. Events are on /events/past/.
  eleventyConfig.addCollection("archiveYears", (api) => {
    const years = new Map();
    for (const item of articles(api)) {
      const key = issueFriday(item.data.date);
      const y = key.slice(0, 4);
      if (!years.has(y)) years.set(y, new Map());
      const groups = years.get(y);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(item);
    }
    const MONTHS = ["Jan.", "Feb.", "March", "April", "May", "June", "July", "Aug.", "Sept.", "Oct.", "Nov.", "Dec."];
    const list = [...years.entries()].map(([year, groups]) => {
      const issues = [...groups.entries()].map(([key, items]) => ({
        key, items,
        label: formatDate(key, "long") + (key > lastFriday() ? " (coming Friday; new so far)" : ""),
      }));
      // "Jump to month" links: each month points at its first (latest) issue on the page.
      const months = new Map();
      for (const i of issues) if (!months.has(i.key.slice(5, 7))) months.set(i.key.slice(5, 7), i.key);
      return {
        year,
        url: `/archive/${year}/`,
        issues,
        months: [...months.entries()].sort().map(([m, key]) => ({ label: MONTHS[+m - 1], key })),
      };
    });
    const all = list.map(({ year, url }) => ({ year, url }));
    const pages = list.map((y) => ({ ...y, all }));
    return list.length ? [{ ...pages[0], url: "/archive/", latest: true }, ...pages] : [];
  });

  // The most recent issue that has been published (the latest Friday with articles), for the
  // sample email on the Subscribe page. Its events start from the issue's own date, as sent.
  eleventyConfig.addCollection("latestIssue", (api) => {
    const all = articles(api);
    if (!all.length) return null;
    const date = currentIssue(all);
    const start = addDays(date, -6);
    const inWeek = (i) => ymd(i.data.date) >= start && ymd(i.data.date) <= date;
    return {
      date,
      news: all.filter((i) => i.data.section === "news" && inWeek(i)),
      features: all.filter((i) => i.data.section === "features" && inWeek(i)),
      announcements: announcements(api).filter(inWeek),
      // Every row (a series has one per session): the email leaves out the ones already over,
      // then shows each event once, at its next date.
      events: eventRows(api, date),
    };
  });

  // What goes into this week's newsletter.
  eleventyConfig.addCollection("thisWeek", (api) => {
    // The issue is dated the coming Friday (or today, on a Friday) and covers the seven days ending then.
    const end = issueFriday(todayET());
    const start = addDays(end, -6);
    const inWeek = (i) => ymd(i.data.date) >= start && ymd(i.data.date) <= end;
    return {
      start,
      end,
      news: articles(api).filter((i) => i.data.section === "news" && inWeek(i)),
      features: articles(api).filter((i) => i.data.section === "features" && inWeek(i)),
      announcements: announcements(api).filter(inWeek),
    };
  });

  // ---- Filters -------------------------------------------------------------
  eleventyConfig.addFilter("date", (v, style) => formatDate(v, style));
  eleventyConfig.addFilter("ymd", (v) => ymd(v));
  // Link to an issue on the archive page for its year.
  eleventyConfig.addFilter("issueUrl", (key, years) => {
    const y = (years || []).find((x) => x.year === String(key).slice(0, 4));
    return `${y ? y.url : "/archive/"}#issue-${key}`;
  });
  eleventyConfig.addFilter("isoDate", (v) => ymd(v) + "T12:00:00Z");
  eleventyConfig.addFilter("markdown", (s) => md.render(String(s || "")));
  eleventyConfig.addFilter("markdownInline", (s) => md.renderInline(String(s || "")));
  eleventyConfig.addFilter("smart", (s) => smartQuotes(s));
  eleventyConfig.addFilter("words", (s, n) => words(s, n));
  eleventyConfig.addFilter("sentences", (s, n) => sentences(s, n));
  // A story card's preview, about the same length for every story (see preview in lib/content.js).
  eleventyConfig.addFilter("preview", (s, min, max) => preview(s, min, max));
  eleventyConfig.addFilter("continued", (s) => continued(s));
  eleventyConfig.addFilter("plain", (s) => stripHtml(s));
  eleventyConfig.addFilter("limit", (arr, n) => (arr || []).slice(0, n));
  eleventyConfig.addFilter("offset", (arr, n) => (arr || []).slice(n));
  eleventyConfig.addFilter("excludeAll", (arr, ...lists) => {
    const skip = new Set(lists.flat().map((i) => i.url));
    return (arr || []).filter((i) => !skip.has(i.url));
  });
  eleventyConfig.addFilter("exclude", (arr, url) => (arr || []).filter((i) => i.url !== url));
  eleventyConfig.addFilter("sectionInfo", (key, sections) => sections.find((s) => s.key === key) || sections[0]);
  eleventyConfig.addFilter("absolute", (url) => (/^https?:/.test(url) ? url : siteUrl + String(url).replace(pathPrefix, "/")));
  eleventyConfig.addFilter("encode", (s) => encodeURIComponent(String(s)));
  eleventyConfig.addFilter("afterToday", (v) => !v || ymd(v) >= todayET());
  // A QR code as inline SVG, for the printed flyers (src/print/). {% qr "https://…" %}
  eleventyConfig.addNunjucksAsyncShortcode("qr", async (url, label) =>
    (await QRCode.toString(String(url), { type: "svg", margin: 0, errorCorrectionLevel: "M", color: { dark: "#000000", light: "#ffffff" } }))
      .replace("<svg ", `<svg role="img" aria-label="${String(label || "QR code for " + url).replace(/"/g, "&quot;")}" `));
  // { url, label } for the weekly agendas link; issue = the issue Friday (defaults to the current one).
  eleventyConfig.addFilter("agendasLink", (searchUrl, issue) => agendasLink(searchUrl, issue));
  eleventyConfig.addFilter("teaser", (data, body) => teaser(data.summary, body));
  eleventyConfig.addFilter("topStoryFirst", (arr) => {
    const list = [...(arr || [])];
    const idx = list.findIndex((i) => i.data.top_story === true && ymd(i.data.date) >= addDays(ymd(list[0]?.data.date), -6));
    if (idx > 0) list.unshift(list.splice(idx, 1)[0]);
    return list;
  });
  eleventyConfig.addFilter("longDate", () => formatDate(todayET(), "weekday"));
  eleventyConfig.addFilter("range", (a, b) => formatRange(a, b));
  eleventyConfig.addFilter("issueOf", (v) => issueFriday(v));
  // True for an issue that hasn't come out yet (its Friday is still ahead).
  // asOf: the issue to treat as current (preview pages pass the coming Friday).
  eleventyConfig.addFilter("isUpcomingIssue", (key, asOf) => key > (asOf || lastFriday()));
  eleventyConfig.addFilter("rangeLong", (a, b) => (ymd(a) ? formatRange(a, b) + ", " + ymd(b || a).slice(0, 4) : ""));
  eleventyConfig.addFilter("plusDays", (v, n) => addDays(ymd(v), n));
  eleventyConfig.addFilter("uniqueBy", (arr, key) => {
    const seen = new Set();
    return (arr || []).filter((x) => (seen.has(x[key]) ? false : seen.add(x[key])));
  });
  eleventyConfig.addFilter("meetingsWithin", (all, days, max) => {
    const horizon = addDays(todayET(), days - 1);
    const rows = (all || []).filter((e) => e.date <= horizon).slice(0, max);
    return { rows, later: (all || []).length - rows.length };
  });
  eleventyConfig.addFilter("excludeUrl", (rows, url) => (rows || []).filter((r) => r.url !== url));
  eleventyConfig.addFilter("isBoxborough", (town) => /boxborough/i.test(String(town || "")));
  // Calendar links for one event page.
  eleventyConfig.addFilter("gcal", (title, start, end, time, place, url, weekdays) =>
    googleCalendarUrl({ title, start, end, time, location: place, url, weekdays })
  );
  eleventyConfig.addFilter("daysLabel", (v) => daysLabel(v));
  // The sessions of a series that have a date. (One added without its date isn't shown yet; the
  // Preview page lists it under "Please check".)
  eleventyConfig.addFilter("datedSessions", (list) => (Array.isArray(list) ? list : []).filter((x) => x && ymd(x.date)));
  // "Saturday, Nov. 21, 2026" when all sessions share a day; otherwise "7 dates, Oct. 17–31, 2026".
  eleventyConfig.addFilter("sessionsWhen", (list) => {
    const days = [...new Set((Array.isArray(list) ? list : []).map((x) => ymd(x && x.date)).filter(Boolean))].sort();
    if (!days.length) return "";
    if (days.length === 1) return formatDate(days[0], "weekday");
    return `${days.length} dates, ${formatRange(days[0], days.at(-1))}, ${days.at(-1).slice(0, 4)}`;
  });
  // Sessions still to come (all of them, if the series is over).
  eleventyConfig.addFilter("upcomingSessions", (list) => {
    const today = todayET();
    const all = (Array.isArray(list) ? list : []).filter((x) => x && ymd(x.date));
    const next = all.filter((x) => ymd(x.date) >= today);
    return next.length ? next : all;
  });
  eleventyConfig.addFilter("icsFile", (items, name) =>
    icsCalendar(name, (items || []).flatMap((i) => {
      const d = i.data;
      const url = siteUrl + i.url.replace(pathPrefix, "/");
      const where = (loc, town) => [loc, town && !/online/i.test(town) ? town : ""].filter(Boolean).join(", ");
      if (Array.isArray(d.sessions) && d.sessions.length) {
        return d.sessions.map((s, n) => (s ? { uid: `${d.addressSlug || i.page.fileSlug}-${n + 1}@boxboroughnews.org`, title: s.title || d.title, start: s.date, time: s.time, location: where(s.location || d.location, s.town || d.town), url, description: d.title } : null)).filter(Boolean);
      }
      return [{ uid: `${d.addressSlug || i.page.fileSlug}@boxboroughnews.org`, title: d.title, start: d.start_date, end: d.end_date, time: d.time, weekdays: d.weekdays, location: where(d.location, d.town), url, description: d.organizer ? "Organized by " + d.organizer : "" }];
    }))
  );
  eleventyConfig.addFilter("mapsUrl", (place) => "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(place));

  return {
    dir: { input: "src", output: "_site", includes: "_includes", data: "_data" },
    markdownTemplateEngine: false,
    htmlTemplateEngine: "njk",
    templateFormats: ["md", "njk", "11ty.js"],
    pathPrefix,
  };
}
