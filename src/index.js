// Worker for benbraw.com and shop.benbraw.com
// Short links live in src/links.js.
import { recordEvent, handleBeacon } from "./track.js";
import { handleStats, handleOwnerLink } from "./stats.js";
import { handleShop } from "./shop.js";
import { LINKS } from "./links.js";
import { handleHome } from "./home.js";
import { getLatestVideo } from "./youtube.js";


function youtubeLanding(channel) {
  return new Response(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#f6f4ef">
  <title>Benbraw on YouTube</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100svh;
      display: grid;
      place-items: center;
      padding: 2rem 1.5rem;
      background: #f6f4ef;
      color: #23221f;
      font: 1rem/1.5 system-ui, sans-serif;
    }
    main { width: min(100%, 28rem); }
    h1 {
      margin: 0;
      font: 400 clamp(3.75rem, 12vw, 6.5rem)/.95 Georgia, serif;
      letter-spacing: -.075em;
    }
    .handle { margin: 1rem 0 2.25rem; color: #625e55; }
    a {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: .75rem;
      padding: .95rem 1.15rem;
      border-radius: .45rem;
      background: #252420;
      color: #fff;
      text-decoration: none;
      font-weight: 600;
    }
    a:hover { background: #403c35; }
    a:focus-visible { outline: 2px solid #a92c25; outline-offset: 4px; }
    .help { margin: .9rem 0 0; color: #625e55; font-size: .875rem; }
  </style>
</head>
<body>
  <main>
    <h1>Benbraw</h1>
    <p class="handle">@Benb_raw</p>
    <a href="${channel}">Open in YouTube <span aria-hidden="true">↗</span></a>
    <p class="help">App didn’t open? Try “Open in browser” from Instagram’s menu, then tap again.</p>
  </main>
</body>
</html>`, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // shop.benbraw.com → storefront.
    // Preview locally with: npx wrangler dev --local-upstream shop.benbraw.com
    if (url.hostname.startsWith("shop.")) {
      if (url.pathname === "/_v") return handleBeacon(request, env);
      return handleShop(request, env, ctx);
    }

    // Case-insensitive, ignore trailing slash: /YouTube, /youtube/ both work
    const path = url.pathname.toLowerCase().replace(/\/+$/, "") || "/";

    if (path === "/stats") {
      return handleStats(request, env);
    }
    if (path.startsWith("/me/")) {
      return handleOwnerLink(request, env, path.slice(4));
    }

    let target = LINKS[path]?.url;
    if (LINKS[path]?.latestVideo) target = (await getLatestVideo())?.url || target;
    if (target) {
      // Log in the background so the redirect isn't slowed down
      ctx.waitUntil(recordEvent(env, request, "click", path));
      if (path === "/youtube") return youtubeLanding(target);
      return Response.redirect(target, 302);
    }

    if (path === "/_v") return handleBeacon(request, env);

    // The link page lives at /linktree (and /links). benbraw.com itself forwards there
    // until it gets its own page.
    if (path === "/linktree" || path === "/links") {
      return handleHome(env); // the view is counted by the page's beacon script
    }
    if (path === "/") {
      return Response.redirect(new URL("/linktree" + url.search, url), 302);
    }

    // Unknown path → back to the link page.
    return Response.redirect(new URL("/", url), 302);
  },
};
