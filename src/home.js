// benbraw.com — link page: profile, social links, and a card promoting the current drop.
// Social links come from src/links.js (each goes through its benbraw.com/<name> short link,
// so taps show up on the stats page). The drop card pulls the featured product from Fourthwall.
import { siYoutube, siTiktok, siInstagram, siSnapchat } from "simple-icons";
import { LINKS } from "./links.js";
import { getProducts } from "./fourthwall.js";
import { BRAND, HERO, editorialFor } from "./editorial.js";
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
  let product = null;
  try {
    product = (await getProducts(env, "USD")).find((p) => p.type !== "BUNDLE" && p.variants?.length) || null;
  } catch (err) {
    console.error("home: couldn't load product", err);
  }

  const socials = Object.entries(LINKS).filter(([, l]) => l.social);
  const buttons = socials.map(([path, l]) => {
    const icon = ICONS[l.icon];
    return `<a class="link" href="${path}">
      ${icon ? `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${icon.path}"/></svg>` : "<span></span>"}
      <span class="lname">${esc(l.name)}</span>
      <span class="lhandle">${esc(l.handle || "")}</span></a>`;
  }).join("");

  const ed = product ? editorialFor(product) : null;
  const price = product ? Math.min(...product.variants.map((v) => v.unitPrice.value)) : null;
  const drop = `<section class="drop">
    <img class="droplogo" src="/img/logo-light-text.webp" alt="${esc(BRAND)}">
    <p class="dropeyebrow">${esc(ed?.collectionInfo?.name || HERO?.eyebrow || "New drop")}${ed?.piece ? ` · Piece ${esc(ed.piece)}` : ""}</p>
    ${product ? `<a class="piece" href="/shop">
      ${product.images?.[2] || product.images?.[0] ? `<img src="${(product.images[2] || product.images[0]).url}" alt="${esc(product.name)}">` : ""}
      <span class="pname">${esc(product.name)}</span>
      <span class="pprice">$${price.toFixed(2)}</span></a>` : ""}
    ${ed?.tagline ? `<p class="droptag">${esc(ed.tagline)}</p>` : ""}
    <a class="shopbtn" href="/shop">Shop the drop</a>
  </section>`;

  const body = `<main>
    <header class="profile">
      <img class="avatar" src="${PROFILE.photo}" alt="${esc(PROFILE.name)}" width="112" height="112">
      <h1>${esc(PROFILE.name)}</h1>
      <p class="handle">${esc(PROFILE.handle)}</p>
      ${PROFILE.bio ? `<p class="bio">${esc(PROFILE.bio)}</p>` : ""}
    </header>
    <nav class="links">${buttons}</nav>
    ${drop}
    <footer>© ${new Date().getFullYear()} ${esc(PROFILE.name)} · benbraw.com</footer>
  </main>`;

  return new Response(page(body), {
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=60" },
  });
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function page(body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(PROFILE.name)} (${esc(PROFILE.handle)})</title>
<meta name="description" content="${esc(`${PROFILE.name}. ${PROFILE.bio} YouTube, TikTok, Instagram, Snapchat and ${BRAND}.`)}">
<meta property="og:title" content="${esc(PROFILE.name)} (${esc(PROFILE.handle)})">
<meta property="og:image" content="https://benbraw.com${PROFILE.photo}">
<meta name="theme-color" content="#ffffff">
<link rel="icon" href="${PROFILE.photo}">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Caveat:wght@500&family=Halant:wght@400;600&family=Poppins:wght@400;500&display=swap" rel="stylesheet">
<style>
:root{--bg:#fff;--ink:#141414;--ink2:#6b6b6b;--line:#e5e5e5;--tile:#e4e4e4;--rose:#d94c86;--head:Poppins,system-ui,sans-serif}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:400 16px/1.5 Halant,Georgia,serif;-webkit-font-smoothing:antialiased}
main{max-width:460px;margin:0 auto;padding:56px 20px 40px}
a{color:inherit;text-decoration:none}
img{display:block;max-width:100%}
.profile{text-align:center}
.avatar{width:112px;height:112px;border-radius:50%;object-fit:cover;margin:0 auto 16px;background:var(--tile)}
h1{font:500 26px/1.2 var(--head);margin:0}
.handle{color:var(--ink2);margin:2px 0 0}
.bio{margin:12px 0 0;font-size:17px}
.links{display:grid;gap:10px;margin-top:32px}
.link{display:grid;grid-template-columns:22px 1fr auto;align-items:center;gap:14px;height:56px;padding:0 20px;border:1px solid var(--line);border-radius:999px;transition:border-color .15s,transform .1s}
.link:hover{border-color:var(--ink)}.link:active{transform:scale(.985)}
.link svg{width:20px;height:20px;fill:currentColor}
.lname{font:500 15px var(--head)}
.lhandle{color:var(--ink2);font-size:15px}
.drop{margin-top:40px;background:radial-gradient(ellipse at 50% 30%,#262626 0%,#0d0d0d 75%);color:#fff;border-radius:20px;padding:28px 22px 24px;text-align:center}
.droplogo{width:78%;margin:0 auto}
.dropeyebrow{font:500 11px/1 var(--head);letter-spacing:.24em;text-transform:uppercase;color:var(--rose);margin:16px 0 18px;filter:brightness(1.25)}
.piece{display:grid;gap:2px;justify-items:center}
.piece img{width:100%;aspect-ratio:4/5;object-fit:cover;border-radius:12px;background:var(--tile);margin-bottom:12px}
.pname{font:500 17px var(--head)}
.pprice{color:#bdbdbd}
.droptag{font:500 24px/1.2 Caveat,cursive;color:#f08ab4;margin:14px 0 0}
.shopbtn{display:flex;align-items:center;justify-content:center;margin-top:18px;height:52px;padding-top:2px;border-radius:999px;background:#fff;color:#141414;font:600 17px Halant,serif;transition:background .15s}
.shopbtn:hover{background:#f3e3ea}
footer{text-align:center;color:var(--ink2);font-size:13px;margin-top:36px}
</style></head><body>${body}${VIEW_BEACON("home", "/")}</body></html>`;
}
