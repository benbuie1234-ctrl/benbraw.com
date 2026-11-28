// Latest upload from the YouTube channel, read from YouTube's public RSS feed (no API key).
// Cached at Cloudflare's edge for 15 minutes.
export const YOUTUBE_CHANNEL_ID = "UCJXajj7x9t_wTBFj2hg1vIg";

export async function getLatestVideo() {
  try {
    const res = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${YOUTUBE_CHANNEL_ID}`, {
      cf: { cacheTtl: 900, cacheEverything: true },
    });
    if (!res.ok) return null;
    const xml = await res.text();
    const entry = xml.split("<entry>")[1];
    if (!entry) return null;
    const pick = (re) => entry.match(re)?.[1] || "";
    const id = pick(/<yt:videoId>([^<]+)<\/yt:videoId>/);
    const url = pick(/<link rel="alternate" href="([^"]+)"/);
    if (!id || !url) return null;
    const isShort = url.includes("/shorts/");
    return {
      id,
      url,
      isShort,
      title: decode(pick(/<title>([^<]*)<\/title>/)).replace(/[￼�]/g, "").trim(),
      published: pick(/<published>([^<]+)<\/published>/),
      // Shorts have a vertical thumbnail; regular videos a 16:9 one.
      thumb: isShort ? `https://i.ytimg.com/vi/${id}/oar2.jpg` : `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
    };
  } catch {
    return null;
  }
}

function decode(s) {
  return s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
}
