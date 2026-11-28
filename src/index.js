// Worker for benbraw.com and shop.benbraw.com
// Short links live in src/links.js.
import { recordEvent } from "./track.js";
import { handleStats } from "./stats.js";
import { handleShop } from "./shop.js";
import { LINKS } from "./links.js";


export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // shop.benbraw.com → storefront.
    // Preview locally with: npx wrangler dev --local-upstream shop.benbraw.com
    if (url.hostname.startsWith("shop.")) {
      return handleShop(request, env, ctx);
    }

    // Case-insensitive, ignore trailing slash: /YouTube, /youtube/ both work
    const path = url.pathname.toLowerCase().replace(/\/+$/, "") || "/";

    if (path === "/stats") {
      return handleStats(request, env);
    }

    const target = LINKS[path]?.url;
    if (target) {
      // Log in the background so the redirect isn't slowed down
      ctx.waitUntil(recordEvent(env, request, "click", path));
      return Response.redirect(target, 302);
    }

    if (path === "/") {
      ctx.waitUntil(recordEvent(env, request, "view", "/"));
    }

    return new Response("benbraw.com — coming soon", {
      status: path === "/" ? 200 : 404,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  },
};
