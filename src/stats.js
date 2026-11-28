// benbraw.com/stats — private dashboard, protected by the STATS_PASSWORD secret.
import { ensureTable } from "./track.js";

// Days and hours on the dashboard are shown in this time zone.
const TIME_ZONE = "America/Denver";
const RANGES = [[7, "7 days"], [30, "30 days"], [90, "90 days"], [0, "All time"]];

export async function handleStats(request, env) {
  const auth = checkAuth(request, env);
  if (auth) return auth;

  if (!env.DB) return html(page("Stats", `<p class="note">The database isn't connected yet. Deploy again and it will be created automatically.</p>`));
  await ensureTable(env.DB);

  const url = new URL(request.url);
  let days = parseInt(url.searchParams.get("days") ?? "30", 10);
  if (!RANGES.some(([d]) => d === days)) days = 30;

  const now = Date.now();
  const since = days ? now - days * 864e5 : 0;
  const prevSince = days ? since - days * 864e5 : null;
  const offsetMin = tzOffsetMinutes(TIME_ZONE, new Date(now));
  const localDay = `date(ts / 1000 + ${offsetMin * 60}, 'unixepoch')`;
  const localHour = `CAST(strftime('%H', ts / 1000 + ${offsetMin * 60}, 'unixepoch') AS INTEGER)`;

  const q = (sql, ...args) => env.DB.prepare(sql).bind(...args);
  const [totals, prev, byDay, byLink, bySource, byCountry, byDevice, byHour, recent, byCheckout] = await env.DB.batch([
    q(`SELECT
         SUM(kind = 'click') AS clicks,
         SUM(kind = 'view') AS views,
         SUM(kind = 'shopview') AS shopViews,
         SUM(kind = 'checkout') AS checkouts,
         COUNT(DISTINCT visitor) AS visitors
       FROM events WHERE ts >= ?`, since),
    q(`SELECT SUM(kind = 'click') AS clicks FROM events WHERE ts >= ? AND ts < ?`, prevSince ?? 0, prevSince === null ? 0 : since),
    q(`SELECT ${localDay} AS day, COUNT(*) AS n FROM events WHERE kind = 'click' AND ts >= ? GROUP BY day ORDER BY day`, since),
    q(`SELECT path AS k, COUNT(*) AS n FROM events WHERE kind = 'click' AND ts >= ? GROUP BY k ORDER BY n DESC`, since),
    q(`SELECT source AS k, COUNT(*) AS n FROM events WHERE ts >= ? GROUP BY k ORDER BY n DESC LIMIT 10`, since),
    q(`SELECT COALESCE(country, '??') AS k, COUNT(*) AS n FROM events WHERE ts >= ? GROUP BY k ORDER BY n DESC LIMIT 10`, since),
    q(`SELECT device AS k, COUNT(*) AS n FROM events WHERE ts >= ? GROUP BY k ORDER BY n DESC`, since),
    q(`SELECT ${localHour} AS h, COUNT(*) AS n FROM events WHERE ts >= ? GROUP BY h`, since),
    q(`SELECT ts, kind, path, source, device, country, city FROM events ORDER BY ts DESC LIMIT 25`),
    q(`SELECT path AS k, COUNT(*) AS n FROM events WHERE kind = 'checkout' AND ts >= ? GROUP BY k ORDER BY n DESC`, since),
  ]);

  const t = totals.results[0] || {};
  const clicks = t.clicks || 0;
  const views = t.views || 0;
  const shopViews = t.shopViews || 0;
  const checkouts = t.checkouts || 0;
  const visitors = t.visitors || 0;
  const prevClicks = prev.results[0]?.clicks || 0;
  const topSource = bySource.results[0]?.k || "—";

  const regionName = (() => {
    try { const dn = new Intl.DisplayNames(["en"], { type: "region" }); return (c) => (c === "??" ? "Unknown" : dn.of(c) || c); }
    catch { return (c) => c; }
  })();

  let delta = "";
  if (days && prevClicks) {
    const pct = Math.round(((clicks - prevClicks) / prevClicks) * 100);
    delta = `<span class="delta ${pct >= 0 ? "up" : "down"}">${pct >= 0 ? "▲" : "▼"} ${Math.abs(pct)}% vs previous ${days} days</span>`;
  } else if (days) {
    delta = `<span class="delta">vs previous ${days} days: no data yet</span>`;
  }

  const rangeLinks = RANGES
    .map(([d, label]) => `<a href="?days=${d}" class="${d === days ? "on" : ""}">${label}</a>`)
    .join("");

  const empty = clicks + views + shopViews === 0;

  const body = `
    <header>
      <h1>benbraw.com stats</h1>
      <nav class="range">${rangeLinks}</nav>
    </header>

    <section class="tiles">
      ${tile("Link clicks", clicks, delta)}
      ${tile("Visitors", visitors, `<span class="delta">one person per day</span>`)}
      ${tile("Homepage views", views)}
      ${tile("Top source", esc(topSource), "", true)}
      ${tile("Shop visits", shopViews)}
      ${tile("Checkout clicks", checkouts, shopViews ? `<span class="delta">${Math.round((checkouts / shopViews) * 100)}% of shop visits</span>` : "")}
    </section>

    ${empty ? `<p class="note">No visits in this range yet. Share <b>benbraw.com/youtube</b> in your bios, and clicks will show up here within seconds.</p>` : ""}

    <section class="card">
      <h2>Link clicks per day</h2>
      ${dayChart(byDay.results, days, offsetMin)}
    </section>

    <div class="grid">
      <section class="card"><h2>Clicks by link</h2>${barList(byLink.results.map((r) => [r.k, r.n]))}</section>
      <section class="card"><h2>Where people came from</h2>${barList(bySource.results.map((r) => [r.k, r.n]))}
        <p class="hint">Detected from the app's in-app browser. Add <code>?from=tiktok</code> to a link to tag it yourself.</p></section>
      <section class="card"><h2>Countries</h2>${barList(byCountry.results.map((r) => [regionName(r.k), r.n]))}</section>
      <section class="card"><h2>Shop: "Buy now" clicks</h2>${barList(byCheckout.results.map((r) => [r.k.replace(/^shop\//, ""), r.n]))}
        <p class="hint">Clicks that went to checkout. Actual orders show in your Fourthwall dashboard.</p></section>
      <section class="card"><h2>Devices</h2>${barList(byDevice.results.map((r) => [r.k, r.n]))}</section>
    </div>

    <section class="card">
      <h2>When people visit <span class="sub">(hour of day, Mountain Time)</span></h2>
      ${hourChart(byHour.results)}
    </section>

    <section class="card">
      <h2>Latest activity</h2>
      ${recentTable(recent.results, regionName)}
    </section>

    <footer>Bots and link-preview crawlers are filtered out. No IP addresses are stored.</footer>`;

  return html(page("benbraw.com stats", body));
}

// ---------- auth ----------

function checkAuth(request, env) {
  if (!env.STATS_PASSWORD) {
    return html(page("Stats locked", `<p class="note">Set a <b>STATS_PASSWORD</b> secret on the Worker in Cloudflare to turn this page on.</p>`), 503);
  }
  const header = request.headers.get("authorization") || "";
  if (header.startsWith("Basic ")) {
    try {
      const decoded = atob(header.slice(6));
      const pass = decoded.slice(decoded.indexOf(":") + 1);
      if (safeEqual(pass, env.STATS_PASSWORD)) return null;
    } catch {}
  }
  return new Response("Password required", {
    status: 401,
    headers: { "www-authenticate": 'Basic realm="benbraw stats", charset="UTF-8"' },
  });
}

function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ---------- pieces ----------

function tile(label, value, extra = "", small = false) {
  const v = typeof value === "number" ? value.toLocaleString("en-US") : value;
  return `<div class="tile"><div class="label">${label}</div><div class="value${small ? " small" : ""}">${v}</div>${extra}</div>`;
}

function barList(rows) {
  if (!rows.length) return `<p class="muted">Nothing yet</p>`;
  const total = rows.reduce((s, [, n]) => s + n, 0);
  const max = Math.max(...rows.map(([, n]) => n));
  return `<ul class="bars">${rows
    .map(([label, n]) => {
      const pct = Math.round((n / total) * 100);
      return `<li title="${esc(label)}: ${n} (${pct}%)"><span class="name">${esc(label)}</span>
        <span class="track"><span class="fill" style="width:${Math.max(2, (n / max) * 100)}%"></span></span>
        <span class="num">${n.toLocaleString("en-US")} <span class="muted">${pct}%</span></span></li>`;
    })
    .join("")}</ul>`;
}

function dayChart(rows, days, offsetMin) {
  const counts = new Map(rows.map((r) => [r.day, r.n]));
  let span = days;
  if (!span) {
    if (!rows.length) span = 30;
    else span = Math.min(365, Math.max(7, Math.ceil((Date.now() - Date.parse(rows[0].day)) / 864e5) + 1));
  }
  const series = [];
  for (let i = span - 1; i >= 0; i--) {
    const d = new Date(Date.now() + offsetMin * 6e4 - i * 864e5).toISOString().slice(0, 10);
    series.push([d, counts.get(d) || 0]);
  }
  return columnChart(series, (d) => fmtDay(d), Math.ceil(span / 6));
}

function hourChart(rows) {
  const counts = new Map(rows.map((r) => [r.h, r.n]));
  const series = Array.from({ length: 24 }, (_, h) => [h, counts.get(h) || 0]);
  const label = (h) => (h === 0 ? "12am" : h < 12 ? `${h}am` : h === 12 ? "12pm" : `${h - 12}pm`);
  return columnChart(series, label, 3, "visit");
}

// Single-series column chart as inline SVG. Hover a column to see its value.
function columnChart(series, labelOf, labelEvery, unit = "click") {
  const W = 720, H = 200, padL = 32, padB = 24, padT = 8;
  const max = Math.max(1, ...series.map(([, n]) => n));
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1];
  const plotW = W - padL, plotH = H - padB - padT;
  const slot = plotW / series.length;
  const barW = Math.max(2, Math.min(28, slot - 2));
  const y = (v) => padT + plotH - (v / top) * plotH;

  const grid = ticks
    .map((t) => `<line class="gridline" x1="${padL}" x2="${W}" y1="${y(t)}" y2="${y(t)}"/><text class="axis" x="${padL - 6}" y="${y(t) + 4}" text-anchor="end">${t}</text>`)
    .join("");

  const bars = series
    .map(([k, n], i) => {
      const x = padL + i * slot + (slot - barW) / 2;
      const h = Math.max(0, y(0) - y(n));
      const r = Math.min(4, barW / 2, h);
      const path = h > 0
        ? `<path class="bar" d="M${x},${y(0)} V${y(n) + r} Q${x},${y(n)} ${x + r},${y(n)} H${x + barW - r} Q${x + barW},${y(n)} ${x + barW},${y(n) + r} V${y(0)} Z"/>`
        : "";
      const xLabel = i % labelEvery === 0 ? `<text class="axis" x="${x + barW / 2}" y="${H - 6}" text-anchor="middle">${labelOf(k)}</text>` : "";
      return `<g class="col"><title>${labelOf(k)}: ${n} ${unit}${n === 1 ? "" : "s"}</title>
        <rect class="hit" x="${padL + i * slot}" y="${padT}" width="${slot}" height="${plotH}"/>${path}${xLabel}</g>`;
    })
    .join("");

  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img">${grid}<line class="base" x1="${padL}" x2="${W}" y1="${y(0)}" y2="${y(0)}"/>${bars}</svg>`;
}

function niceTicks(max) {
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000, 10000].find((s) => max / s <= 4) || Math.ceil(max / 4);
  const out = [];
  for (let v = 0; v <= max || out.length < 2; v += step) out.push(v);
  if (out[out.length - 1] < max) out.push(out[out.length - 1] + step);
  return out;
}

function recentTable(rows, regionName) {
  if (!rows.length) return `<p class="muted">Nothing yet</p>`;
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone: TIME_ZONE, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  return `<div class="tablewrap"><table><thead><tr><th>When</th><th>What</th><th>From</th><th>Device</th><th>Where</th></tr></thead><tbody>${rows
    .map((r) => `<tr><td>${fmt.format(new Date(r.ts))}</td><td>${({ click: `Clicked <b>${esc(r.path)}</b>`, view: "Viewed homepage", shopview: "Visited the shop", checkout: `Went to checkout: <b>${esc(r.path.replace(/^shop\//, ""))}</b>` })[r.kind] || esc(r.kind)}</td>
      <td>${esc(r.source || "")}</td><td>${esc(r.device || "")}</td>
      <td>${esc([r.city, r.country ? regionName(r.country) : ""].filter(Boolean).join(", "))}</td></tr>`)
    .join("")}</tbody></table></div>`;
}

// ---------- helpers ----------

function tzOffsetMinutes(timeZone, date) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
      .formatToParts(date).map((p) => [p.type, p.value])
  );
  const asUTC = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
  return Math.round((asUTC - date.getTime()) / 6e4);
}

function fmtDay(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function html(body, status = 200) {
  return new Response(body, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" },
  });
}

function page(title, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)}</title>
<style>
:root{--bg:#f4f4f2;--surface:#fcfcfb;--ink:#0b0b0b;--ink2:#52514e;--line:#e4e3df;--bar:#2a78d6;--track:#eceae6;--up:#006300;--down:#b3261e}
@media (prefers-color-scheme:dark){:root{--bg:#111110;--surface:#1a1a19;--ink:#f0efec;--ink2:#c3c2b7;--line:#2c2c2a;--bar:#3987e5;--track:#262624;--up:#0ca30c;--down:#f2766b}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;padding:24px 16px 48px}
main{max-width:960px;margin:0 auto}
header{display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between;margin-bottom:20px}
h1{font-size:22px;margin:0}
h2{font-size:15px;margin:0 0 12px}
.sub{font-weight:400;color:var(--ink2)}
.range{display:flex;gap:4px;background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:3px}
.range a{color:var(--ink2);text-decoration:none;padding:5px 10px;border-radius:7px;font-size:13px}
.range a.on{background:var(--ink);color:var(--surface)}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin-bottom:12px}
.tile,.card{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:16px}
.card{margin-bottom:12px}
.label{color:var(--ink2);font-size:13px}
.value{font-size:32px;font-weight:650;font-variant-numeric:tabular-nums;margin:2px 0}
.value.small{font-size:22px;padding:6px 0 4px}
.delta{font-size:12px;color:var(--ink2)}.delta.up{color:var(--up)}.delta.down{color:var(--down)}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:12px}
.grid .card{margin-bottom:0}.grid{margin-bottom:12px}
.bars{list-style:none;margin:0;padding:0;display:grid;gap:8px}
.bars li{display:grid;grid-template-columns:minmax(80px,38%) 1fr auto;gap:10px;align-items:center;font-size:14px}
.name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.track{height:8px;background:var(--track);border-radius:4px;overflow:hidden}
.fill{display:block;height:100%;background:var(--bar);border-radius:4px}
.num{font-variant-numeric:tabular-nums;text-align:right;white-space:nowrap}
.muted{color:var(--ink2)}
.hint{color:var(--ink2);font-size:12px;margin:12px 0 0}
.note{background:var(--surface);border:1px dashed var(--line);border-radius:12px;padding:14px 16px}
code{font-size:12px;background:var(--track);padding:1px 5px;border-radius:4px}
.chart{width:100%;height:auto;display:block}
.chart .gridline{stroke:var(--line);stroke-width:1}
.chart .base{stroke:var(--ink2);stroke-width:1}
.chart .axis{fill:var(--ink2);font-size:11px}
.chart .bar{fill:var(--bar)}
.chart .hit{fill:transparent}
.chart .col:hover .hit{fill:var(--track)}
.tablewrap{overflow-x:auto}
table{width:100%;border-collapse:collapse;font-size:13px}
th,td{text-align:left;padding:7px 8px;border-bottom:1px solid var(--line);white-space:nowrap}
th{color:var(--ink2);font-weight:500}
footer{color:var(--ink2);font-size:12px;text-align:center;margin-top:20px}
</style></head><body><main>${body}</main></body></html>`;
}
