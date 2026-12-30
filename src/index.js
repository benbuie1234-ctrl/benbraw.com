// Worker for benbraw.com and shop.benbraw.com
// Short links live in src/links.js.
import { recordEvent, handleBeacon } from "./track.js";
import { handleStats, handleOwnerLink } from "./stats.js";
import { handleShop } from "./shop.js";
import { LINKS } from "./links.js";
import { handleHome } from "./home.js";
import { getLatestVideo } from "./youtube.js";


function openYouTubeOnMobile(channel, userAgent) {
  const url = new URL(channel);
  let appURL;
  if (/iPhone|iPad|iPod/i.test(userAgent)) {
    appURL = "vnd.youtube://" + url.host + url.pathname + url.search;
  } else if (/Android/i.test(userAgent)) {
    appURL = "intent://" + url.host + url.pathname + url.search +
      "#Intent;scheme=https;package=com.google.android.youtube;S.browser_fallback_url=" +
      encodeURIComponent(url.href) + ";end";
  } else {
    return Response.redirect(channel, 302);
  }

  const scriptString = value => JSON.stringify(value).replaceAll("<", "\\u003c");
  const fallbackLink = url.href.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
  return new Response(`<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Opening YouTube</title>
<body style="font: 1rem system-ui; padding: 1rem">
<a href="${fallbackLink}">Continue to YouTube</a>
<script>
  const stop = () => clearTimeout(fallback);
  const fallback = setTimeout(() => {
    if (!document.hidden) location.replace(${scriptString(url.href)});
  }, 1600);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stop();
  });
  window.addEventListener("pagehide", stop, { once: true });
  location.href = ${scriptString(appURL)};
</script>
</body>
</html>`, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Vary": "User-Agent"
    }
  });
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
      if (path === "/youtube") return openYouTubeOnMobile(target, request.headers.get("User-Agent") || "");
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
