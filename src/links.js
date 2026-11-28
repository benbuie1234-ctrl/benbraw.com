// Short links on benbraw.com. Add one line to create benbraw.com/<path>.
//   name   – how the link shows up on the link page and the stats page
//   handle – shown next to social links on the link page
//   icon   – simple-icons name for the link page (socials only)
// Social links appear on the benbraw.com link page in this order.
// Tip: add ?from=tiktok (etc.) to a link to label where a click came from,
// e.g. benbraw.com/youtube?from=bio
export const LINKS = {
  "/youtube": { name: "YouTube", handle: "@Benb_raw", icon: "youtube", social: true, url: "https://www.youtube.com/@Benb_raw" },
  "/tiktok": { name: "TikTok", handle: "@benb_raw", icon: "tiktok", social: true, url: "https://www.tiktok.com/@benb_raw" },
  "/instagram": { name: "Instagram", handle: "@benbraw", icon: "instagram", social: true, url: "https://www.instagram.com/benbraw/" },
  "/snapchat": { name: "Snapchat", handle: "@benbraw", icon: "snapchat", social: true, url: "https://www.snapchat.com/add/benbraw" },
  "/shop": { name: "Shop", url: "https://shop.benbraw.com" },
  // Always goes to the newest upload on the YouTube channel (falls back to the channel).
  "/latest": { name: "Latest video", latestVideo: true, url: "https://www.youtube.com/@Benb_raw" },
};
