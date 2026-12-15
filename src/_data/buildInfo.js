// Facts about this copy of the website, made fresh at each build:
//   id    a short code that changes with every build. Preview pages compare their own id with the
//         one in /build.json and reload themselves when a newer copy of the website is live
//         (browsers otherwise keep showing a saved copy of a page for up to 10 minutes).
//   text  when it was made, in Boxborough time ("Fri., Dec. 11, 6:07 a.m."), shown on /preview/
//   repo  the GitHub repository, for the "updating now" status on /preview/
import { formatDate, todayET } from "../../lib/content.js";

function nowText(now) {
  const t = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit", hour12: true }).format(now);
  return `${formatDate(todayET(), "eventday")}, ${t.replace(/\s?AM$/i, " a.m.").replace(/\s?PM$/i, " p.m.").replace(/:00 /, " ")}`;
}

export default function () {
  const now = new Date();
  return {
    id: now.getTime().toString(36),
    iso: now.toISOString(),
    text: nowText(now),
    repo: process.env.GITHUB_REPOSITORY || "boxborough-news/website",
  };
}
