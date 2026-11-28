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
