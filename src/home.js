// benbraw.com — link page.
// Order: profile → social links → latest YouTube upload → the current clothing drop.
// Every button goes through a benbraw.com/<name> short link (src/links.js), so taps show
// up on the stats page. The video comes from YouTube's feed and the drop from Fourthwall,
// so both update on their own.
import { siYoutube, siTiktok, siInstagram, siSnapchat } from "simple-icons";
import { LINKS } from "./links.js";
import { getProducts } from "./fourthwall.js";
import { getLatestVideo } from "./youtube.js";
import { BRAND, editorialFor } from "./editorial.js";
import { VIEW_BEACON } from "./track.js";

// Edit these to change the top of the page.
const PROFILE = {
  name: "Ben B",
  handle: "@benbraw",
  bio: "Videos, and clothes I designed myself.",
  photo: "/img/profile.webp",
};

const ICONS = { youtube: siYoutube, tiktok: siTiktok, instagram: siInstagram, snapchat: siSnapchat };

export async function handleHome(env) {
  const [product, video] = await Promise.all([
    getProducts(env, "USD").then((all) => all.find((p) => p.type !== "BUNDLE" && p.variants?.length) || null).catch(() => null),
    getLatestVideo(),
  ]);

  const socials = Object.entries(LINKS).filter(([, l]) => l.social).map(([path, l]) => {
    const icon = ICONS[l.icon];
    return `<a class="link" href="${path}">
      <span class="ic">${icon ? `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${icon.path}"/></svg>` : ""}</span>
      <span class="lt"><span class="ln">${esc(l.name)}</span><span class="lh">${esc(l.handle || "")}</span></span>
      ${ARROW}</a>`;
  }).join("");

  const videoCard = video ? `<section class="block">
    <h2 class="label">Latest video</h2>
    <a class="video${video.isShort ? " short" : ""}" href="/latest">
      <span class="thumb"><img src="${video.thumb}" alt="" loading="lazy"><span class="play" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5z"/></svg></span></span>
      <span class="vt"><span class="vtitle">${esc(video.title || "Watch the newest upload")}</span>
        <span class="vmeta">${video.isShort ? "Short" : "Video"} · ${esc(ago(video.published))}</span></span>
    </a></section>` : "";

  const ed = product ? editorialFor(product) : null;
  const price = product ? Math.min(...product.variants.map((v) => v.unitPrice.value)) : null;
  const photo = product ? (product.images?.[2] || product.images?.[0]) : null;
  const dropCard = product ? `<section class="block">
    <h2 class="label">The clothing line</h2>
    <a class="drop" href="/shop">
      <span class="dtop">
        <img class="dlogo" src="/img/logo-light-text.webp" alt="${esc(BRAND)}">
        <span class="deyebrow">${esc(ed?.collectionInfo?.name || "New drop")}${ed?.piece ? ` · Piece ${esc(ed.piece)}` : ""}</span>
      </span>
      ${photo ? `<span class="dphoto"><img src="${photo.url}" alt="${esc(product.name)}" loading="lazy"></span>` : ""}
      <span class="dinfo">
        <span><span class="dname">${esc(product.name)}</span>${ed?.tagline ? `<span class="dtag">${esc(ed.tagline)}</span>` : ""}</span>
        <span class="dprice">$${price.toFixed(2)}</span>
      </span>
      <span class="dbtn">Shop the drop ${ARROW}</span>
    </a></section>` : "";

  const body = `
  <button class="share" type="button" id="share" aria-label="Share this page">${SHARE}</button>
  <main>
    <header class="profile rise">
      <img class="avatar" src="${PROFILE.photo}" alt="${esc(PROFILE.name)}" width="104" height="104" fetchpriority="high">
      <h1>${esc(PROFILE.name)}</h1>
      <p class="handle">${esc(PROFILE.handle)}</p>
      ${PROFILE.bio ? `<p class="bio">${esc(PROFILE.bio)}</p>` : ""}
    </header>
    <nav class="links rise" aria-label="Social links">${socials}</nav>
    <div class="rise">${videoCard}</div>
    <div class="rise">${dropCard}</div>
    <footer class="rise">© ${new Date().getFullYear()} ${esc(PROFILE.name)}</footer>
  </main>
  <div class="toast" id="toast" role="status" aria-live="polite"></div>`;

  return new Response(page(body), {
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=60" },
  });
}

const ARROW = `<svg class="arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 17L17 7M9 7h8v8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const SHARE = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V4m0 0L8 8m4-4l4 4M6 12v6a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

function ago(iso) {
  const t = Date.parse(iso);
  if (!t) return "";
  const days = Math.floor((Date.now() - t) / 864e5);
  if (days < 1) return "today";
  if (days === 1) return "yesterday";
  if (days < 7) return `${days} days ago`;
  if (days < 30) return `${Math.floor(days / 7)} week${days < 14 ? "" : "s"} ago`;
  return new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function page(body) {
  const title = `${PROFILE.name} (${PROFILE.handle})`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)}</title>
<meta name="description" content="${esc(`${PROFILE.name}. ${PROFILE.bio} YouTube, TikTok, Instagram, Snapchat and ${BRAND}.`)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(PROFILE.bio)}">
<meta property="og:image" content="https://benbraw.com${PROFILE.photo}">
<meta name="twitter:card" content="summary">
<meta name="theme-color" content="#fbf6f8">
<link rel="icon" href="${PROFILE.photo}">
<link rel="apple-touch-icon" href="${PROFILE.photo}">
<link rel="preload" as="image" href="${PROFILE.photo}">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Caveat:wght@500&family=Halant:wght@400;600&family=Poppins:wght@400;500;600&display=swap" rel="stylesheet">
<style>
:root{--bg:#ffffff;--ink:#141414;--ink2:#6b6b6b;--line:#ececec;--soft:#f5f4f3;--rose:#d94c86;--head:Poppins,system-ui,sans-serif}
*{box-sizing:border-box}
html{background:#fbf6f8}
body{margin:0;min-height:100vh;color:var(--ink);font:400 16px/1.5 Halant,Georgia,serif;-webkit-font-smoothing:antialiased;
  background:radial-gradient(120% 420px at 50% -60px,rgba(217,76,134,.16),rgba(217,76,134,0) 70%) no-repeat,var(--bg)}
a{color:inherit;text-decoration:none}
img{display:block;max-width:100%}
main{max-width:480px;margin:0 auto;padding:calc(56px + env(safe-area-inset-top)) 20px 40px}
/* profile */
.profile{text-align:center}
.avatar{width:104px;height:104px;border-radius:50%;object-fit:cover;margin:0 auto 18px;background:var(--soft);
  box-shadow:0 0 0 4px #fff,0 10px 30px rgba(20,20,20,.14)}
h1{font:600 26px/1.2 var(--head);margin:0;letter-spacing:-.01em}
.handle{color:var(--ink2);margin:2px 0 0;font-size:16px}
.bio{margin:12px auto 0;font-size:18px;max-width:30ch}
/* social buttons */
.links{display:grid;gap:10px;margin-top:30px}
.link{display:grid;grid-template-columns:40px 1fr 18px;align-items:center;gap:14px;min-height:64px;padding:10px 18px 10px 12px;
  background:#fff;border:1px solid var(--line);border-radius:16px;box-shadow:0 1px 2px rgba(20,20,20,.04);
  transition:transform .15s ease,box-shadow .15s ease,border-color .15s ease}
.link:hover{transform:translateY(-1px);border-color:#dcdcdc;box-shadow:0 6px 18px rgba(20,20,20,.08)}
.link:active{transform:scale(.985)}
.ic{width:40px;height:40px;border-radius:12px;background:var(--soft);display:grid;place-items:center}
.ic svg{width:20px;height:20px;fill:var(--ink)}
.lt{display:grid;line-height:1.25}
.ln{font:500 15px var(--head)}
.lh{color:var(--ink2);font-size:15px}
.arrow{width:18px;height:18px;color:#b5b5b5;transition:color .15s,transform .15s}
.link:hover .arrow{color:var(--rose);transform:translate(1px,-1px)}
/* sections */
.block{margin-top:34px}
.label{font:500 11px/1 var(--head);letter-spacing:.2em;text-transform:uppercase;color:var(--ink2);margin:0 0 12px 4px}
/* latest video */
.video{display:grid;grid-template-columns:auto 1fr;gap:14px;align-items:center;padding:10px;background:#fff;border:1px solid var(--line);
  border-radius:18px;box-shadow:0 1px 2px rgba(20,20,20,.04);transition:transform .15s,box-shadow .15s}
.video:hover{transform:translateY(-1px);box-shadow:0 6px 18px rgba(20,20,20,.08)}
.thumb{position:relative;width:132px;aspect-ratio:16/9;border-radius:12px;overflow:hidden;background:#111}
.video.short .thumb{width:84px;aspect-ratio:9/16}
.thumb img{width:100%;height:100%;object-fit:cover}
.play{position:absolute;inset:0;display:grid;place-items:center;background:linear-gradient(transparent 40%,rgba(0,0,0,.35))}
.play svg{width:30px;height:30px;fill:#fff;filter:drop-shadow(0 2px 6px rgba(0,0,0,.4))}
.vt{display:grid;gap:4px;min-width:0;padding-right:6px}
.vtitle{font:500 15px/1.35 var(--head);display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.vmeta{color:var(--ink2);font-size:15px}
/* drop */
.drop{display:block;border-radius:22px;overflow:hidden;color:#fff;background:radial-gradient(120% 80% at 50% 0%,#2a2a2a 0%,#0d0d0d 70%);
  box-shadow:0 14px 40px rgba(20,20,20,.18);transition:transform .2s ease,box-shadow .2s ease}
.drop:hover{transform:translateY(-2px);box-shadow:0 20px 50px rgba(20,20,20,.24)}
.dtop{display:grid;justify-items:center;padding:24px 22px 18px}
.dlogo{width:72%}
.deyebrow{font:500 11px/1 var(--head);letter-spacing:.24em;text-transform:uppercase;color:#f08ab4;margin-top:14px}
.dphoto{display:block;margin:0 16px;border-radius:14px;overflow:hidden;background:#e4e4e4}
.dphoto img{width:100%;aspect-ratio:4/5;object-fit:cover;object-position:50% 20%}
.dinfo{display:flex;justify-content:space-between;align-items:flex-end;gap:12px;padding:16px 20px 0}
.dname{display:block;font:500 17px/1.3 var(--head)}
.dtag{display:block;font:500 21px/1.2 Caveat,cursive;color:#f08ab4;margin-top:4px}
.dprice{font-size:17px;color:#d6d6d6;white-space:nowrap}
.dbtn{display:flex;align-items:center;justify-content:center;gap:8px;margin:16px;height:52px;border-radius:999px;background:#fff;color:#141414;
  font:600 17px Halant,serif;padding-top:2px;transition:background .15s}
.dbtn .arrow{color:#141414}
.drop:hover .dbtn{background:#f6e4ec}
footer{text-align:center;color:var(--ink2);font-size:13px;margin-top:40px}
/* share */
.share{position:absolute;top:calc(14px + env(safe-area-inset-top));right:14px;z-index:3;width:40px;height:40px;border-radius:50%;border:1px solid var(--line);
  background:rgba(255,255,255,.85);backdrop-filter:blur(8px);display:grid;place-items:center;cursor:pointer;color:var(--ink);transition:border-color .15s}
.share:hover{border-color:#cfcfcf}
.share svg{width:18px;height:18px}
.toast{position:fixed;left:50%;bottom:calc(24px + env(safe-area-inset-bottom));transform:translate(-50%,20px);opacity:0;pointer-events:none;
  background:#141414;color:#fff;font:500 14px var(--head);padding:10px 16px;border-radius:999px;transition:opacity .2s,transform .2s}
.toast.on{opacity:1;transform:translate(-50%,0)}
:focus-visible{outline:2px solid var(--rose);outline-offset:3px}
/* entrance */
.rise{animation:rise .5s cubic-bezier(.2,.7,.2,1) both}
.rise:nth-child(2){animation-delay:.06s}.rise:nth-child(3){animation-delay:.12s}.rise:nth-child(4){animation-delay:.18s}.rise:nth-child(5){animation-delay:.24s}
@keyframes rise{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){.rise{animation:none}.link,.video,.drop{transition:none}}
</style></head><body>${body}
<script>
(() => {
  const btn = document.getElementById("share"), toast = document.getElementById("toast");
  const say = (t) => { toast.textContent = t; toast.classList.add("on"); setTimeout(() => toast.classList.remove("on"), 1800); };
  btn.addEventListener("click", async () => {
    const data = { title: document.title, url: "https://benbraw.com" };
    try {
      if (navigator.share) await navigator.share(data);
      else { await navigator.clipboard.writeText(data.url); say("Link copied"); }
    } catch (e) { if (e && e.name !== "AbortError") { try { await navigator.clipboard.writeText(data.url); say("Link copied"); } catch {} } }
  });
})();
</script>
${VIEW_BEACON("home", "/")}</body></html>`;
}
