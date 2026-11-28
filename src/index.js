// Worker for benbraw.com
// Add a line to REDIRECTS to create a new benbraw.com/<path> short link.
// Tip: add ?from=tiktok (etc.) to a link to label where a click came from,
// e.g. benbraw.com/youtube?from=tiktok
import { recordEvent } from "./track.js";
import { handleStats } from "./stats.js";

export const REDIRECTS = {
  "/youtube": "https://www.youtube.com/@Benb_raw",
};

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    // Case-insensitive, ignore trailing slash: /YouTube, /youtube/ both work
    const path = url.pathname.toLowerCase().replace(/\/+$/, "") || "/";

    if (path === "/stats") {
      return handleStats(request, env);
    }

    const target = REDIRECTS[path];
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
