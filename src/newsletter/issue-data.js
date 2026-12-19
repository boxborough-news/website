// Collects this week's stories and turns them into the newsletter.
import { buildNewsletter } from "../../lib/newsletter.js";
import { todayET, ymd, addDays, formatDate, formatRange, continued, agendasLink, imageRatio } from "../../lib/content.js";

// noStoriesNote: shown where the stories go while the issue has none yet (the preview page only).
export function makeIssue(data, mode = "next", { noStoriesNote = "" } = {}) {
  const { collections, site, newsletter, townhall, siteUrl, townCalendar } = data;
  const abs = (u) => (u ? (/^https?:/.test(u) ? u : siteUrl + u) : "");
  // The town goes after the place unless the place already names it, as on the website's event
  // lists ("Sanctuary Cultural Arts Center, 82 Main St, Maynard, MA" + "Maynard" stays as it is).
  const withTown = (place, town) => (town && !String(place || "").includes(town) ? [place, town].filter(Boolean).join(", ") : place || "");
  const toItem = (i) => ({
    title: i.data.title,
    url: abs(i.url),
    teaser: i.data.summary && String(i.data.summary).trim() ? i.data.teaser : continued(i.data.teaser),
    image: abs(i.data.shareImage),
    imageAlt: i.data.image_alt,
    imageFit: i.data.image_fit,
    imageRatio: i.data.image ? imageRatio(i.data.image) : 0,
    event_date: i.data.start_date,
    event_time: i.data.time,
    location: withTown(i.data.location, i.data.town),
    type: i.data.type,
    organizer: i.data.organizer || "",
    start: ymd(i.data.start_date),
    end: ymd(i.data.end_date),
    topStory: i.data.top_story === true,
  });
  // Upcoming events come as rows (one per date; a series shows its next session).
  // A session of a series shows the series name on its detail line, unless the two say the same thing.
  const seriesNote = (r) => (r.series && r.series !== r.title && !r.series.includes(r.title) ? r.series : "");
  const toEvent = (r) => ({
    title: r.series && !seriesNote(r) ? r.series : r.title,
    series: seriesNote(r),
    date: r.date,
    town: r.town || "",
    url: abs(r.url),
    when: r.ongoing ? `Through ${formatDate(r.end, "eventday")}` : formatDate(r.date, "eventday"),
    event_time: [
      r.runsThrough ? `${r.days ? r.days + " through" : "Runs through"} ${formatDate(r.runsThrough, "short")}` : !r.ongoing && r.end !== r.date ? `Through ${formatDate(r.end, "short")}` : "",
      r.time,
    ].filter(Boolean).join(" · "),
    location: withTown(r.location, r.town),
  });
  // "next": the coming Friday's email (the draft editors preview and send).
  // "latest": the most recent email already published, shown as a sample on the Subscribe page.
  const latest = mode === "latest" ? collections.latestIssue : null;
  const week = latest ? { end: latest.date, news: latest.news, features: latest.features, announcements: latest.announcements } : collections.thisWeek;
  // The lead story, as on the home page: the one ticked "Top story", otherwise the first
  // News story with a photo. It opens the email with a large picture. As on the home page, a
  // flyer, chart or logo (image_fit: full) isn't shown with the story and doesn't count as a photo.
  const stories = [...week.news, ...week.features];
  const photo = (i) => i.data.image && i.data.image_fit !== "full";
  const storyItem = (i) => ({ ...toItem(i), image: photo(i) ? toItem(i).image : "" });
  const lead =
    stories.find((i) => i.data.top_story === true) ||
    week.news.find(photo) ||
    stories.find(photo) ||
    null;
  const news = week.news.filter((i) => i !== lead);
  const features = week.features.filter((i) => i !== lead);

  // The coming week's events (the seven days from the issue date), Boxborough first.
  const weekEnd = addDays(week.end, 6);
  // For an issue that has already come out (an email made after Friday, e.g. on the weekend),
  // events and meetings that are already over are left out (before picking each event's next
  // date, so a series whose first session has passed still shows its next one). The coming
  // Friday's email lists events as on that Friday.
  const onePerEvent = (rows) => {
    const seen = new Set();
    return rows.filter((r) => (seen.has(r.url) ? false : seen.add(r.url)));
  };
  const eventRows = latest
    ? onePerEvent(latest.events.filter((r) => (r.end || r.date) >= todayET()))
    : collections.issueEvents || collections.upcomingEvents;
  const thisWeekEvents = eventRows.filter((r) => r.sort <= weekEnd).map(toEvent);
  const isBox = (ev) => /boxborough/i.test(ev.town);
  const shownEvents = new Set(thisWeekEvents.map((ev) => ev.url));
  const newItems = week.announcements.map(toItem);
  // Events announced this week that happen later: listed briefly with their date.
  const laterEvents = newItems
    .filter((a) => a.type === "event" && !shownEvents.has(a.url) && a.start && a.start > weekEnd)
    .sort((a, b) => a.start.localeCompare(b.start));
  const notices = newItems.filter((a) => a.type !== "event");
  const showTownhall =
    newsletter.include_townhall && townhall.show && townhall.body && (!townhall.hide_after || ymd(townhall.hide_after) >= todayET());

  return buildNewsletter({
    noStoriesNote,
    issueDate: week.end,
    lead: lead ? storyItem(lead) : null,
    news: news.map(storyItem),
    features: features.map(storyItem),
    announcements: newItems,
    notices,
    events: newsletter.include_events
      ? {
          boxborough: thisWeekEvents.filter(isBox).slice(0, 6),
          nearby: thisWeekEvents.filter((ev) => !isBox(ev)).slice(0, 3),
          later: laterEvents.map((a) => ({ ...a, when: a.end && a.end > a.start ? formatRange(a.start, a.end) : formatDate(a.start, "eventday") })),
        }
      : { boxborough: [], nearby: [], later: [] },
    site: { ...site, url: siteUrl },
    settings: newsletter,
    townhall: showTownhall ? townhall : null,
    meetings: newsletter.include_townhall && townCalendar && townCalendar.ok
      ? latest
        ? (townCalendar.lastIssue === latest.date ? townCalendar.sinceIssue.filter((d) => d.date >= todayET()) : [])
        : townCalendar.days.filter((d) => d.date >= week.end && d.date <= addDays(week.end, 7))
      : [],
    calendarLink: townCalendar ? townCalendar.link : "",
    agendas: townhall.agendas_link !== false && townhall.agendas_url ? agendasLink(townhall.agendas_url, week.end) : null,
  });
}
