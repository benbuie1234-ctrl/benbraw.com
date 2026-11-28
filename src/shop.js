// shop.benbraw.com — custom storefront on top of Fourthwall.
// Products, prices and photos come from Fourthwall; "Buy now" creates a Fourthwall cart
// and sends the customer to Fourthwall's hosted checkout (they handle payment, printing,
// shipping and tax). The first product in the "all" collection is the featured product.
import { getShop, getProducts, createCart } from "./fourthwall.js";
import { recordEvent } from "./track.js";

const SITE = "https://benbraw.com";

export async function handleShop(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";

  try {
    if (path === "/buy" && request.method === "POST") return await buy(request, env, ctx);

    const [shop, products] = await Promise.all([getShop(env), getProducts(env)]);
    const live = products.filter((p) => p.type !== "BUNDLE" && p.variants?.length);
    const shopUrl = `https://${shop.publicDomain}`;

    let product = live[0];
    const m = path.match(/^\/products\/([^/]+)$/);
    if (m) {
      product = live.find((p) => p.slug === m[1]);
      if (!product) return html(page("Not found", notFound(), shopUrl), 404);
    } else if (path !== "/") {
      return Response.redirect(new URL("/", url), 302);
    }

    if (!product) return html(page("Benbraw Shop", comingSoon(), shopUrl));

    ctx.waitUntil(recordEvent(env, request, "shopview", `shop/${product.slug}`));
    const error = url.searchParams.get("error");
    return html(page(`${product.name} | Benbraw`, productView(product, live, error), shopUrl, product));
  } catch (err) {
    console.error("shop error", err);
    return html(page("Benbraw Shop", `<section class="empty"><h1>Be right back</h1>
      <p>The shop is having a moment. Try again in a minute.</p></section>`, null), 503);
  }
}

async function buy(request, env, ctx) {
  const form = await request.formData();
  const variantId = String(form.get("variant") || "");
  const slug = String(form.get("product") || "");
  const qty = Math.min(10, Math.max(1, parseInt(form.get("qty"), 10) || 1));
  const back = (msg) => Response.redirect(new URL(`${slug ? `/products/${slug}` : "/"}?error=${encodeURIComponent(msg)}`, request.url), 303);

  const [shop, products] = await Promise.all([getShop(env), getProducts(env)]);
  const product = products.find((p) => p.variants?.some((v) => v.id === variantId));
  if (!product) return back("Pick a size first.");
  if (product.state?.type === "SOLD_OUT") return back("Sorry, that's sold out.");

  try {
    const cart = await createCart(env, [{ variantId, quantity: qty }]);
    const size = product.variants.find((v) => v.id === variantId)?.attributes?.size?.name || "";
    ctx.waitUntil(recordEvent(env, request, "checkout", `shop/${product.slug}${size ? ` (${size})` : ""}`));
    const checkout = new URL(`https://${shop.publicDomain}/checkout/`);
    checkout.searchParams.set("cartCurrency", "USD");
    checkout.searchParams.set("cartId", cart.id);
    return Response.redirect(checkout.toString(), 303);
  } catch (err) {
    console.error("cart error", err);
    return back("Couldn't start checkout. Try again.");
  }
}

// ---------- views ----------

function productView(p, all, error) {
  const variants = p.variants;
  const soldOut = p.state?.type === "SOLD_OUT";
  const prices = variants.map((v) => v.unitPrice.value);
  const from = Math.min(...prices);
  const color = variants[0]?.attributes?.color?.name;
  const images = p.images?.length ? p.images : variants[0]?.images || [];
  const others = all.filter((o) => o.slug !== p.slug);
  const lifestyle = images.slice(2, 6);

  const gallery = `
    <div class="gallery">
      <div class="slides" id="slides">
        ${images.map((im, i) => `<img id="img${i}" src="${img(im.url, 1200)}" alt="${esc(p.name)}, photo ${i + 1}"
          width="${im.width}" height="${im.height}" ${i ? 'loading="lazy"' : 'fetchpriority="high"'}>`).join("")}
      </div>
      ${images.length > 1 ? `<div class="thumbs">${images.map((im, i) => `<a href="#img${i}" data-i="${i}" class="${i ? "" : "on"}" aria-label="Photo ${i + 1}">
        <img src="${img(im.url, 200)}" alt="" loading="lazy"></a>`).join("")}</div>` : ""}
    </div>`;

  const sizes = variants.map((v, i) => {
    const label = v.attributes?.size?.name || v.name;
    const out = v.stock?.type === "LIMITED" && v.stock.inStock <= 0;
    return `<label class="size${out ? " out" : ""}">
      <input type="radio" name="variant" value="${v.id}" data-price="${v.unitPrice.value}" ${out ? "disabled" : ""} ${i === defaultIndex(variants) ? "checked" : ""}>
      <span>${esc(label)}</span></label>`;
  }).join("");

  const details = (p.additionalInformation || []).map((a, i) => `
    <details ${i === 0 ? "open" : ""}><summary>${esc(a.title)}</summary><div class="rich">${clean(a.bodyHtml)}</div></details>`).join("");

  return `
  <section class="product">
    ${gallery}
    <div class="info">
      <p class="kicker">the first drop</p>
      <h1>${esc(p.name)}</h1>
      <p class="price"><span id="price">${money(prices[defaultIndex(variants)])}</span>${prices.some((x) => x !== from) ? `<span class="muted"> · larger sizes slightly more</span>` : ""}</p>
      ${p.description ? `<div class="desc rich">${clean(p.description)}</div>` : ""}
      ${error ? `<p class="error" role="alert">${esc(error)}</p>` : ""}
      <form method="post" action="/buy" class="buy">
        <input type="hidden" name="product" value="${esc(p.slug)}">
        ${color ? `<p class="label">Color <b>${esc(color)}</b></p>` : ""}
        <p class="label">Size</p>
        <div class="sizes">${sizes}</div>
        <div class="row">
          <div class="qty"><button type="button" data-q="-1" aria-label="Less">−</button>
            <input name="qty" id="qty" type="number" min="1" max="10" value="1" inputmode="numeric" aria-label="Quantity">
            <button type="button" data-q="1" aria-label="More">+</button></div>
          <button class="cta" type="submit" ${soldOut ? "disabled" : ""}>${soldOut ? "Sold out" : "Buy now"}</button>
        </div>
        <p class="note">Made to order just for you · Ships in 5–11 days · Secure checkout</p>
      </form>
      <div class="details">${details}</div>
    </div>
  </section>

  ${lifestyle.length ? `<section class="worn">
    <h2>Wear it <em>loud</em></h2>
    <div class="grid">${lifestyle.map((im) => `<img src="${img(im.url, 900)}" alt="${esc(p.name)} worn" loading="lazy" width="${im.width}" height="${im.height}">`).join("")}</div>
    <a class="cta ghost" href="#top">Get yours</a>
  </section>` : ""}

  ${others.length ? `<section class="more"><h2>More from <em>Benbraw</em></h2><div class="cards">${others.map(card).join("")}</div></section>` : ""}

  <script>
    (() => {
      const price = document.getElementById("price");
      const fmt = (v) => "$" + Number(v).toFixed(2);
      document.querySelectorAll('input[name="variant"]').forEach((r) =>
        r.addEventListener("change", () => (price.textContent = fmt(r.dataset.price))));
      const qty = document.getElementById("qty");
      document.querySelectorAll("[data-q]").forEach((b) => b.addEventListener("click", () => {
        qty.value = Math.min(10, Math.max(1, (+qty.value || 1) + +b.dataset.q));
      }));
      const slides = document.getElementById("slides");
      const thumbs = [...document.querySelectorAll(".thumbs a")];
      thumbs.forEach((a) => a.addEventListener("click", (e) => {
        e.preventDefault();
        const i = +a.dataset.i;
        slides.scrollTo({ left: slides.clientWidth * i, behavior: "smooth" });
      }));
      slides && slides.addEventListener("scroll", () => {
        const i = Math.round(slides.scrollLeft / slides.clientWidth);
        thumbs.forEach((t, j) => t.classList.toggle("on", i === j));
      }, { passive: true });
    })();
  </script>`;
}

function card(p) {
  const im = p.images?.[0];
  const price = Math.min(...p.variants.map((v) => v.unitPrice.value));
  return `<a class="card" href="/products/${esc(p.slug)}">
    ${im ? `<img src="${img(im.url, 600)}" alt="" loading="lazy">` : ""}
    <span>${esc(p.name)}</span><span class="muted">${money(price)}</span></a>`;
}

function defaultIndex(variants) {
  const m = variants.findIndex((v) => /^(m|medium)$/i.test(v.attributes?.size?.name || ""));
  return m >= 0 ? m : 0;
}

const comingSoon = () => `<section class="empty"><p class="kicker">soon</p><h1>New drop <em>loading</em></h1>
  <p>Nothing's for sale right now. Follow along so you don't miss it.</p>
  <a class="cta" href="${SITE}/youtube">Watch on YouTube</a></section>`;

const notFound = () => `<section class="empty"><h1>Not here</h1><p>That product isn't available.</p>
  <a class="cta" href="/">Back to the shop</a></section>`;

// ---------- helpers ----------

const money = (v) => `$${Number(v).toFixed(2)}`;

// Fourthwall's imgproxy URLs are signed, so they can't be resized by editing the URL.
// Use them as given (they're already web-sized at 1920px wide).
function img(url) {
  return url;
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
  return new Response(body, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=60" },
  });
}

function page(title, body, shopUrl, product) {
  const ogImage = product?.images?.[0]?.url;
  const legal = shopUrl
    ? `<a href="${shopUrl}/contact">Contact</a><a href="${shopUrl}/pages/returns-faq">Returns &amp; FAQ</a>
       <a href="${shopUrl}/pages/terms-of-service">Terms</a><a href="${shopUrl}/pages/privacy-policy">Privacy</a>`
    : "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(product ? `${product.name}. Made to order by Benbraw.` : "The Benbraw shop.")}">
<meta property="og:title" content="${esc(title)}">
${ogImage ? `<meta property="og:image" content="${img(ogImage, 1200)}">` : ""}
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
h1,h2{font-family:Poppins,system-ui,sans-serif;font-weight:500;line-height:1.15;margin:0}
em{font-family:Caveat,cursive;font-style:normal;font-weight:500;font-size:1.15em}
.muted{color:var(--ink2)}
header{display:flex;align-items:center;justify-content:space-between;padding:18px clamp(16px,4vw,40px);max-width:1240px;margin:0 auto}
.logo{font-family:Poppins,sans-serif;font-weight:500;font-size:28px;text-decoration:none}
nav{display:flex;gap:20px;font-size:15px}nav a{text-decoration:none;opacity:.85}nav a:hover{opacity:1}
main{max-width:1240px;margin:0 auto;padding:0 clamp(16px,4vw,40px) 64px}
.product{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);gap:clamp(24px,5vw,64px);align-items:start;padding-top:12px}
.gallery{position:sticky;top:16px;min-width:0}
.slides{display:flex;overflow-x:auto;scroll-snap-type:x mandatory;border-radius:10px;background:#2a2f30;scrollbar-width:none}
.slides::-webkit-scrollbar{display:none}
.slides img{flex:0 0 100%;scroll-snap-align:center;aspect-ratio:3/4;object-fit:cover;width:100%}
.thumbs{display:flex;gap:8px;margin-top:10px;overflow-x:auto}
.thumbs a{flex:0 0 64px;border-radius:6px;overflow:hidden;opacity:.55;outline:1px solid transparent;transition:opacity .15s}
.thumbs a.on,.thumbs a:hover{opacity:1;outline-color:var(--ink)}
.thumbs img{aspect-ratio:3/4;object-fit:cover}
.kicker{font-family:Caveat,cursive;font-size:26px;color:var(--rose);margin:0 0 2px}
.info h1{font-size:clamp(30px,4vw,44px)}
.price{font-size:22px;margin:10px 0 18px}
.price .muted{font-size:15px}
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
.qty button{background:none;border:0;color:var(--ink);width:40px;height:52px;font-size:20px;cursor:pointer}
.qty input{width:34px;background:none;border:0;color:var(--ink);text-align:center;font:inherit;-moz-appearance:textfield}
.qty input::-webkit-inner-spin-button{display:none}
.cta{flex:1;display:inline-flex;align-items:center;justify-content:center;height:52px;padding:0 28px;background:var(--ink);color:var(--bg);border:0;border-radius:6px;font:600 18px Halant,serif;cursor:pointer;text-decoration:none;transition:transform .1s,background .15s}
.cta:hover{background:#fff}.cta:active{transform:scale(.98)}
.cta:disabled{opacity:.4;cursor:not-allowed}
.cta.ghost{background:none;color:var(--ink);border:1px solid var(--ink);flex:none}
.cta.ghost:hover{background:var(--ink);color:var(--bg)}
.note{font-size:14px;color:var(--ink2);margin:12px 0 0}
.error{background:rgba(225,92,143,.15);border:1px solid var(--rose);border-radius:6px;padding:10px 12px;margin:0 0 12px}
.details{margin-top:28px;border-top:1px solid var(--line)}
details{border-bottom:1px solid var(--line)}
summary{cursor:pointer;padding:16px 0;font-family:Poppins,sans-serif;font-size:15px;list-style:none;display:flex;justify-content:space-between}
summary::after{content:"+";font-size:20px;line-height:1}details[open] summary::after{content:"–"}
summary::-webkit-details-marker{display:none}
.rich{font-size:16px;color:var(--ink2);padding-bottom:14px}.rich ul{padding-left:20px;margin:0}.rich p{margin:0 0 8px}
.rich a{color:var(--ink)}
.worn{margin-top:96px;text-align:center}
.worn h2,.more h2{font-size:clamp(28px,4vw,40px);margin-bottom:28px}
.worn .grid{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:28px}
.worn .grid img{aspect-ratio:3/4;object-fit:cover;border-radius:8px}
.more{margin-top:96px;text-align:center}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:20px;text-align:center}
.card{text-decoration:none;display:grid;gap:4px}.card img{aspect-ratio:3/4;object-fit:cover;border-radius:8px;margin-bottom:8px}
.empty{text-align:center;padding:120px 0;display:grid;gap:16px;justify-items:center}
.empty h1{font-size:clamp(34px,5vw,52px)}
footer{border-top:1px solid var(--line);padding:32px 16px 40px;text-align:center;font-size:15px}
footer .links{display:flex;flex-wrap:wrap;justify-content:center;gap:8px 22px;margin-bottom:14px}
footer .links a{text-decoration:none;opacity:.85}
footer small{color:var(--ink2)}
@media (max-width:820px){
  .product{grid-template-columns:1fr}
  .gallery{position:static;margin:0 calc(-1*clamp(16px,4vw,40px))}
  .slides{border-radius:0}
  .thumbs{padding:0 16px}
  .worn .grid{grid-template-columns:repeat(2,1fr)}
  nav a.hide-sm{display:none}
}
</style></head><body id="top">
<header><a class="logo" href="/">Benbraw</a>
  <nav><a href="/">Shop</a><a class="hide-sm" href="${SITE}/youtube">YouTube</a><a href="${SITE}">benbraw.com</a></nav></header>
<main>${body}</main>
<footer><div class="links">${legal}<a href="${SITE}/youtube">YouTube</a></div><small>© ${new Date().getFullYear()} Benbraw · Checkout by Fourthwall</small></footer>
</body></html>`;
}
