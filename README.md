# Boxborough News website

A free-to-run website and weekly newsletter for Boxborough News.

- **Editors** write in a simple web form (Pages CMS). No technical knowledge needed. → `EDITOR-GUIDE.md`
- **The website** rebuilds itself about two minutes after every save: home page, sections, article pages, archive, search, RSS.
- **The weekly email** is assembled every Friday morning from that week's articles and saved as a draft in Kit, ready for an editor to review and send.
- **Setting it up** takes about an hour, once. → `SETUP-GUIDE.md`

| Folder / file | What's in it |
|---|---|
| `src/articles/` | News and feature articles from the last two months (one file each) |
| `src/past-articles/YEAR/MONTH/` | Older articles, including those imported from the old website (June 2023 on); moved here monthly by `scripts/archive-old-articles.js`. Imported photos are in `src/media/archive/` |
| `src/announcements/` | Events and community notices (shown at /events/ and /notices/) |
| `src/past-announcements/YEAR/` | Events and notices that finished more than two months ago, filed by the year they ended; moved here monthly by `scripts/archive-old-articles.js` (addresses don't change) |
| `src/pages/` | About, Contact, Outside the Box |
| `src/_data/` | Site settings, the banner at the top of every page (`banner.json`), town meetings note and calendar feed, newsletter settings, sections, old-site redirects (`redirects.json`) and old article links (`oldLinks.json`) |
| `src/media/` | Photos and documents uploaded by editors; photos brought in by the tracker-sheet import are in `src/media/YEAR/MONTH/` |
| `src/_includes/`, `src/*.njk` | Page templates |
| `src/assets/` | Styles, fonts, icons |
| `src/assets/brand/` | Logo, wordmark, email header and default sharing image |
| `lib/` | Shared code, including the newsletter email design |
| `src/_data/townCalendar.js` | Reads upcoming meetings from the town's calendar feed |
| `scripts/shrink-photos.js` | Shrinks large uploaded photos (run by the "Shrink uploaded photos" workflow) |
| `scripts/prune-unused-images.js` | Leaves resized photos that no page uses any more out of the published site |
| `tools/sample-town-calendar.ics` | Sample feed for testing without internet (`TOWN_ICS_FILE=tools/sample-town-calendar.ics npm start`) |
| `scripts/create-newsletter-draft.js` | Sends the weekly draft to Kit |
| `scripts/import-from-sheet.js` | Brings approved stories in from the editors' tracker sheet |
| `scripts/archive-old-articles.js` | Monthly tidy-up: moves older articles, and finished events and notices, to the archive folders |
| `.pages.yml` | Defines the editor's forms in Pages CMS |
| `.github/workflows/` | Automatic publishing and the Friday newsletter job |

Built with [Eleventy](https://www.11ty.dev), [Pages CMS](https://pagescms.org), [Pagefind](https://pagefind.app) and [Kit](https://kit.com). Fonts: Newsreader and Public Sans (SIL Open Font License). Colors are taken from the Boxborough News logo, and each has one job: navy for the brand and headlines, schoolhouse red for small accents, pale lavender for the town-meetings panel and event details, sky blue for the Subscribe button (see the top of `src/assets/css/site.css`).
