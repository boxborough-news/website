import { teaser, readBody, ymd, cleanTitle } from "../../lib/content.js";
import { shareImage } from "../../lib/share-image.js";
import { addressSlug } from "../../lib/addresses.js";

// Announcements come in two kinds:
//   type: event   — something people can attend (start_date, optional end_date and sessions)
//   type: notice  — news releases and messages with no date to attend (optional expires date)
export default {
  layout: "layouts/article.njk",
  section: "announcements",
  eleventyComputed: {
    title: (data) => cleanTitle(data.title),
    // A last day that isn't after the first day is ignored, so a date filled in by mistake can't
    // end an event before it starts.
    end_date: (data) => (ymd(data.end_date) > ymd(data.start_date) ? data.end_date : ""),
    // Its own address even when the title repeats an earlier one ("-2" added; lib/addresses.js).
    addressSlug: (data) => addressSlug(data.page.inputPath),
    permalink: (data) => `/announcements/${addressSlug(data.page.inputPath)}/`,
    teaser: (data) => teaser(data.summary, readBody(data.page.inputPath), 36),
    shareImage: async (data) => shareImage(data.image),
    kind: (data) => (data.type === "notice" ? "notice" : data.type === "event" || ymd(data.start_date) ? "event" : "notice"),
    endDate: (data) => ymd(data.end_date) || ymd(data.start_date),
  },
};
