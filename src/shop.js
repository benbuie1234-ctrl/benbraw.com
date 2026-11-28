// shop.benbraw.com — custom storefront on top of Fourthwall.
// Products, prices and photos come from Fourthwall; checkout creates a Fourthwall cart and
// sends the customer to Fourthwall's hosted checkout (payment, printing, shipping, tax).
//
// - The first product in the "all" collection is featured at the top of the home page.
// - Currency: picked from the visitor's country, changeable in the header (saved in a cookie).
// - Cart: turns on automatically once the shop has 2+ products. With one product the page
//   shows a single "Buy now" button. The cart is kept in the visitor's browser and turned
//   into a Fourthwall cart when they check out.
import { getShop, getProductsWithCheckoutPrices as getProducts, createCart } from "./fourthwall.js";
import { recordEvent, VIEW_BEACON } from "./track.js";
import { editorialFor, HERO, BRAND } from "./editorial.js";

const CURRENCIES = ["USD", "EUR", "GBP", "CAD", "AUD", "NZD", "CHF", "SEK", "NOK", "DKK", "PLN", "JPY", "INR", "SGD", "MYR", "MXN", "BRL"];
const COUNTRY_CURRENCY = {
  US: "USD", CA: "CAD", GB: "GBP", AU: "AUD", NZ: "NZD", CH: "CHF", SE: "SEK", NO: "NOK", DK: "DKK", PL: "PLN",
  JP: "JPY", IN: "INR", SG: "SGD", MY: "MYR", MX: "MXN", BR: "BRL",
  ...Object.fromEntries("AT BE CY EE FI FR DE GR IE IT LV LT LU MT NL PT SK SI ES HR".split(" ").map((c) => [c, "EUR"])),
};

export async function handleShop(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";

  // ?currency=EUR → remember it and reload the page without the parameter.
  const asked = (url.searchParams.get("currency") || "").toUpperCase();
  if (CURRENCIES.includes(asked)) {
    url.searchParams.delete("currency");
    const secure = url.protocol === "https:" ? "; Secure" : "";
    return new Response(null, {
      status: 303,
      headers: { location: url.pathname + url.search, "set-cookie": `currency=${asked}; Path=/; Max-Age=31536000; SameSite=Lax${secure}` },
    });
  }
  const currency = pickCurrency(request);

  try {
    if (path === "/checkout" && request.method === "POST") return await checkout(request, env, ctx, currency);

    const [shop, all] = await Promise.all([getShop(env), getProducts(env, currency)]);
    const products = all.filter((p) => p.type !== "BUNDLE" && p.variants?.length);
    const shopUrl = `https://${shop.publicDomain}`;
    const cartOn = products.length > 1 || !!env.SHOP_FORCE_CART;
    const ctxView = { currency, cartOn, products, shopUrl, path, hero: path === "/" && !!(HERO?.title || HERO?.image) };

    let product = products[0];
    const m = path.match(/^\/products\/([^/]+)$/);
    if (m) {
      product = products.find((p) => p.slug === m[1]);
      if (!product) return html(page("Not found", notFound(), ctxView), 404);
    } else if (path !== "/") {
      return Response.redirect(new URL("/", url), 302);
    }

    if (!product) return html(page(BRAND, comingSoon(), ctxView));

    return html(page(`${product.name} | ${BRAND}`, productView(product, ctxView, url.searchParams.get("error")) + VIEW_BEACON("shop", `shop/${product.slug}`), ctxView, product));
  } catch (err) {
    console.error("shop error", err);
    return html(page(BRAND, `<section class="empty"><h1>Be right back</h1>
      <p>The shop is having a moment. Try again in a minute.</p></section>`, { currency, cartOn: false, products: [] }), 503);
  }
}

function pickCurrency(request) {
  const cookie = /(?:^|;\s*)currency=([A-Z]{3})/.exec(request.headers.get("cookie") || "")?.[1];
  if (CURRENCIES.includes(cookie)) return cookie;
  return COUNTRY_CURRENCY[request.cf?.country] || "USD";
}

// Accepts either a single item (variant + qty, from "Buy now") or the whole cart (JSON).
async function checkout(request, env, ctx, currency) {
  const form = await request.formData();
  const from = String(form.get("from") || "/");
  const back = (msg) => Response.redirect(new URL(`${from.startsWith("/") ? from : "/"}?error=${encodeURIComponent(msg)}`, request.url), 303);

  let items = [];
  if (form.get("cart")) {
    try { items = JSON.parse(String(form.get("cart"))); } catch { items = []; }
  } else if (form.get("variant")) {
    items = [{ variantId: String(form.get("variant")), quantity: Number(form.get("qty")) }];
  }

  const [shop, products] = await Promise.all([getShop(env), getProducts(env, currency)]);
  const variants = new Map(products.flatMap((p) => p.variants.map((v) => [v.id, { p, v }])));
  const merged = new Map();
  for (const it of Array.isArray(items) ? items : []) {
    const id = String(it?.variantId || "");
    const q = Math.min(10, Math.max(0, parseInt(it?.quantity, 10) || 0));
    if (!variants.has(id) || !q) continue;
    if (variants.get(id).p.state?.type === "SOLD_OUT") return back(`${variants.get(id).p.name} is sold out.`);
    merged.set(id, Math.min(10, (merged.get(id) || 0) + q));
  }
  if (!merged.size) return back(form.get("cart") ? "Your cart is empty." : "Pick a size first.");

  try {
    const cart = await createCart(env, [...merged].map(([variantId, quantity]) => ({ variantId, quantity })), currency);
    const label = [...merged].map(([id, q]) => {
      const { p, v } = variants.get(id);
      return `${p.name}${v.attributes?.size?.name ? ` (${v.attributes.size.name})` : ""}${q > 1 ? ` ×${q}` : ""}`;
    }).join(", ");
    ctx.waitUntil(recordEvent(env, request, "checkout", `shop/${label}`.slice(0, 200)));
    const to = new URL(`https://${shop.publicDomain}/checkout/`);
    to.searchParams.set("cartCurrency", currency);
    to.searchParams.set("cartId", cart.id);
    return Response.redirect(to.toString(), 303);
  } catch (err) {
    console.error("cart error", err);
    return back("Couldn't start checkout. Try again.");
  }
}

// ---------- views ----------
// Layout: luxury-house product page. Photos stacked edge to edge on the left half,
// a narrow centered buying column on the right that stays in view while you scroll.

function productView(p, { currency, cartOn, products, path, shopUrl, hero }, error) {
  const variants = p.variants;
  const soldOut = p.state?.type === "SOLD_OUT";
  const start = defaultIndex(variants);
  const color = variants[0]?.attributes?.color?.name;
  const images = p.images?.length ? p.images : variants[0]?.images || [];
  const others = products.filter((o) => o.slug !== p.slug);
  const ed = editorialFor(p);
  const colors = new Set(variants.map((v) => (v.attributes?.color?.name || "").toLowerCase()));
  const info = Object.fromEntries((p.additionalInformation || []).map((a) => [a.type, a]));
  const sizeGuide = p.sizeGuide?.fileUrl || /href="([^"]+)"/.exec(info.SIZE_AND_FIT?.bodyHtml || "")?.[1];
  const material = /<li>([^<]*poly[^<]*|[^<]*cotton[^<]*)<\/li>/i.exec(info.MORE_DETAILS?.bodyHtml || "")?.[1];

  const sizes = variants.map((v, i) => {
    const label = v.attributes?.size?.name || v.name;
    const out = v.stock?.type === "LIMITED" && v.stock.inStock <= 0;
    return `<label class="size${out ? " out" : ""}">
      <input type="radio" name="variant" value="${v.id}" data-price="${v.unitPrice.value}" ${out ? "disabled" : ""}>
      <span>${esc(label)}</span></label>`;
  }).join("");

  const story = ed?.story
    ? ed.story.map((t) => `<p>${esc(t)}</p>`).join("")
    : p.description ? clean(p.description) : "";

  const rows = [];
  if (ed?.placard) {
    rows.push(["The piece", `<dl class="placard">${ed.placard.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>`]);
  }
  if (info.MORE_DETAILS) rows.push(["Product details", clean(dropOtherColors(info.MORE_DETAILS.bodyHtml, colors))]);
  rows.push(["Delivery & Returns", `<p>Made to order just for you and shipped within 5–11 days. Secure checkout; shipping is calculated at checkout.</p>
    ${info.GUARANTEE_AND_RETURNS ? clean(info.GUARANTEE_AND_RETURNS.bodyHtml) : ""}
    ${shopUrl ? `<p><a href="${shopUrl}/pages/returns-faq">Returns &amp; FAQ</a></p>` : ""}`]);

  const primary = soldOut ? "Sold out" : cartOn ? "Add to cart" : "Buy now";

  return `
  ${hero ? heroView() : ""}
  <section class="pdp" id="piece">
    <div class="media" id="media">
      ${images.map((im, i) => `<figure><img src="${im.url}" alt="${esc(p.name)}, view ${i + 1}" width="${im.width}" height="${im.height}" ${i ? 'loading="lazy"' : 'fetchpriority="high"'}></figure>`).join("")}
    </div>
    ${images.length > 1 ? `<div class="dots" id="dots">${images.map((_, i) => `<span class="${i ? "" : "on"}"></span>`).join("")}</div>` : ""}

    <div class="panel"><div class="panel-in">
      <div class="paneltop">${ed?.piece ? `<p class="ref">Piece ${esc(ed.piece)}</p>` : "<span></span>"}${currencyPicker(currency, path)}</div>
      ${ed?.collectionInfo ? `<p class="coll">${esc(ed.collectionInfo.name)}</p>` : ""}
      <h1>${esc(p.name)}</h1>
      <p class="price" id="price">${money(Math.min(...variants.map((v) => v.unitPrice.value)), currency)}</p>

      ${error ? `<p class="error" role="alert">${esc(error)}</p>` : ""}
      <form method="post" action="/checkout" id="buy">
        <input type="hidden" name="from" value="${esc(path)}">
        <input type="hidden" name="qty" value="1">
        ${color ? `<div class="colors"><div class="rowhead"><span>Color</span><span>${esc(color)}</span></div>
          ${images[0] ? `<div class="swatches"><span class="swatch on" title="${esc(color)}"><img src="${images[0].url}" alt="${esc(color)}"></span></div>` : ""}</div>` : ""}
        <details class="sizepick" id="sizepick">
          <summary><span>Select your size</span><span class="chosen" id="chosen"></span></summary>
          <div class="sizes">${sizes}</div>
        </details>
        ${sizeGuide ? `<a class="ulink" href="${esc(sizeGuide)}" target="_blank" rel="noopener">Not sure about your size?</a>` : ""}
        <button class="pill" ${cartOn && !soldOut ? 'type="button" id="add"' : 'type="submit"'} ${soldOut ? "disabled" : ""}>${primary}</button>
        ${cartOn && !soldOut ? `<button class="pill ghost" type="submit">Buy it now</button>` : ""}
        ${shopUrl ? `<a class="ulink center" href="${shopUrl}/contact" target="_blank" rel="noopener">Contact us</a>` : ""}
      </form>

      ${story ? `<div class="desc">
        ${ed?.tagline ? `<p class="tag">${esc(ed.tagline)}</p>` : ""}
        <div class="desctext" id="desctext">${story}</div>
        <button type="button" class="ulink" id="more" hidden>Read more</button>
      </div>` : ""}

      <div class="rows">${rows.map(([t, body]) => `<details><summary>${esc(t)}</summary><div class="rowbody">${body}</div></details>`).join("")}</div>
    </div></div>
  </section>

  ${ed?.collectionInfo?.manifesto ? `<section class="manifesto">
    <p class="big">${esc(ed.collectionInfo.manifesto.line1)}<br><span>${esc(ed.collectionInfo.manifesto.line2)}</span></p>
    <p class="sign">${esc(ed.collectionInfo.manifesto.sign)}</p>
  </section>` : ""}

  ${others.length ? `<section class="more"><h2>${ed?.collectionInfo ? `More from ${esc(ed.collectionInfo.name)}` : "You may also like"}</h2>
    <div class="cards">${others.map((o) => card(o, currency)).join("")}</div></section>` : ""}`;
}

// Full-screen opening image (settings in src/editorial.js → HERO).
function currencyPicker(currency, path) {
  return `<form class="cur" method="get" action="${esc(path)}">
      <label class="sr" for="currency">Currency</label>
      <select id="currency" name="currency" onchange="this.form.submit()">
        ${CURRENCIES.map((c) => `<option value="${c}" ${c === currency ? "selected" : ""}>${c}</option>`).join("")}
      </select><noscript><button type="submit">Go</button></noscript></form>`;
}

function heroView() {
  const h = HERO;
  const kind = !h.image ? "text" : h.kind === "art" ? "art" : "photo";
  return `<section class="hero ${kind}" id="hero">
    ${h.image ? `<img class="hero-img" src="${esc(h.image)}" alt="" fetchpriority="high" ${kind === "photo" ? `style="object-position:${esc(h.focus || "center")}"` : ""}>` : ""}
    <div class="hero-text">
      ${h.eyebrow ? `<p class="hero-eyebrow">${esc(h.eyebrow)}</p>` : ""}
      ${h.title ? `<h2 class="hero-title">${esc(h.title)}</h2>` : ""}
      ${h.link ? `<a class="hero-link" href="#piece">${esc(h.link)}</a>` : ""}
    </div>
    <a class="hero-arrow" href="#piece" aria-label="Scroll down to the piece"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg></a>
  </section>`;
}

function card(p, currency) {
  const im = p.images?.[0];
  const price = Math.min(...p.variants.map((v) => v.unitPrice.value));
  return `<a class="card" href="/products/${esc(p.slug)}">
    ${im ? `<img src="${im.url}" alt="" loading="lazy">` : ""}
    <span class="cn">${esc(p.name)}</span><span class="cp">${money(price, currency)}</span></a>`;
}

// Fourthwall's stock product notes mention colorways this shop doesn't sell
// (e.g. "(Safety Green and Pink Candy are see-through)"); drop those asides.
function dropOtherColors(htmlText, colors) {
  return String(htmlText || "").replace(/\s*\(([^()]*?)\s+(?:is|are)\s+see-through\)/gi, (all, names) =>
    names.split(/,|\band\b/).some((n) => colors.has(n.trim().toLowerCase())) ? all : "");
}

function defaultIndex(variants) {
  const m = variants.findIndex((v) => /^(m|medium)$/i.test(v.attributes?.size?.name || ""));
  return m >= 0 ? m : 0;
}

const comingSoon = () => `<section class="empty"><h1>New collection soon</h1>
  <p>Nothing's available right now. Check back soon.</p></section>`;

const notFound = () => `<section class="empty"><h1>Not available</h1><p>That piece isn't available.</p>
  <a class="primary inline" href="/">Back to the shop</a></section>`;

// Everything the cart drawer needs to show items, keyed by variant id.
function cartCatalog(products) {
  const out = {};
  for (const p of products) {
    for (const v of p.variants) {
      out[v.id] = { n: p.name, o: v.attributes?.description || v.name, p: v.unitPrice.value, i: (v.images?.[0] || p.images?.[0])?.url || "", s: p.slug };
    }
  }
  return out;
}

// ---------- helpers ----------

function money(v, currency) {
  try { return new Intl.NumberFormat("en", { style: "currency", currency }).format(v); }
  catch { return `${v} ${currency}`; }
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

// Product copy comes from your own Fourthwall dashboard; strip anything script-like anyway.
function clean(htmlText) {
  return String(htmlText || "")
    .replace(/<\s*(script|style|iframe|object|embed)[\s\S]*?<\s*\/\s*\1\s*>/gi, "")
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(href|src)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, '$1="#"')
    .replace(/<a\s/gi, '<a target="_blank" rel="noopener" ');
}

function html(body, status = 200) {
  // Pages depend on the visitor's currency cookie, so don't let shared caches store them.
  return new Response(body, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, max-age=0" } });
}

function page(title, body, { currency, cartOn, products, shopUrl, path = "/", hero = false }, product) {
  const ogImage = product?.images?.[0]?.url;
  const legal = shopUrl
    ? `<a href="${shopUrl}/contact">Contact</a><a href="${shopUrl}/pages/returns-faq">Returns &amp; FAQ</a>
       <a href="${shopUrl}/pages/terms-of-service">Terms</a><a href="${shopUrl}/pages/privacy-policy">Privacy</a>`
    : "";
  const cartButton = cartOn
    ? `<button class="icon" type="button" id="opencart" aria-label="Open cart">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true"><path d="M5 8h14l-1 12H6z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/></svg>
        <span class="count" id="count" hidden>0</span></button>`
    : "";

  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(product ? `${product.name}. ${editorialFor(product)?.tagline || `Made to order by ${BRAND}.`}` : `${BRAND}. Clothing by Ben B.`)}">
<meta property="og:title" content="${esc(title)}">
${ogImage ? `<meta property="og:image" content="${ogImage}">` : ""}
<meta name="theme-color" id="themecolor" content="${hero ? "#0d0d0d" : "#ffffff"}">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Caveat:wght@500&family=Halant:wght@400;500;600&family=Poppins:wght@400;500&display=swap" rel="stylesheet">
<style>
:root{--bg:#ffffff;--ink:#141414;--ink2:#6b6b6b;--line:#e5e5e5;--tile:#e4e4e4;--btn:#141414;--btnink:#ffffff;--btnhover:#333333;--rose:#d94c86;--head:Poppins,system-ui,sans-serif}
*{box-sizing:border-box}
html{scroll-behavior:smooth}
body{margin:0;background:var(--bg);color:var(--ink);font:400 16px/1.6 Halant,Georgia,serif;-webkit-font-smoothing:antialiased}
a{color:inherit}
img{display:block;max-width:100%;height:auto}
button{font:inherit;color:inherit}
h1,h2{font-family:var(--head);font-weight:500;margin:0}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
/* header */
.top{position:sticky;top:0;z-index:5;background:rgba(255,255,255,.96);backdrop-filter:blur(8px);border-bottom:1px solid var(--line);color:var(--ink);transition:background .3s,color .3s,border-color .3s;
  display:grid;grid-template-columns:1fr auto 1fr;align-items:center;height:68px;padding:0 clamp(16px,3vw,40px)}
.wordmark{grid-column:2;display:block;line-height:0}
.wordmark img{height:46px;width:auto}
.logo-on-dark{display:none}
body.has-hero:not(.solid) .logo-on-light{display:none}
body.has-hero:not(.solid) .logo-on-dark{display:block}
.wordmark{transition:opacity .3s}
.tools{grid-column:3;justify-self:end;display:flex;align-items:center;gap:18px}
.cur select option{color:#000}
.cur{position:relative}
.cur::after{content:"";position:absolute;right:3px;top:50%;width:5px;height:5px;border-right:1px solid currentColor;border-bottom:1px solid currentColor;transform:translateY(-70%) rotate(45deg);pointer-events:none}
.cur select{appearance:none;background:transparent;border:0;font:400 15px Halant,serif;color:inherit;padding:6px 16px 6px 2px;cursor:pointer}
.icon{position:relative;background:none;border:0;padding:4px;cursor:pointer;display:flex}
.count{position:absolute;top:-3px;right:-6px;min-width:16px;height:16px;border-radius:8px;background:var(--rose);color:#fff;font:500 10px/16px var(--head);text-align:center;padding:0 4px}
/* product */
.pdp{display:grid;grid-template-columns:1fr 1fr;align-items:start;scroll-margin-top:68px}
/* hero: header floats over it in white until you scroll past */
/* iPhone Safari tints the status bar from the page color behind it: dark over the hero, white after */
body.has-hero:not(.solid){background:#0d0d0d}
main section:not(.hero),.foot{background:var(--bg)}
body.has-hero .top{position:fixed;left:0;right:0}
body.has-hero:not(.solid) .top{background:transparent;backdrop-filter:none;border-color:transparent;color:#fff}
body.has-hero:not(.solid) .count{background:#fff;color:#141414}
.hero{position:relative;height:100vh;height:100svh;min-height:520px;overflow:hidden;background:#0d0d0d;color:#fff}
.hero.photo .hero-img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.hero.photo::after{content:"";position:absolute;inset:0;background:linear-gradient(to bottom,rgba(0,0,0,.35),rgba(0,0,0,0) 22%,rgba(0,0,0,0) 55%,rgba(0,0,0,.55))}
.hero.art{background:radial-gradient(ellipse at 50% 42%,#262626 0%,#0d0d0d 70%)}
.hero.art .hero-img{position:absolute;left:50%;top:44%;transform:translate(-50%,-50%);width:min(76vw,1100px);height:auto;filter:drop-shadow(0 20px 60px rgba(0,0,0,.5))}
.hero-text{position:absolute;left:0;right:0;bottom:clamp(40px,8vh,84px);z-index:1;text-align:center;padding:0 20px}
.hero-eyebrow{font:500 11px/1 var(--head);letter-spacing:.28em;text-transform:uppercase;margin:0 0 14px;color:var(--rose)}
.hero.photo .hero-eyebrow{color:#fff}
.hero-title{font:500 clamp(24px,3.2vw,40px)/1.2 var(--head);margin:0 0 18px;color:#fff}
.hero-link{font:400 17px Halant,serif;color:#fff;text-decoration:underline;text-underline-offset:5px;text-decoration-thickness:1px}
.hero-link:hover{color:var(--rose)}
.hero.text{background:radial-gradient(ellipse at 50% 45%,#262626 0%,#0d0d0d 72%)}
.hero.text .hero-text{top:50%;bottom:auto;transform:translateY(-50%)}
.hero.text .hero-eyebrow{margin-bottom:18px}
.hero.text .hero-title{font-size:clamp(30px,4.4vw,56px);margin-bottom:22px}
.hero-arrow{position:absolute;left:50%;bottom:28px;margin-left:-13px;color:#fff;opacity:.85;animation:bob 1.8s ease-in-out infinite;z-index:1}
.hero-arrow:hover{opacity:1;color:var(--rose)}
@keyframes bob{0%,100%{transform:translateY(0)}50%{transform:translateY(8px)}}
@media (prefers-reduced-motion:reduce){.hero-arrow{animation:none}}
.media{display:grid;gap:2px;background:var(--bg)}
.media figure{margin:0;background:var(--tile)}
.media img{width:100%;aspect-ratio:3/4;object-fit:cover}
.dots{display:none}
.panel{position:sticky;top:68px;min-height:calc(100vh - 68px);display:flex;align-items:center;justify-content:center;padding:36px clamp(24px,4vw,56px)}
.panel-in{width:100%;max-width:400px}
.paneltop{display:flex;justify-content:space-between;align-items:center;margin:0 0 14px}
.paneltop .cur{color:var(--ink2);margin-right:-2px}
.paneltop .cur select{font-size:14px}
.ref{font:500 11px/1.4 var(--head);letter-spacing:.18em;color:var(--rose);margin:0;text-transform:uppercase}
.coll{font-size:15px;color:var(--ink2);margin:0 0 2px}
.pdp h1{font-size:26px;line-height:1.25}
.price{font-size:17px;margin:6px 0 0}
.sub{font-size:15px;color:var(--ink2);margin:6px 0 0}
.tag{font:500 25px/1.2 Caveat,cursive;margin:0 0 8px;color:var(--rose)}
.sizehead{display:flex;justify-content:space-between;align-items:baseline;margin:28px 0 12px;font-size:14px}
.sizehead span{border-bottom:1px solid var(--ink);padding-bottom:2px;font:500 14px var(--head)}
.sizehead a{color:var(--ink2);text-underline-offset:3px}
.colors{margin-top:28px}
.rowhead{display:flex;justify-content:space-between;align-items:baseline;margin-bottom:12px;font:500 14px var(--head)}
.rowhead span+span{font:400 16px Halant,serif;color:var(--ink2)}
.swatches{display:flex;gap:8px}
.swatch{width:64px;height:64px;border-radius:4px;overflow:hidden;border:1px solid var(--line);background:var(--tile)}
.swatch.on{border-color:var(--ink);box-shadow:inset 0 0 0 1px var(--ink)}
.swatch img{width:100%;height:100%;object-fit:cover}
.sizepick{margin-top:24px;border-top:1px solid var(--line);border-bottom:1px solid var(--line)}
.sizepick summary{padding:17px 0}
.sizepick summary::after{transform:rotate(45deg);margin-top:-4px}
.sizepick[open] summary::after{transform:rotate(-135deg);margin-top:4px}
.sizepick .chosen{margin-left:auto;margin-right:16px;font:400 16px Halant,serif;color:var(--ink2)}
.sizepick.nudge{animation:nudge .35s}
@keyframes nudge{25%{transform:translateX(-5px)}75%{transform:translateX(5px)}}
.sizepick .sizes{padding:0 0 18px}
.ulink{display:inline-block;margin-top:16px;font:400 16px Halant,serif;color:var(--ink);text-decoration:underline;text-underline-offset:4px;text-decoration-thickness:1px;background:none;border:0;padding:0;cursor:pointer}
.ulink.center{display:table;margin:18px auto 0}
.ulink:hover,.rowbody a:hover,.foot .links a:hover{color:var(--rose)}
.pill{display:block;width:100%;height:52px;margin-top:26px;border:0;border-radius:999px;background:var(--btn);color:var(--btnink);font:600 17px Halant,serif;cursor:pointer;transition:background .15s}
.pill:hover{background:var(--btnhover)}.pill:disabled{opacity:.4;cursor:not-allowed}
.pill.ghost{margin-top:10px;background:none;color:var(--ink);border:1px solid var(--ink)}
.pill.ghost:hover{background:var(--ink);color:var(--bg)}
.sizes{display:grid;grid-template-columns:repeat(5,1fr);gap:6px}
.size input{position:absolute;opacity:0;pointer-events:none}
.size span{display:flex;align-items:center;justify-content:center;height:44px;border:1px solid var(--line);border-radius:4px;cursor:pointer;font-size:15px;font-weight:500;transition:border-color .15s,background .15s}
.size span:hover{border-color:var(--ink)}
.size input:checked+span{background:var(--ink);color:var(--bg);border-color:var(--ink)}
.size input:focus-visible+span{outline:2px solid var(--rose);outline-offset:2px}
.size.out span{opacity:.35;text-decoration:line-through;cursor:not-allowed}
.primary{display:flex;justify-content:space-between;align-items:center;width:100%;height:50px;margin-top:22px;padding:0 20px;background:var(--btn);color:var(--btnink);border:0;border-radius:6px;font:600 17px Halant,serif;cursor:pointer;text-decoration:none;transition:background .15s}
.primary:hover{background:var(--btnhover)}.primary:disabled{opacity:.35;cursor:not-allowed}
.primary.inline{display:inline-flex;width:auto;justify-content:center}
.secondary{width:100%;height:50px;margin-top:8px;background:none;border:1px solid var(--ink);border-radius:6px;cursor:pointer;font:600 17px Halant,serif}
.secondary:hover{background:var(--ink);color:var(--bg)}
.assure{text-align:center;font-size:14px;color:var(--ink2);margin:12px 0 0}
.error{border:1px solid var(--rose);background:rgba(217,76,134,.08);color:var(--ink);border-radius:4px;padding:10px 12px;margin:24px 0 0;font-size:14px}
.desc{margin-top:40px}
.deschead{display:flex;justify-content:space-between;align-items:baseline;font:500 14px var(--head);margin-bottom:8px}
.deschead button{background:none;border:0;padding:0;color:var(--ink2);text-decoration:underline;text-underline-offset:3px;cursor:pointer;font:15px Halant,serif}
.desctext{color:var(--ink2);font-size:16px;line-height:1.6}
.desctext p:first-child{color:var(--ink)}
.desc .ulink{margin-top:10px}
.desctext p{margin:0 0 10px}
.desctext.clamp{max-height:5.1em;overflow:hidden;-webkit-mask-image:linear-gradient(#000 55%,transparent)}
.rows{margin-top:16px;border-top:1px solid var(--line)}
details{border-bottom:1px solid var(--line)}
summary{cursor:pointer;list-style:none;display:flex;justify-content:space-between;align-items:center;padding:14px 0;font:500 14px var(--head)}
summary::-webkit-details-marker{display:none}
summary::after{content:"";width:7px;height:7px;border-right:1px solid var(--ink);border-bottom:1px solid var(--ink);transform:rotate(-45deg);transition:transform .2s;margin-right:4px}
details[open] summary::after{transform:rotate(45deg)}
.rowbody{font-size:16px;color:var(--ink2);padding:0 0 18px;line-height:1.6}
.rowbody ul{margin:0;padding-left:18px}.rowbody p{margin:0 0 8px}
.rowbody a{color:var(--ink);text-underline-offset:3px}
.placard{margin:0;display:grid;gap:6px}
.placard div{display:grid;grid-template-columns:96px 1fr;gap:12px}
.placard dt{font:500 11px/2 var(--head);letter-spacing:.14em;text-transform:uppercase}
.placard dd{margin:0;color:var(--ink)}
/* below the fold */
.manifesto{border-top:1px solid var(--line);padding:clamp(80px,12vw,160px) 24px;text-align:center}
.manifesto .big{font:500 clamp(30px,5vw,60px)/1.12 var(--head);letter-spacing:-.01em;margin:0}
.manifesto .big span{color:var(--ink2)}
.manifesto .sign{font:500 30px Caveat,cursive;margin:22px 0 0;color:var(--rose)}
.more{border-top:1px solid var(--line);padding:64px clamp(16px,3vw,40px)}
.more h2{font-size:clamp(24px,3vw,32px);text-align:center;margin-bottom:32px}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:2px}
.card{text-decoration:none;display:grid;gap:2px;padding-bottom:20px;text-align:center;font-size:14px}
.card img{aspect-ratio:3/4;object-fit:cover;background:var(--tile);margin-bottom:12px}
.cp{color:var(--ink2)}
.empty{text-align:center;padding:160px 24px;display:grid;gap:16px;justify-items:center}
.empty h1{font-size:clamp(30px,4vw,44px)}
/* cart drawer */
.scrim{position:fixed;inset:0;background:rgba(0,0,0,.3);opacity:0;pointer-events:none;transition:opacity .2s;z-index:10}
.drawer{position:fixed;top:0;right:0;bottom:0;width:min(420px,100%);background:var(--bg);z-index:11;transform:translateX(100%);transition:transform .25s ease;display:flex;flex-direction:column}
body.cart-open .scrim{opacity:1;pointer-events:auto}body.cart-open .drawer{transform:none}
.dhead{display:flex;justify-content:space-between;align-items:center;padding:20px 24px;border-bottom:1px solid var(--line)}
.dhead h2{font-size:18px}
.x{background:none;border:0;font-size:24px;line-height:1;cursor:pointer;padding:4px 8px;font-weight:300}
.lines{flex:1;overflow-y:auto;padding:4px 24px}
.line{display:grid;grid-template-columns:72px 1fr auto;gap:14px;padding:16px 0;border-bottom:1px solid var(--line);align-items:center;font-size:14px}
.line img{width:72px;aspect-ratio:3/4;object-fit:cover;background:var(--tile)}
.line .n{font-weight:400}.line .o{color:var(--ink2)}
.line .q{display:flex;align-items:center;gap:8px;margin-top:6px}
.line .q button{width:26px;height:26px;border:1px solid var(--line);background:none;border-radius:2px;cursor:pointer}
.line .rm{border:0!important;width:auto!important;text-decoration:underline;color:var(--ink2);margin-left:6px}
.dfoot{border-top:1px solid var(--line);padding:20px 24px}
.subt{display:flex;justify-content:space-between;font-size:15px;margin-bottom:4px}
.dfoot .assure{text-align:left;margin:0 0 14px}
.dfoot .primary{justify-content:center;margin:0}
.emptycart{text-align:center;color:var(--ink2);padding:48px 0}
/* footer */
.foot{border-top:1px solid var(--line);padding:36px 16px 44px;text-align:center;font-size:13px}
.foot .links{display:flex;flex-wrap:wrap;justify-content:center;gap:8px 26px;margin-bottom:14px}
.foot .links a{text-decoration:none;color:var(--ink2)}.foot .links a:hover{color:var(--ink)}
.foot small{color:var(--ink2);letter-spacing:.04em}
@media (max-width:860px){
  .top{height:56px}.wordmark img{height:36px}
  .pdp{scroll-margin-top:56px}
  .hero.art .hero-img{width:92vw;top:42%}
  .pdp{grid-template-columns:1fr}
  .media{display:flex;overflow-x:auto;scroll-snap-type:x mandatory;gap:0;scrollbar-width:none}
  .media::-webkit-scrollbar{display:none}
  .media figure{flex:0 0 100%;scroll-snap-align:center}
  .dots{display:flex;justify-content:center;gap:6px;padding:12px 0 0}
  .dots span{width:5px;height:5px;border-radius:50%;background:var(--line);transition:background .2s}
  .dots span.on{background:var(--ink)}
  .panel{position:static;min-height:0;padding:24px 20px 40px}
  .ref{margin-bottom:10px}
}
</style></head><body class="${hero ? "has-hero" : ""}">
<header class="top"><a class="wordmark" href="/" aria-label="${esc(BRAND)}"><img class="logo-on-light" src="/img/logo-dark-text.webp" alt="${esc(BRAND)}"><img class="logo-on-dark" src="/img/logo-light-text.webp" alt=""></a><div class="tools">${cartButton}</div></header>
<main>${body}</main>
${cartOn ? `<div class="scrim" id="scrim"></div>
<aside class="drawer" id="drawer" aria-label="Cart" aria-hidden="true">
  <div class="dhead"><h2>Your cart</h2><button class="x" type="button" id="closecart" aria-label="Close cart">×</button></div>
  <div class="lines" id="lines"></div>
  <div class="dfoot"><div class="subt"><span>Subtotal</span><span id="subtotal"></span></div>
    <p class="assure">Shipping and taxes are calculated at checkout.</p>
    <form method="post" action="/checkout"><input type="hidden" name="cart" id="cartjson">
      <input type="hidden" name="from" value="${esc(path)}">
      <button class="primary" type="submit" id="checkoutbtn">Checkout</button></form></div>
</aside>` : ""}
<footer class="foot"><div class="links">${legal}</div><small>© ${new Date().getFullYear()} ${esc(BRAND)} · Checkout by Fourthwall</small></footer>
<script>
(() => {
  const CUR = ${JSON.stringify(currency)};
  const fmt = (v) => { try { return new Intl.NumberFormat("en", { style: "currency", currency: CUR }).format(v); } catch { return v + " " + CUR; } };
  const $ = (id) => document.getElementById(id);

  // size picker: show the choice, update the price, close the dropdown
  const price = $("price"), pick = $("sizepick"), chosen = $("chosen");
  document.querySelectorAll('input[name="variant"]').forEach((r) =>
    r.addEventListener("change", () => {
      if (price) price.textContent = fmt(r.dataset.price);
      if (chosen) chosen.textContent = r.nextElementSibling.textContent;
      if (pick) pick.open = false;
    }));
  const needSize = () => {
    if (document.querySelector('input[name="variant"]:checked')) return false;
    pick.open = true; pick.classList.remove("nudge"); void pick.offsetWidth; pick.classList.add("nudge");
    return true;
  };
  const buyForm = $("buy");
  buyForm && buyForm.addEventListener("submit", (e) => { if (needSize()) e.preventDefault(); });

  // description: clamp with "Read more" when it's long
  const dt = $("desctext"), more = $("more");
  if (dt && more && dt.scrollHeight > 100) {
    dt.classList.add("clamp"); more.hidden = false;
    more.addEventListener("click", () => { const c = dt.classList.toggle("clamp"); more.textContent = c ? "Read more" : "Show less"; });
  }

  // header turns solid once you scroll past the hero
  const heroEl = $("hero");
  if (heroEl) {
    const tc = $("themecolor");
    const onScroll = () => {
      const solid = scrollY > heroEl.offsetHeight - 70;
      document.body.classList.toggle("solid", solid);
      const want = solid ? "#ffffff" : "#0d0d0d"; // phone status bar matches what's behind it
      if (tc && tc.content !== want) tc.content = want;
    };
    addEventListener("scroll", onScroll, { passive: true }); onScroll();
  }

  // desktop: the buying column stays in view while the photos scroll. When it's taller than the
  // screen (e.g. a row is opened), it sticks by its bottom edge so everything stays reachable.
  const panel = document.querySelector(".panel");
  if (panel && "ResizeObserver" in window) {
    const header = document.querySelector(".top");
    const fit = () => {
      const headerH = header ? header.offsetHeight : 0;
      panel.style.top = Math.min(headerH, innerHeight - panel.offsetHeight) + "px";
    };
    new ResizeObserver(fit).observe(panel);
    addEventListener("resize", fit);
    fit();
  }

  // phone: swipe gallery dots
  const media = $("media"), dots = [...document.querySelectorAll("#dots span")];
  media && dots.length && media.addEventListener("scroll", () => {
    const i = Math.round(media.scrollLeft / media.clientWidth);
    dots.forEach((d, j) => d.classList.toggle("on", i === j));
  }, { passive: true });

  ${cartOn ? `
  // cart (kept in this browser; becomes a Fourthwall cart at checkout)
  const CATALOG = ${JSON.stringify(cartCatalog(products)).replace(/</g, "\\u003c")};
  const KEY = "benbraw-cart";
  const load = () => { try { return (JSON.parse(localStorage.getItem(KEY)) || []).filter((l) => CATALOG[l.v] && l.q > 0); } catch { return []; } };
  let cart = load();
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(cart)); } catch {} render(); };
  const open = () => { document.body.classList.add("cart-open"); $("drawer").setAttribute("aria-hidden", "false"); };
  const close = () => { document.body.classList.remove("cart-open"); $("drawer").setAttribute("aria-hidden", "true"); };
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

  function render() {
    const n = cart.reduce((s, l) => s + l.q, 0);
    $("count").hidden = !n; $("count").textContent = n;
    $("lines").innerHTML = cart.length ? cart.map((l, i) => {
      const c = CATALOG[l.v];
      return '<div class="line"><a href="/products/' + esc(c.s) + '"><img src="' + esc(c.i) + '" alt=""></a><div><div class="n">' + esc(c.n) +
        '</div><div class="o">' + esc(c.o) + '</div><div class="q"><button type="button" data-l="' + i + '" data-d="-1" aria-label="Less">−</button>' + l.q +
        '<button type="button" data-l="' + i + '" data-d="1" aria-label="More">+</button><button type="button" class="rm" data-rm="' + i + '">Remove</button></div></div><div>' + fmt(c.p * l.q) + '</div></div>';
    }).join("") : '<p class="emptycart">Your cart is empty.</p>';
    $("subtotal").textContent = fmt(cart.reduce((s, l) => s + CATALOG[l.v].p * l.q, 0));
    $("checkoutbtn").disabled = !cart.length;
    $("cartjson").value = JSON.stringify(cart.map((l) => ({ variantId: l.v, quantity: l.q })));
  }

  $("lines").addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.rm) cart.splice(+b.dataset.rm, 1);
    else if (b.dataset.l) { const l = cart[+b.dataset.l]; l.q = Math.min(10, l.q + +b.dataset.d); if (l.q < 1) cart.splice(+b.dataset.l, 1); }
    save();
  });
  $("opencart").addEventListener("click", open);
  $("closecart").addEventListener("click", close);
  $("scrim").addEventListener("click", close);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
  const add = $("add");
  add && add.addEventListener("click", () => {
    if (needSize()) return;
    const v = document.querySelector('input[name="variant"]:checked');
    const line = cart.find((l) => l.v === v.value);
    if (line) line.q = Math.min(10, line.q + 1); else cart.push({ v: v.value, q: 1 });
    save(); open();
  });
  window.addEventListener("storage", () => { cart = load(); render(); });
  render();` : ""}
})();
</script>
</body></html>`;
}
