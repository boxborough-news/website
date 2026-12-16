import { pageSlug } from "../../lib/addresses.js";

export default {
  layout: "layouts/page.njk",
  eleventyComputed: {
    // A page saved as "outside-the-box.md" appears at /outside-the-box/. One whose name the website
    // already uses (a page called "Events" or "About Us") gets "-2" added instead of stopping the
    // whole website from building; /preview/ lists it (lib/addresses.js).
    permalink: (data) => `/${pageSlug(data.page.inputPath)}/`,
  },
};
