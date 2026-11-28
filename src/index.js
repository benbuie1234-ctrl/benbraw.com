// Worker for benbraw.com
// Add a line to REDIRECTS to create a new benbraw.com/<path> short link.
const REDIRECTS = {
  "/youtube": "https://www.youtube.com/@Benb_raw",
};

export default {
  async fetch(request) {
    const url = new URL(request.url);
    // Case-insensitive, ignore trailing slash: /YouTube, /youtube/ both work
    const path = url.pathname.toLowerCase().replace(/\/+$/, "") || "/";

    const target = REDIRECTS[path];
    if (target) {
      return Response.redirect(target, 302);
    }

    return new Response("benbraw.com — coming soon", {
      status: path === "/" ? 200 : 404,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  },
};
