// The coming Friday's email as it will look, at /preview/email/: like /newsletter/this-week/,
// but also including the articles, events and notices scheduled for that issue (not drafts).
// Their links point to their preview pages until they go live.
import { makeIssue } from "../newsletter/issue-data.js";
import { formatDate } from "../../lib/content.js";

export default class {
  data() {
    return { permalink: "/preview/email/index.html", eleventyExcludeFromCollections: true };
  }
  render(data) {
    const week = data.collections.thisWeek;
    const asItem = (p) => ({ url: p.url, data: { ...p.data, teaser: p.teaser, shareImage: p.shareImage } });
    const coming = data.previewItems.filter((p) => p.status === "scheduled" && p.date >= week.start && p.date <= week.end);
    const pick = (list, test) => [...list, ...coming.filter(test).map(asItem)];
    const preview = {
      ...data,
      collections: {
        ...data.collections,
        // Events as on Friday, including those scheduled to be posted by then.
        issueEvents: data.collections.previewIssueEvents,
        thisWeek: {
          ...week,
          news: pick(week.news, (p) => !p.isAnn && p.data.section === "news"),
          features: pick(week.features, (p) => !p.isAnn && p.data.section === "features"),
          announcements: pick(week.announcements, (p) => p.isAnn),
        },
      },
    };
    // Until the issue has a story (e.g. on the weekend before), the email has only the town meetings
    // and events, so the page says so plainly, in the banner and where the stories go.
    const issue = makeIssue(preview, "next", { noStoriesNote: "No stories for this issue yet. They will appear here once they are scheduled." });
    const banner =
      `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;background:#fff4d6;color:#262b36;padding:12px 16px;text-align:center;border-bottom:1px solid #e3c873;">` +
      (issue.stories
        ? `<strong>Preview</strong> of the email for ${formatDate(issue.issueDate, "weekday")}, including ${coming.length} scheduled item${coming.length === 1 ? "" : "s"}. ` +
          `The real draft is made in Kit shortly after 6 a.m. that Friday. `
        : `<strong>Preview</strong> of the email for ${formatDate(issue.issueDate, "weekday")}. <strong>No stories for this issue yet</strong>; they will appear as they are scheduled. ` +
          `The real draft is made in Kit only once one of its stories is live. `) +
      `<a href="${data.siteUrl}/preview/" style="color:#1e2a4d;font-weight:bold;">All previews</a></div>`;
    // Reloads by itself when a newer copy of the website is live, like the other preview pages.
    const base = new URL(data.siteUrl + "/").pathname;
    const refresh =
      `<script>(function(){var BUILD=${JSON.stringify(data.buildInfo.id)},BASE=${JSON.stringify(base)};` +
      `function check(){if(document.visibilityState!=="visible")return;fetch(BASE+"build.json?t="+Date.now(),{cache:"no-store"})` +
      `.then(function(r){return r.ok?r.json():null}).then(function(j){if(!j||!j.id||j.id===BUILD)return;` +
      `var k="preview-reloaded-"+location.pathname+"-"+j.id;try{if(sessionStorage.getItem(k))return;sessionStorage.setItem(k,"1")}catch(e){}` +
      `var u=new URL(location.href);u.searchParams.set("v",j.id);location.replace(u.toString())}).catch(function(){})}` +
      `setInterval(check,30000);document.addEventListener("visibilitychange",check)})();</script>`;
    return issue.fullHtml.replace(/<body([^>]*)>/i, (m) => m + banner).replace(/<\/body>/i, refresh + "</body>");
  }
}
