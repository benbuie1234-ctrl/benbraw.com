// shop.benbraw.com — custom storefront on top of Fourthwall.
// Products, prices and photos come from Fourthwall; checkout creates a Fourthwall cart and
// sends the customer to Fourthwall's hosted checkout (payment, printing, shipping, tax).
//
// - The first product in the "all" collection is featured at the top of the home page.
// - Currency: picked from the visitor's country, changeable in the header (saved in a cookie).
// - Cart: turns on automatically once the shop has 2+ products. With one product the page
//   shows a single "Buy now" button. The cart is kept in the visitor's browser and turned
//   into a Fourthwall cart when they check out.
import { getShop, getProducts, createCart } from "./fourthwall.js";
import { recordEvent } from "./track.js";
import { editorialFor } from "./editorial.js";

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
    const ctxView = { currency, cartOn, products, shopUrl, path };

    let product = products[0];
    const m = path.match(/^\/products\/([^/]+)$/);
    if (m) {
      product = products.find((p) => p.slug === m[1]);
      if (!product) return html(page("Not found", notFound(), ctxView), 404);
    } else if (path !== "/") {
      return Response.redirect(new URL("/", url), 302);
    }

    if (!product) return html(page("Benbraw Shop", comingSoon(), ctxView));

    ctx.waitUntil(recordEvent(env, request, "shopview", `shop/${product.slug}`));
    return html(page(`${product.name} | Benbraw`, productView(product, ctxView, url.searchParams.get("error")), ctxView, product));
  } catch (err) {
    console.error("shop error", err);
    return html(page("Benbraw Shop", `<section class="empty"><h1>Be right back</h1>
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

function productView(p, { currency, cartOn, products, path }, error) {
  const variants = p.variants;
  const soldOut = p.state?.type === "SOLD_OUT";
  const start = defaultIndex(variants);
  const color = variants[0]?.attributes?.color?.name;
  const images = p.images?.length ? p.images : variants[0]?.images || [];
  const others = products.filter((o) => o.slug !== p.slug);
  const lifestyle = images.slice(2, 6);
  const featured = products[0]?.slug === p.slug;
  const ed = editorialFor(p);
  const colors = new Set(variants.map((v) => (v.attributes?.color?.name || "").toLowerCase()));

  const sizes = variants.map((v, i) => {
    const label = v.attributes?.size?.name || v.name;
    const out = v.stock?.type === "LIMITED" && v.stock.inStock <= 0;
    return `<label class="size${out ? " out" : ""}">
      <input type="radio" name="variant" value="${v.id}" data-price="${v.unitPrice.value}" ${out ? "disabled" : ""} ${i === start ? "checked" : ""}>
      <span>${esc(label)}</span></label>`;
  }).join("");

  const details = (p.additionalInformation || []).map((a, i) => `
    <details ${i === 0 ? "open" : ""}><summary>${esc(a.title)}</summary><div class="rich">${clean(dropOtherColors(a.bodyHtml, colors))}</div></details>`).join("");

  const buttons = soldOut
    ? `<button class="cta" type="button" disabled>Sold out</button>`
    : cartOn
      ? `<button class="cta" type="button" id="add">Add to cart</button>`
      : `<button class="cta" type="submit">Buy now</button>`;

  return `
  <section class="product">
    <div class="gallery">
      <div class="slides" id="slides">
        ${images.map((im, i) => `<img src="${im.url}" alt="${esc(p.name)}, photo ${i + 1}" width="${im.width}" height="${im.height}" ${i ? 'loading="lazy"' : 'fetchpriority="high"'}>`).join("")}
      </div>
      ${images.length > 1 ? `<div class="thumbs">${images.map((im, i) => `<button type="button" data-i="${i}" class="${i ? "" : "on"}" aria-label="Photo ${i + 1}">
        <img src="${im.url}" alt="" loading="lazy"></button>`).join("")}</div>` : ""}
    </div>
    <div class="info">
      ${ed ? `<p class="eyebrow">${esc(ed.collectionInfo?.name || "")}${ed.piece ? ` <span>·</span> Piece ${esc(ed.piece)}` : ""}</p>` : featured ? `<p class="eyebrow">The first drop</p>` : ""}
      <h1>${esc(p.name)}</h1>
      ${ed?.tagline ? `<p class="tagline">${esc(ed.tagline)}</p>` : ""}
      <p class="price" id="price">${money(variants[start].unitPrice.value, currency)}</p>
      ${ed?.story ? `<div class="story">${ed.story.map((t) => `<p>${esc(t)}</p>`).join("")}</div>`
        : p.description ? `<div class="desc rich">${clean(p.description)}</div>` : ""}
      ${error ? `<p class="error" role="alert">${esc(error)}</p>` : ""}
      <form method="post" action="/checkout" id="buy" data-name="${esc(p.name)}">
        <input type="hidden" name="from" value="${esc(path)}">
        ${color ? `<p class="label">Color <b>${esc(color)}</b></p>` : ""}
        <p class="label">Size</p>
        <div class="sizes">${sizes}</div>
        <div class="row">
          <div class="qty"><button type="button" data-q="-1" aria-label="Less">−</button>
            <input name="qty" id="qty" type="number" min="1" max="10" value="1" inputmode="numeric" aria-label="Quantity">
            <button type="button" data-q="1" aria-label="More">+</button></div>
          ${buttons}
        </div>
        ${cartOn && !soldOut ? `<button class="buynow" type="submit">or buy it now</button>` : ""}
        <p class="note">Made to order just for you · Ships in 5–11 days · Secure checkout</p>
      </form>
      ${ed?.placard ? `<dl class="placard">${ed.placard.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>` : ""}
      <div class="details">${details}</div>
    </div>
  </section>

  ${ed?.collectionInfo?.manifesto ? `<section class="manifesto">
    <p class="big">${esc(ed.collectionInfo.manifesto.line1)}<br><span>${esc(ed.collectionInfo.manifesto.line2)}</span></p>
    <p class="sign">${esc(ed.collectionInfo.manifesto.sign)}</p>
  </section>` : ""}

  ${lifestyle.length ? `<section class="worn">
    <h2>${ed?.worn ? `${esc(ed.worn.text)} <em>${esc(ed.worn.em)}</em>` : "Up <em>close</em>"}</h2>
    <div class="grid">${lifestyle.map((im) => `<img src="${im.url}" alt="${esc(p.name)} worn" loading="lazy" width="${im.width}" height="${im.height}">`).join("")}</div>
    <a class="cta ghost" href="#top">${esc(ed?.cta || "Get yours")}</a>
  </section>` : ""}

  ${others.length ? `<section class="more"><h2>${featured ? "Shop <em>all</em>" : "More from <em>Benbraw</em>"}</h2>
    <div class="cards">${others.map((o) => card(o, currency)).join("")}</div></section>` : ""}`;
}

function card(p, currency) {
  const im = p.images?.[0];
  const price = Math.min(...p.variants.map((v) => v.unitPrice.value));
  return `<a class="card" href="/products/${esc(p.slug)}">
    ${im ? `<img src="${im.url}" alt="" loading="lazy">` : ""}
    <span>${esc(p.name)}</span><span class="muted">${money(price, currency)}</span></a>`;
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

const comingSoon = () => `<section class="empty"><p class="kicker">soon</p><h1>New drop <em>loading</em></h1>
  <p>Nothing's for sale right now. Check back soon.</p></section>`;

const notFound = () => `<section class="empty"><h1>Not here</h1><p>That product isn't available.</p>
  <a class="cta" href="/">Back to the shop</a></section>`;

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

function page(title, body, { currency, cartOn, products, shopUrl, path = "/" }, product) {
  const ogImage = product?.images?.[0]?.url;
  const legal = shopUrl
    ? `<a href="${shopUrl}/contact">Contact</a><a href="${shopUrl}/pages/returns-faq">Returns &amp; FAQ</a>
       <a href="${shopUrl}/pages/terms-of-service">Terms</a><a href="${shopUrl}/pages/privacy-policy">Privacy</a>`
    : "";
  const currencyPicker = `<form class="cur" method="get" action="${esc(path)}">
      <label class="sr" for="currency">Currency</label>
      <select id="currency" name="currency" onchange="this.form.submit()">
        ${CURRENCIES.map((c) => `<option value="${c}" ${c === currency ? "selected" : ""}>${c}</option>`).join("")}
      </select><noscript><button type="submit">Go</button></noscript></form>`;
  const cartButton = cartOn
    ? `<button class="cartbtn" type="button" id="opencart" aria-label="Open cart">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 8h14l-1.2 11.2a1 1 0 0 1-1 .8H7.2a1 1 0 0 1-1-.8z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/></svg>
        <span class="count" id="count" hidden>0</span></button>`
    : "";

  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(product ? `${product.name}. ${editorialFor(product)?.tagline || "Made to order by Benbraw."}` : "Benbraw. Clothing made the way I want it.")}">
<meta property="og:title" content="${esc(title)}">
${ogImage ? `<meta property="og:image" content="${ogImage}">` : ""}
<meta name="theme-color" content="#303637">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Caveat:wght@500;700&family=Halant:wght@400;500;600&family=Poppins:wght@500;600&display=swap" rel="stylesheet">
<style>
:root{--bg:#303637;--bg2:#3a4142;--ink:#e7e2d2;--ink2:#b9b5a8;--line:#4a5253;--rose:#e15c8f}
*{box-sizing:border-box}
html{scroll-behavior:smooth}
body{margin:0;background:var(--bg);color:var(--ink);font:17px/1.55 Halant,Georgia,serif;-webkit-font-smoothing:antialiased}
a{color:inherit}
img{display:block;max-width:100%;height:auto}
button{font:inherit;color:inherit}
h1,h2{font-family:Poppins,system-ui,sans-serif;font-weight:500;line-height:1.15;margin:0}
em{font-family:Caveat,cursive;font-style:normal;font-weight:500;font-size:1.15em}
.muted{color:var(--ink2)}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
header{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:18px clamp(16px,4vw,40px);max-width:1240px;margin:0 auto}
.logo{font-family:Poppins,sans-serif;font-weight:500;font-size:28px;text-decoration:none}
.tools{display:flex;align-items:center;gap:14px}
.cur select{appearance:none;background:transparent url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6'%3E%3Cpath d='M1 1l4 4 4-4' fill='none' stroke='%23e7e2d2' stroke-width='1.4'/%3E%3C/svg%3E") no-repeat right 4px center;color:var(--ink);border:0;font:15px Halant,serif;padding:6px 18px 6px 4px;cursor:pointer}
.cur select option{color:#000}
.cartbtn{position:relative;background:none;border:0;padding:6px;cursor:pointer;display:flex}
.count{position:absolute;top:-2px;right:-4px;min-width:18px;height:18px;padding:0 5px;border-radius:9px;background:var(--rose);color:#fff;font:600 11px/18px Poppins,sans-serif;text-align:center}
main{max-width:1240px;margin:0 auto;padding:0 clamp(16px,4vw,40px) 64px}
.product{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);gap:clamp(24px,5vw,64px);align-items:start;padding-top:12px}
.gallery{position:sticky;top:16px;min-width:0}
.slides{display:flex;overflow-x:auto;scroll-snap-type:x mandatory;border-radius:10px;background:#2a2f30;scrollbar-width:none}
.slides::-webkit-scrollbar{display:none}
.slides img{flex:0 0 100%;scroll-snap-align:center;aspect-ratio:3/4;object-fit:cover;width:100%}
.thumbs{display:flex;gap:8px;margin-top:10px;overflow-x:auto}
.thumbs button{flex:0 0 64px;padding:0;border:0;background:none;border-radius:6px;overflow:hidden;opacity:.55;outline:1px solid transparent;cursor:pointer;transition:opacity .15s}
.thumbs button.on,.thumbs button:hover{opacity:1;outline-color:var(--ink)}
.thumbs img{aspect-ratio:3/4;object-fit:cover}
.kicker{font-family:Caveat,cursive;font-size:26px;color:var(--rose);margin:0 0 2px}
.eyebrow{font:500 12px/1 Poppins,sans-serif;letter-spacing:.22em;text-transform:uppercase;color:var(--ink2);margin:0 0 14px}
.eyebrow span{color:var(--rose)}
.tagline{font-family:Caveat,cursive;font-size:28px;line-height:1.2;color:var(--rose);margin:8px 0 0}
.story{border-top:1px solid var(--line);padding-top:18px;margin:4px 0 6px;max-width:34em}
.story p{margin:0 0 12px}.story p:first-child{font-size:19px;color:var(--ink)}
.story p+p{color:var(--ink2)}
.placard{margin:28px 0 0;padding:16px 18px;border:1px solid var(--line);border-radius:4px;display:grid;gap:8px;font-size:15px}
.placard div{display:grid;grid-template-columns:110px 1fr;gap:12px}
.placard dt{font:500 11px/1.9 Poppins,sans-serif;letter-spacing:.18em;text-transform:uppercase;color:var(--ink2)}
.placard dd{margin:0}
.manifesto{margin:120px auto 0;text-align:center;max-width:900px}
.manifesto .big{font:500 clamp(34px,6vw,68px)/1.08 Poppins,sans-serif;margin:0;letter-spacing:-.01em}
.manifesto .big span{color:var(--ink2)}
.manifesto .sign{font-family:Caveat,cursive;font-size:30px;color:var(--rose);margin:22px 0 0}
.info h1{font-size:clamp(30px,4vw,44px)}
.price{font-size:22px;margin:10px 0 18px}
.label{margin:18px 0 8px;font-size:15px;color:var(--ink2)}.label b{color:var(--ink);font-weight:600}
.sizes{display:flex;flex-wrap:wrap;gap:8px}
.size input{position:absolute;opacity:0;pointer-events:none}
.size span{display:inline-flex;align-items:center;justify-content:center;min-width:56px;height:44px;padding:0 14px;border:1px solid var(--line);border-radius:6px;cursor:pointer;font-weight:500;transition:border-color .15s,background .15s}
.size span:hover{border-color:var(--ink2)}
.size input:checked+span{background:var(--ink);color:var(--bg);border-color:var(--ink)}
.size input:focus-visible+span{outline:2px solid var(--rose);outline-offset:2px}
.size.out span{opacity:.35;text-decoration:line-through;cursor:not-allowed}
.row{display:flex;gap:10px;margin-top:22px}
.qty{display:flex;align-items:center;border:1px solid var(--line);border-radius:6px}
.qty button{background:none;border:0;width:40px;height:52px;font-size:20px;cursor:pointer}
.qty input{width:34px;background:none;border:0;color:var(--ink);text-align:center;font:inherit;-moz-appearance:textfield}
.qty input::-webkit-inner-spin-button{display:none}
.cta{flex:1;display:inline-flex;align-items:center;justify-content:center;height:52px;padding:0 28px;background:var(--ink);color:var(--bg);border:0;border-radius:6px;font:600 18px Halant,serif;cursor:pointer;text-decoration:none;transition:transform .1s,background .15s}
.cta:hover{background:#fff}.cta:active{transform:scale(.98)}
.cta:disabled{opacity:.4;cursor:not-allowed}
.cta.ghost{background:none;color:var(--ink);border:1px solid var(--ink);flex:none}
.cta.ghost:hover{background:var(--ink);color:var(--bg)}
.buynow{display:block;margin:12px auto 0;background:none;border:0;text-decoration:underline;text-underline-offset:3px;cursor:pointer;color:var(--ink2)}
.buynow:hover{color:var(--ink)}
.note{font-size:14px;color:var(--ink2);margin:12px 0 0}
.error{background:rgba(225,92,143,.15);border:1px solid var(--rose);border-radius:6px;padding:10px 12px;margin:0 0 12px}
.details{margin-top:28px;border-top:1px solid var(--line)}
details{border-bottom:1px solid var(--line)}
summary{cursor:pointer;padding:16px 0;font-family:Poppins,sans-serif;font-size:15px;list-style:none;display:flex;justify-content:space-between}
summary::after{content:"+";font-size:20px;line-height:1}details[open] summary::after{content:"–"}
summary::-webkit-details-marker{display:none}
.rich{font-size:16px;color:var(--ink2);padding-bottom:14px}.rich ul{padding-left:20px;margin:0}.rich p{margin:0 0 8px}
.rich a{color:var(--ink)}
.worn{margin-top:120px;text-align:center}
.worn h2,.more h2{font-size:clamp(28px,4vw,40px);margin-bottom:28px}
.worn .grid{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:28px}
.worn .grid img{aspect-ratio:3/4;object-fit:cover;border-radius:8px}
.more{margin-top:96px;text-align:center}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:20px;text-align:center}
.card{text-decoration:none;display:grid;gap:4px}.card img{aspect-ratio:3/4;object-fit:cover;border-radius:8px;margin-bottom:8px}
.empty{text-align:center;padding:120px 0;display:grid;gap:16px;justify-items:center}
.empty h1{font-size:clamp(34px,5vw,52px)}
/* cart drawer */
.scrim{position:fixed;inset:0;background:rgba(0,0,0,.45);opacity:0;pointer-events:none;transition:opacity .2s;z-index:10}
.drawer{position:fixed;top:0;right:0;bottom:0;width:min(420px,100%);background:var(--bg2);z-index:11;transform:translateX(100%);transition:transform .25s ease;display:flex;flex-direction:column}
body.cart-open .scrim{opacity:1;pointer-events:auto}body.cart-open .drawer{transform:none}
.drawer header{padding:20px;border-bottom:1px solid var(--line);margin:0;max-width:none}
.drawer h2{font-size:20px}
.x{background:none;border:0;font-size:26px;line-height:1;cursor:pointer;padding:4px 8px}
.lines{flex:1;overflow-y:auto;padding:8px 20px}
.line{display:grid;grid-template-columns:72px 1fr auto;gap:14px;padding:14px 0;border-bottom:1px solid var(--line);align-items:center}
.line img{width:72px;aspect-ratio:3/4;object-fit:cover;border-radius:6px}
.line .n{font-weight:600;line-height:1.3}.line .o{font-size:14px;color:var(--ink2)}
.line .q{display:flex;align-items:center;gap:6px;margin-top:6px}
.line .q button{width:28px;height:28px;border:1px solid var(--line);background:none;border-radius:4px;cursor:pointer}
.line .rm{background:none;border:0;color:var(--ink2);text-decoration:underline;cursor:pointer;font-size:14px;padding:0;margin-left:8px}
.drawer footer{border-top:1px solid var(--line);padding:20px}
.sub{display:flex;justify-content:space-between;font-size:18px;margin-bottom:6px}
.drawer footer .note{margin:0 0 14px}
.drawer footer .cta{width:100%}
.emptycart{text-align:center;color:var(--ink2);padding:48px 0}
body>footer{border-top:1px solid var(--line);padding:32px 16px 40px;text-align:center;font-size:15px}
body>footer .links{display:flex;flex-wrap:wrap;justify-content:center;gap:8px 22px;margin-bottom:14px}
body>footer .links a{text-decoration:none;opacity:.85}
body>footer small{color:var(--ink2)}
@media (max-width:820px){
  .product{grid-template-columns:1fr}
  .gallery{position:static;margin:0 calc(-1*clamp(16px,4vw,40px))}
  .slides{border-radius:0}
  .thumbs{padding:0 16px}
  .worn .grid{grid-template-columns:repeat(2,1fr)}
}
</style></head><body id="top">
<header><a class="logo" href="/">Benbraw</a><div class="tools">${currencyPicker}${cartButton}</div></header>
<main>${body}</main>
${cartOn ? `<div class="scrim" id="scrim"></div>
<aside class="drawer" id="drawer" aria-label="Cart" aria-hidden="true">
  <header><h2>Your cart</h2><button class="x" type="button" id="closecart" aria-label="Close cart">×</button></header>
  <div class="lines" id="lines"></div>
  <footer><div class="sub"><span>Subtotal</span><span id="subtotal"></span></div>
    <p class="note">Shipping and taxes are added at checkout.</p>
    <form method="post" action="/checkout" id="cartform"><input type="hidden" name="cart" id="cartjson">
      <input type="hidden" name="from" value="${esc(path)}">
      <button class="cta" type="submit" id="checkoutbtn">Checkout</button></form></footer>
</aside>` : ""}
<footer><div class="links">${legal}</div><small>© ${new Date().getFullYear()} Benbraw · Checkout by Fourthwall</small></footer>
<script>
(() => {
  const CUR = ${JSON.stringify(currency)};
  const fmt = (v) => { try { return new Intl.NumberFormat("en", { style: "currency", currency: CUR }).format(v); } catch { return v + " " + CUR; } };
  const $ = (id) => document.getElementById(id);

  // size → price
  const price = $("price");
  document.querySelectorAll('input[name="variant"]').forEach((r) =>
    r.addEventListener("change", () => { if (price) price.textContent = fmt(r.dataset.price); }));

  // quantity buttons
  const qty = $("qty");
  document.querySelectorAll("[data-q]").forEach((b) => b.addEventListener("click", () => {
    qty.value = Math.min(10, Math.max(1, (+qty.value || 1) + +b.dataset.q));
  }));

  // gallery
  const slides = $("slides");
  const thumbs = [...document.querySelectorAll(".thumbs button")];
  thumbs.forEach((t) => t.addEventListener("click", () =>
    slides.scrollTo({ left: slides.clientWidth * +t.dataset.i, behavior: "smooth" })));
  slides && slides.addEventListener("scroll", () => {
    const i = Math.round(slides.scrollLeft / slides.clientWidth);
    thumbs.forEach((t, j) => t.classList.toggle("on", i === j));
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
    const v = document.querySelector('input[name="variant"]:checked');
    if (!v) return;
    const q = Math.min(10, Math.max(1, +qty.value || 1));
    const line = cart.find((l) => l.v === v.value);
    if (line) line.q = Math.min(10, line.q + q); else cart.push({ v: v.value, q });
    save(); open();
  });
  window.addEventListener("storage", () => { cart = load(); render(); });
  render();` : ""}
})();
</script>
</body></html>`;
}
