// Worker for benbraw.com and shop.benbraw.com
// Short links live in src/links.js.
import { recordEvent, handleBeacon } from "./track.js";
import { handleStats, handleOwnerLink } from "./stats.js";
import { handleShop } from "./shop.js";
import { LINKS } from "./links.js";
import { handleHome } from "./home.js";
import { getLatestVideo } from "./youtube.js";


function youtubeLanding(channel) {
  const browserURL = new URL(channel);
  browserURL.hostname = "m.youtube.com";
  return new Response(`<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Benbraw on YouTube</title>
<style>
  html { color-scheme: dark; }
  body { margin: 0; min-height: 100svh; display: grid; place-items: center;
    background: #141414; color: #fafafa; font: 1rem/1.5 system-ui, sans-serif; }
  main { padding: 2rem 1.25rem; width: min(24rem, calc(100% - 2.5rem)); text-align: center; }
  h1 { font-size: 2rem; line-height: 1.15; margin: 0 0 1.5rem; }
  a { display: block; padding: .8rem 1rem; margin: .65rem 0; border-radius: .65rem;
    color: inherit; font-weight: 650; text-decoration: none; border: 1px solid #606060; }
  .primary { background: #c91726; border-color: #c91726; }
  p { font-size: .9rem; color: #ccc; }
</style>
<main>
  <h1>Benbraw on YouTube</h1>
  <a class="primary" href="${channel}">Open in YouTube</a>
  <a href="${browserURL.href}">Watch in browser</a>
  <p>If the app doesn’t open, tap Instagram’s menu and choose Open in browser, then try again.</p>
</main>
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
