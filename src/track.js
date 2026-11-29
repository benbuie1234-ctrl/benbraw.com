// Records one row per homepage view / link click in the D1 database.
// No IP addresses are stored — only a daily, salted hash used to count unique visitors.

const BOT_RE =
  /bot|crawl|spider|slurp|preview|facebookexternalhit|embedly|whatsapp|discord|telegram|curl|wget|python|headless|monitor|lighthouse/i;

let tableReady = false;

export async function ensureTable(db) {
  if (tableReady) return;
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts INTEGER NOT NULL,          -- unix ms
      kind TEXT NOT NULL,           -- 'click' | 'view'
      path TEXT NOT NULL,           -- '/youtube', '/'
      source TEXT,                  -- TikTok, Instagram, Snapchat, Google, Direct…
      device TEXT,                  -- iPhone, Android, Mac, Windows…
      country TEXT,
      city TEXT,
      referrer TEXT,
      visitor TEXT                  -- daily anonymous hash
    )`),
    db.prepare(`CREATE INDEX IF NOT EXISTS events_ts ON events (ts)`),
  ]);
  tableReady = true;
}

// Cloud/hosting networks (plus Meta's and ByteDance's own networks, where their link-preview
// robots run; real Instagram/Facebook/TikTok users come from their phone carrier or Wi-Fi). Real people don't browse from these; scanners and crawlers do.
// (Akamai, Cloudflare and Fastly are left out on purpose: iPhone Private Relay uses them.)
const DATACENTER_RE =
  /amazon|aws|google cloud|google llc|microsoft|azure|digitalocean|ovh|hetzner|linode|akamai connected cloud|oracle|alibaba|tencent|huawei cloud|vultr|choopa|m247|datacamp|leaseweb|contabo|scaleway|hostinger|colocrossing|ionos|hostroyale|psychz|quadranet|servers\.com|censys|shodan|internet measurement|facebook|meta platforms|bytedance/i;

export function isBot(request) {
  const ua = request.headers.get("user-agent") || "";
  if (!ua || BOT_RE.test(ua)) return true;
  // Every real browser (in-app browsers included) sends a language; most scanners don't.
  if (!request.headers.get("accept-language")) return true;
  return DATACENTER_RE.test(request.cf?.asOrganization || "");
}

// Set on your own browser when you open /stats, so your visits don't count.
export const OWNER_COOKIE = "bb_owner";
export const OWNER_COOKIE_HEADER = `${OWNER_COOKIE}=1; Domain=benbraw.com; Path=/; Max-Age=63072000; Secure; SameSite=Lax`;

// Secret part of benbraw.com/me/<token>, a link that marks any browser (e.g. Instagram's
// built-in one) as yours. Derived from STATS_PASSWORD, so changing the password changes it.
export async function ownerToken(env) {
  if (!env.STATS_PASSWORD) return null;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(env.STATS_PASSWORD), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode("benbraw-owner-link"));
  return [...new Uint8Array(sig).slice(0, 12)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function isOwner(request) {
  return new RegExp(`(?:^|;\\s*)${OWNER_COOKIE}=1`).test(request.headers.get("cookie") || "");
}

function detectSource(ua, referrer, fromParam) {
  if (fromParam) return cap(fromParam.slice(0, 30));
  if (/musical_ly|bytedance|tiktok/i.test(ua)) return "TikTok";
  if (/instagram/i.test(ua)) return "Instagram";
  if (/snapchat/i.test(ua)) return "Snapchat";
  if (/FBAN|FBAV|FB_IAB/.test(ua)) return "Facebook";
  if (/twitter/i.test(ua)) return "X / Twitter";
  if (referrer) {
    try {
      const host = new URL(referrer).hostname.replace(/^www\.|^m\.|^l\./, "");
      if (host.endsWith("benbraw.com")) return "benbraw.com";
      if (host.includes("tiktok")) return "TikTok";
      if (host.includes("instagram")) return "Instagram";
      if (host.includes("snapchat")) return "Snapchat";
      if (host.includes("youtube")) return "YouTube";
      if (host.includes("google")) return "Google";
      if (host.includes("facebook")) return "Facebook";
      if (host === "t.co" || host.includes("twitter") || host === "x.com") return "X / Twitter";
      return host;
    } catch {}
  }
  return "Direct / unknown";
}

function detectDevice(ua) {
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? "Android phone" : "Android tablet";
  if (/Macintosh/.test(ua)) return "Mac";
  if (/Windows/.test(ua)) return "Windows";
  if (/CrOS/.test(ua)) return "Chromebook";
  if (/Linux/.test(ua)) return "Linux";
  return "Other";
}

function cap(s) {
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}

async function visitorHash(request, salt) {
  const ip = request.headers.get("cf-connecting-ip") || "";
  const ua = request.headers.get("user-agent") || "";
  const day = new Date().toISOString().slice(0, 10);
  const data = new TextEncoder().encode(`${salt}|${day}|${ip}|${ua}`);
  const buf = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(buf).slice(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// `opts.referrer` / `opts.from` override what the request itself says (used by page-view beacons).
export async function recordEvent(env, request, kind, path, opts = {}) {
  if (!env.DB || isBot(request) || isOwner(request)) return;
  try {
    await ensureTable(env.DB);
    const url = new URL(request.url);
    const ua = request.headers.get("user-agent") || "";
    const referrer = opts.referrer ?? (request.headers.get("referer") || "");
    const cf = request.cf || {};
    await env.DB.prepare(
      `INSERT INTO events (ts, kind, path, source, device, country, city, referrer, visitor)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        Date.now(),
        kind,
        path,
        detectSource(ua, referrer, opts.from ?? url.searchParams.get("from")),
        detectDevice(ua),
        cf.country || null,
        cf.city || null,
        referrer.slice(0, 300) || null,
        await visitorHash(request, env.STATS_PASSWORD || "benbraw")
      )
      .run();
  } catch (err) {
    console.error("recordEvent failed", err);
  }
}

// Page views are counted by a tiny script on the page (see VIEW_BEACON), not when the page
// is downloaded. Scanners and crawlers download pages but almost never run their scripts,
// so this keeps bot traffic out of the stats. POST /_v with {k: "home"|"shop", p, r, f}.
export async function handleBeacon(request, env) {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  let b = {};
  try { b = JSON.parse(await request.text()); } catch {}
  const kinds = { home: "view", shop: "shopview" };
  const kind = kinds[b.k];
  if (kind) {
    await recordEvent(env, request, kind, String(b.p || "/").slice(0, 120), {
      referrer: String(b.r || "").slice(0, 300),
      from: b.f ? String(b.f).slice(0, 30) : null,
    });
  }
  return new Response(null, { status: 204 });
}

// Drop into a page: VIEW_BEACON("home", "/")
export const VIEW_BEACON = (k, p) => `<script>try{const u=new URL(location.href);navigator.sendBeacon("/_v",JSON.stringify({k:${JSON.stringify(k)},p:${JSON.stringify(p)},r:document.referrer,f:u.searchParams.get("from")}))}catch(e){}</script>`;
