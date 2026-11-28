// Thin client for the Fourthwall Storefront API (https://docs.fourthwall.com/storefront/overview).
// The token lives in the FOURTHWALL_TOKEN secret on the Worker.
const API = "https://storefront-api.fourthwall.com/v1";

async function fw(env, path, { method = "GET", body, currency = "USD" } = {}) {
  if (!env.FOURTHWALL_TOKEN) throw new Error("FOURTHWALL_TOKEN secret is not set");
  const url = new URL(API + path);
  url.searchParams.set("storefront_token", env.FOURTHWALL_TOKEN);
  if (currency) url.searchParams.set("currency", currency);
  const res = await fetch(url, {
    method,
    headers: body ? { "content-type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
    // Cache product reads at Cloudflare's edge for a minute so the shop stays fast.
    cf: method === "GET" ? { cacheTtl: 60, cacheEverything: true } : undefined,
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Fourthwall ${method} ${path} → ${res.status}: ${text.slice(0, 300)}`);
  }
  return res.json();
}

export const getShop = (env) => fw(env, "/shop", { currency: null });
export const getProducts = async (env, currency = "USD") =>
  (await fw(env, "/collections/all/products?size=50", { currency })).results || [];
export const getProduct = (env, slug, currency = "USD") => fw(env, `/products/${encodeURIComponent(slug)}`, { currency });
export const createCart = (env, items, currency = "USD") => fw(env, "/carts", { method: "POST", body: { items }, currency });

// Prices exactly as Fourthwall's cart/checkout will charge them.
// Fourthwall's product listing and its cart round converted currencies slightly differently
// (e.g. €60.58 vs €60.57), so for non-USD currencies we read the prices from a cart instead.
// Refreshed every 5 minutes per currency (cached at Cloudflare's edge); the cart is never checked out.
export async function getCheckoutPrices(env, variantIds, currency) {
  const ids = [...new Set(variantIds)].sort();
  if (!ids.length || currency === "USD") return null;
  const key = new Request(`https://cache.benbraw.internal/fw-prices/${currency}/${ids.join(",")}`);
  const cache = caches.default;
  const hit = await cache.match(key);
  if (hit) return hit.json();
  const cart = await createCart(env, ids.map((variantId) => ({ variantId, quantity: 1 })), currency);
  const prices = {};
  for (const item of cart.items || []) {
    if (item.variant?.id && item.variant.unitPrice?.currency === currency) prices[item.variant.id] = item.variant.unitPrice.value;
  }
  await cache.put(key, new Response(JSON.stringify(prices), { headers: { "content-type": "application/json", "cache-control": "max-age=300" } }));
  return prices;
}

// Products with each variant's price replaced by the checkout price (falls back to the listing price).
export async function getProductsWithCheckoutPrices(env, currency = "USD") {
  const products = await getProducts(env, currency);
  try {
    const prices = await getCheckoutPrices(env, products.flatMap((p) => (p.variants || []).map((v) => v.id)), currency);
    if (prices) for (const p of products) for (const v of p.variants || []) if (prices[v.id] != null) v.unitPrice = { ...v.unitPrice, value: prices[v.id] };
  } catch (err) {
    console.error("checkout prices failed; using listing prices", err);
  }
  return products;
}
