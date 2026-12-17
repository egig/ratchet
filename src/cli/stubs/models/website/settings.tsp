import "@egig/ratchet";
using Ratchet;

// Site-wide settings, console-editable (Settings → Website) and read by the routes/ files through
// `getWebContext(context).settings.get('website')`. The folder this file lives in names the
// Domain ("website"). Unlike a model there is no table: the values live in one shared row.
//
// - `title` is the site name, suffixed onto each page's `<title>`.
// - `description` is the `<meta name="description">` fallback for a page that sets none.
// - `siteUrl` is the real public origin (e.g. "https://acme.com", no trailing slash) — used to
//   build absolute canonical / og:url URLs.
// - `noindex` adds a `robots` noindex meta tag to every page — for a staging / pre-launch site.
// - `favicon`/`ogImage` are `@file(#{ public: true })`: served unauthenticated from a fixed
//   `/_site-assets/*` URL, since a browser tab and a social crawler fetch them with no session.
@domainSettings
model WebsiteSettings {
  /** The site name — appended to every page title, e.g. "Page — Site". */
  @maxLength(255) @displayText("Site title") title?: string;

  /** Fallback <meta name="description"> for a page that doesn’t set its own. */
  @displayText("Site description") description?: Text;

  /** The site’s real public origin, e.g. "https://acme.com" (no trailing slash). Used for canonical and Open Graph URLs. */
  @maxLength(255) @displayText("Site URL") siteUrl?: string;

  /** Sitewide noindex — for a staging or pre-launch site. Adds a robots meta tag to every page. */
  @displayText("Discourage search engines") noindex: boolean = false;

  @file(#{ public: true, preview: "image", accept: "image/png,image/x-icon,image/svg+xml", maxSize: 2097152 })
  @displayText("Favicon")
  favicon?: File;

  /** Default og:image/twitter:image for a page that doesn’t set its own — ideally 1200×630. */
  @file(#{ public: true, preview: "image", accept: "image/png,image/jpeg", maxSize: 2097152 })
  @displayText("Social share image")
  ogImage?: File;
}
