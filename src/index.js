// Worker for benbraw.com and shop.benbraw.com
// Short links live in src/links.js.
import { recordEvent, handleBeacon } from "./track.js";
import { handleStats, handleOwnerLink } from "./stats.js";
import { handleShop } from "./shop.js";
import { LINKS } from "./links.js";
import { handleHome } from "./home.js";
import { getLatestVideo } from "./youtube.js";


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
