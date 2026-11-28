// benbraw.com/stats — private dashboard, protected by the STATS_PASSWORD secret.
// Written to answer one question in plain English: what are people doing?
import { ensureTable, OWNER_COOKIE } from "./track.js";
import { LINKS } from "./links.js";

// Days and hours on the dashboard are shown in this time zone.
const TIME_ZONE = "America/Denver";
const RANGES = [[1, "Today"], [7, "7 days"], [30, "30 days"], [0, "All time"]];

// Every tracked action, in the order a visitor would do them.
function actionList() {
  return [
    { key: "home", label: "Opened your link page", sentence: "opened your link page" },
    ...Object.entries(LINKS).map(([path, l]) => ({
      key: `click:${path}`, label: `Tapped your ${l.name} link`, sentence: `tapped your <b>${esc(l.name)}</b> link`, short: l.name,
    })),
    { key: "shop", label: "Looked at the shop", sentence: "looked at the shop", short: "Shop visits" },
    { key: "checkout", label: "Tapped Buy now", sentence: "tapped <b>Buy now</b>", short: "Buy now" },
  ];
}

const ACTION_SQL = `CASE kind WHEN 'click' THEN 'click:' || path WHEN 'view' THEN 'home' WHEN 'shopview' THEN 'shop' ELSE kind END`;

export async function handleStats(request, env) {
  const auth = checkAuth(request, env);
  if (auth) return auth;
  if (!env.DB) return html(page("Stats", `<p class="note">The database isn't connected yet.</p>`));
  await ensureTable(env.DB);

  const url = new URL(request.url);
  let days = parseInt(url.searchParams.get("days") ?? "7", 10);
  if (!RANGES.some(([d]) => d === days)) days = 7;

  const now = Date.now();
  const offsetMin = tzOffsetMinutes(TIME_ZONE, new Date(now));
  const off = offsetMin * 60;
  // "Today" starts at local midnight; other ranges are rolling.
  const since = days === 1 ? startOfLocalDay(now, offsetMin) : days ? now - days * 864e5 : 0;
  const prevSince = days ? since - (days === 1 ? 864e5 : days * 864e5) : null;
  const localDay = `date(ts / 1000 + ${off}, 'unixepoch')`;
  const localHour = `CAST(strftime('%H', ts / 1000 + ${off}, 'unixepoch') AS INTEGER)`;

  const q = (sql, ...args) => env.DB.prepare(sql).bind(...args);
  const [bySourceAction, prevActions, people, prevPeople, perDay, countries, devices, hours, recent, buys] = await env.DB.batch([
    q(`SELECT COALESCE(source, 'Direct / unknown') AS source, ${ACTION_SQL} AS action, COUNT(*) AS n FROM events WHERE ts >= ? GROUP BY 1, 2`, since),
    q(`SELECT ${ACTION_SQL} AS action, COUNT(*) AS n FROM events WHERE ts >= ? AND ts < ? GROUP BY 1`, prevSince ?? 0, prevSince === null ? 0 : since),
    q(`SELECT COUNT(DISTINCT visitor) AS n FROM events WHERE ts >= ?`, since),
    q(`SELECT COUNT(DISTINCT visitor) AS n FROM events WHERE ts >= ? AND ts < ?`, prevSince ?? 0, prevSince === null ? 0 : since),
    q(`SELECT ${localDay} AS day, COUNT(DISTINCT visitor) AS n FROM events WHERE ts >= ? GROUP BY day ORDER BY day`, days === 1 ? now - 14 * 864e5 : since),
    q(`SELECT COALESCE(country, '??') AS k, COUNT(DISTINCT visitor) AS n FROM events WHERE ts >= ? GROUP BY k ORDER BY n DESC LIMIT 8`, since),
    q(`SELECT device AS k, COUNT(DISTINCT visitor) AS n FROM events WHERE ts >= ? GROUP BY k ORDER BY n DESC`, since),
    q(`SELECT ${localHour} AS h, COUNT(*) AS n FROM events WHERE ts >= ? GROUP BY h`, since),
    q(`SELECT ts, ${ACTION_SQL} AS action, path, source, device, country, city FROM events ORDER BY ts DESC LIMIT 30`),
    q(`SELECT path AS k, COUNT(*) AS n FROM events WHERE kind = 'checkout' AND ts >= ? GROUP BY k ORDER BY n DESC LIMIT 10`, since),
  ]);

  const actions = actionList();
  const total = Object.fromEntries(actions.map((a) => [a.key, 0]));
  const prev = Object.fromEntries((prevActions.results || []).map((r) => [r.action, r.n]));
  const sources = new Map();
  for (const r of bySourceAction.results || []) {
    if (!(r.action in total)) total[r.action] = 0; // e.g. an old link that was removed
    total[r.action] += r.n;
    const src = sourceName(r.source);
    if (!sources.has(src)) sources.set(src, {});
    sources.get(src)[r.action] = (sources.get(src)[r.action] || 0) + r.n;
  }
  const peopleNow = people.results[0]?.n || 0;
  const peoplePrev = prevPeople.results[0]?.n || 0;
  const rangeLabel = RANGES.find(([d]) => d === days)[1];
  const prevLabel = days === 1 ? "yesterday" : days ? `the ${days} days before` : "";
  const region = regionNamer();

  const empty = !Object.values(total).some(Boolean);

  // ---- top tiles: people + each link + shop + buy now
  const tiles = [
    tile("People", peopleNow, delta(peopleNow, peoplePrev, days, prevLabel), "Different people who did anything, counted once per day"),
    ...actions.filter((a) => a.short).map((a) => tile(a.short, total[a.key] || 0, delta(total[a.key] || 0, prev[a.key] || 0, days, prevLabel), a.label)),
  ].join("");

  // ---- what people did (one bar per action)
  const maxAction = Math.max(1, ...actions.map((a) => total[a.key] || 0));
  const didList = `<ul class="did">${actions.map((a) => {
    const n = total[a.key] || 0;
    return `<li><span class="name">${esc(a.label)}</span><span class="track"><span class="fill" style="width:${n ? Math.max(2, (n / maxAction) * 100) : 0}%"></span></span><span class="num">${n.toLocaleString("en-US")}</span></li>`;
  }).join("")}</ul>`;

  // ---- where they came from × what they did
  const cols = actions.filter((a) => a.key !== "home");
  const srcRows = [...sources.entries()]
    .map(([src, acts]) => ({ src, acts, sum: Object.values(acts).reduce((s, n) => s + n, 0) }))
    .sort((a, b) => b.sum - a.sum);
  const sourceTable = srcRows.length
    ? `<div class="tablewrap"><table class="matrix"><thead><tr><th>Came from</th><th>Link page</th>${cols.map((c) => `<th>${esc(c.short || c.label)}</th>`).join("")}</tr></thead>
      <tbody>${srcRows.map(({ src, acts }) => `<tr><td>${esc(src)}</td><td>${cell(acts.home)}</td>${cols.map((c) => `<td>${cell(acts[c.key])}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`
    : `<p class="muted">Nothing yet.</p>`;

  const body = `
    <header class="head">
      <div><h1>What people are doing</h1><p class="muted">benbraw.com and shop.benbraw.com · ${esc(rangeLabel)}</p></div>
      <nav class="range">${RANGES.map(([d, label]) => `<a href="?days=${d}" class="${d === days ? "on" : ""}">${label}</a>`).join("")}</nav>
    </header>

    ${empty ? `<p class="note">Nothing yet for ${esc(rangeLabel.toLowerCase())}. Put <b>benbraw.com/youtube</b> and <b>benbraw.com/shop</b> in your bios and taps will show up here within seconds.</p>` : ""}

    <section class="tiles">${tiles}</section>

    <section class="card">
      <h2>Latest activity</h2>
      ${feed(recent.results, actions, region)}
    </section>

    <div class="two">
      <section class="card"><h2>Everything people did <span class="sub">${esc(rangeLabel.toLowerCase())}</span></h2>${didList}
        <p class="hint">"Opened your link page" is benbraw.com/linktree. Taps on its buttons count as link taps. Bots and link previews are filtered out.</p></section>
      <section class="card"><h2>What they tried to buy</h2>${barList(buys.results.map((r) => [r.k.replace(/^shop\//, ""), r.n]))}
        <p class="hint">Times someone tapped Buy now. Finished orders are in your Fourthwall dashboard.</p></section>
    </div>

    <section class="card">
      <h2>Where they came from, and what they did</h2>
      ${sourceTable}
      <p class="hint">"Came from" is the app or site they were on. Instagram, TikTok and Snapchat are recognized automatically. To label a link yourself, add <code>?from=name</code>, e.g. <code>benbraw.com/youtube?from=bio</code>.</p>
    </section>

    <section class="card">
      <h2>People per day <span class="sub">${days === 1 ? "last 14 days" : ""}</span></h2>
      ${dayChart(perDay.results, days === 1 ? 14 : days, offsetMin)}
    </section>

    <div class="three">
      <section class="card"><h2>Countries</h2>${barList(countries.results.map((r) => [region(r.k), r.n]), "people")}</section>
      <section class="card"><h2>Devices</h2>${barList(devices.results.map((r) => [r.k, r.n]), "people")}</section>
      <section class="card"><h2>Busiest hours <span class="sub">Mountain Time</span></h2>${hourChart(hours.results)}</section>
    </div>

    <footer>Your own visits from this browser aren't counted. Open this page once on your phone too, so your phone is skipped. Bots and server-farm traffic are filtered out. No IP addresses are stored.</footer>`;

  // Mark this browser as yours (on benbraw.com and the shop) so your own visits aren't counted.
  const res = html(page("benbraw stats", body));
  if (url.hostname.endsWith("benbraw.com")) {
    res.headers.append("set-cookie", `${OWNER_COOKIE}=1; Domain=benbraw.com; Path=/; Max-Age=63072000; Secure; SameSite=Lax`);
  }
  return res;
}

// ---------- plain-English pieces ----------

function sourceName(s) {
  if (!s || s === "Direct / unknown") return "Unknown (typed it in, or an app that hides it)";
  if (s === "benbraw.com") return "Your link page or shop";
  return s;
}

function feed(rows, actions, region) {
  if (!rows.length) return `<p class="muted">Nothing yet.</p>`;
  const byKey = Object.fromEntries(actions.map((a) => [a.key, a]));
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone: TIME_ZONE, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  return `<ul class="feed">${rows.map((r) => {
    let what = byKey[r.action]?.sentence || `visited <b>${esc(r.path)}</b>`;
    if (r.action === "checkout") {
      const item = (r.path || "").replace(/^shop\//, "");
      what = `tapped <b>Buy now</b>${item ? ` on ${esc(item)}` : ""}`;
    }
    const where = [r.city, r.country ? region(r.country) : ""].filter(Boolean).join(", ");
    const from = r.source && r.source !== "Direct / unknown" && r.source !== "benbraw.com" ? ` from <b>${esc(r.source)}</b>` : "";
    return `<li><time>${fmt.format(new Date(r.ts))}</time><span>Someone on ${esc(article(r.device || "a device"))}${from}${where ? ` in ${esc(where)}` : ""} ${what}.</span></li>`;
  }).join("")}</ul>`;
}

function article(device) {
  const named = { Windows: "Windows PC", Linux: "Linux computer", Chromebook: "Chromebook" }[device] || device;
  if (/^(Other|a device)$/.test(named)) return "a device";
  return (/^[AEIOU]/i.test(named) ? "an " : "a ") + named;
}

function delta(now, before, days, prevLabel) {
  if (!days) return "";
  if (!before && !now) return `<span class="delta">none ${esc(prevLabel)} either</span>`;
  if (!before) return `<span class="delta up">new · none ${esc(prevLabel)}</span>`;
  const diff = now - before;
  const cls = diff > 0 ? "up" : diff < 0 ? "down" : "";
  return `<span class="delta ${cls}">${diff > 0 ? "▲" : diff < 0 ? "▼" : "="} ${Math.abs(diff)} vs ${esc(prevLabel)}</span>`;
}

const cell = (n) => (n ? `<b>${n.toLocaleString("en-US")}</b>` : `<span class="zero">–</span>`);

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

// ---------- charts & lists ----------

function tile(label, value, extra, title) {
  return `<div class="tile" title="${esc(title)}"><div class="label">${esc(label)}</div><div class="value">${value.toLocaleString("en-US")}</div>${extra}</div>`;
}

function barList(rows, unit = "") {
  if (!rows.length) return `<p class="muted">Nothing yet.</p>`;
  const max = Math.max(...rows.map(([, n]) => n));
  return `<ul class="bars">${rows.map(([label, n]) => `<li title="${esc(label)}: ${n}${unit ? ` ${unit}` : ""}"><span class="name">${esc(label)}</span>
      <span class="track"><span class="fill" style="width:${Math.max(2, (n / max) * 100)}%"></span></span>
      <span class="num">${n.toLocaleString("en-US")}</span></li>`).join("")}</ul>`;
}

function dayChart(rows, span, offsetMin) {
  const counts = new Map(rows.map((r) => [r.day, r.n]));
  if (!span) span = rows.length ? Math.min(365, Math.max(7, Math.ceil((Date.now() - Date.parse(rows[0].day)) / 864e5) + 1)) : 30;
  const series = [];
  for (let i = span - 1; i >= 0; i--) {
    const d = new Date(Date.now() + offsetMin * 6e4 - i * 864e5).toISOString().slice(0, 10);
    series.push([d, counts.get(d) || 0]);
  }
  return columnChart(series, fmtDay, Math.max(1, Math.ceil(span / 7)), "person", "people");
}

function hourChart(rows) {
  const counts = new Map(rows.map((r) => [r.h, r.n]));
  const series = Array.from({ length: 24 }, (_, h) => [h, counts.get(h) || 0]);
  const label = (h) => (h === 0 ? "12am" : h < 12 ? `${h}am` : h === 12 ? "12pm" : `${h - 12}pm`);
  return columnChart(series, label, 6, "action", "actions");
}

// Single-series column chart as inline SVG. Hover a column to see its value.
function columnChart(series, labelOf, labelEvery, one, many) {
  const W = 720, H = 190, padL = 30, padB = 24, padT = 8;
  const max = Math.max(1, ...series.map(([, n]) => n));
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1];
  const plotW = W - padL, plotH = H - padB - padT;
  const slot = plotW / series.length;
  const barW = Math.max(2, Math.min(28, slot - 2));
  const y = (v) => padT + plotH - (v / top) * plotH;
  const grid = ticks.map((t) => `<line class="gridline" x1="${padL}" x2="${W}" y1="${y(t)}" y2="${y(t)}"/><text class="axis" x="${padL - 6}" y="${y(t) + 4}" text-anchor="end">${t}</text>`).join("");
  const bars = series.map(([k, n], i) => {
    const x = padL + i * slot + (slot - barW) / 2;
    const h = Math.max(0, y(0) - y(n));
    const r = Math.min(4, barW / 2, h);
    const path = h > 0 ? `<path class="bar" d="M${x},${y(0)} V${y(n) + r} Q${x},${y(n)} ${x + r},${y(n)} H${x + barW - r} Q${x + barW},${y(n)} ${x + barW},${y(n) + r} V${y(0)} Z"/>` : "";
    const xLabel = i % labelEvery === 0 ? `<text class="axis" x="${x + barW / 2}" y="${H - 6}" text-anchor="middle">${labelOf(k)}</text>` : "";
    return `<g class="col"><title>${labelOf(k)}: ${n} ${n === 1 ? one : many}</title><rect class="hit" x="${padL + i * slot}" y="${padT}" width="${slot}" height="${plotH}"/>${path}${xLabel}</g>`;
  }).join("");
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img">${grid}<line class="base" x1="${padL}" x2="${W}" y1="${y(0)}" y2="${y(0)}"/>${bars}</svg>`;
}

function niceTicks(max) {
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000, 10000].find((s) => max / s <= 4) || Math.ceil(max / 4);
  const out = [];
  for (let v = 0; v <= max || out.length < 2; v += step) out.push(v);
  if (out[out.length - 1] < max) out.push(out[out.length - 1] + step);
  return out;
}

// ---------- helpers ----------

function regionNamer() {
  try {
    const dn = new Intl.DisplayNames(["en"], { type: "region" });
    return (c) => (c === "??" ? "Unknown" : dn.of(c) || c);
  } catch { return (c) => c; }
}

function tzOffsetMinutes(timeZone, date) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
    .formatToParts(date).map((p) => [p.type, p.value]));
  return Math.round((Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute) - date.getTime()) / 6e4);
}

function startOfLocalDay(now, offsetMin) {
  const local = now + offsetMin * 6e4;
  return local - (local % 864e5) - offsetMin * 6e4;
}

function fmtDay(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function html(body, status = 200) {
  return new Response(body, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" } });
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
main{max-width:1000px;margin:0 auto}
.head{display:flex;flex-wrap:wrap;gap:12px;align-items:flex-end;justify-content:space-between;margin-bottom:18px}
h1{font-size:24px;margin:0}
h2{font-size:15px;margin:0 0 12px}
.sub{font-weight:400;color:var(--ink2);font-size:13px}
.muted{color:var(--ink2);margin:2px 0 0}
.range{display:flex;gap:4px;background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:3px}
.range a{color:var(--ink2);text-decoration:none;padding:5px 10px;border-radius:7px;font-size:13px}
.range a.on{background:var(--ink);color:var(--surface)}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-bottom:12px}
.tile,.card{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:16px}
.card{margin-bottom:12px;min-width:0}
.label{color:var(--ink2);font-size:13px}
.value{font-size:32px;font-weight:650;font-variant-numeric:tabular-nums;margin:2px 0}
.delta{font-size:12px;color:var(--ink2)}.delta.up{color:var(--up)}.delta.down{color:var(--down)}
.two{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:12px;margin-bottom:12px}
.three{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px;margin-bottom:12px}
.two .card,.three .card{margin-bottom:0}
.feed{list-style:none;margin:0;padding:0;max-height:360px;overflow-y:auto}
.feed li{display:grid;grid-template-columns:120px 1fr;gap:12px;padding:9px 0;border-bottom:1px solid var(--line);font-size:14px}
.feed li:last-child{border-bottom:0}
.feed time{color:var(--ink2);font-variant-numeric:tabular-nums;white-space:nowrap}
.did,.bars{list-style:none;margin:0;padding:0;display:grid;gap:10px}
.did li,.bars li{display:grid;grid-template-columns:minmax(90px,44%) 1fr 40px;gap:10px;align-items:center;font-size:14px}
.name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.track{height:8px;background:var(--track);border-radius:4px;overflow:hidden}
.fill{display:block;height:100%;background:var(--bar);border-radius:4px}
.num{font-variant-numeric:tabular-nums;text-align:right}
.hint{color:var(--ink2);font-size:12px;margin:12px 0 0}
.note{background:var(--surface);border:1px dashed var(--line);border-radius:12px;padding:14px 16px}
code{font-size:12px;background:var(--track);padding:1px 5px;border-radius:4px}
.tablewrap{overflow-x:auto}
.matrix{width:100%;border-collapse:collapse;font-size:14px}
.matrix th,.matrix td{padding:9px 10px;border-bottom:1px solid var(--line);text-align:right;white-space:nowrap}
.matrix th{color:var(--ink2);font-weight:500;font-size:13px}
.matrix th:first-child,.matrix td:first-child{text-align:left;white-space:normal;min-width:160px}
.matrix td b{font-variant-numeric:tabular-nums}
.zero{color:var(--line)}
.chart{width:100%;height:auto;display:block}
.chart .gridline{stroke:var(--line);stroke-width:1}
.chart .base{stroke:var(--ink2);stroke-width:1}
.chart .axis{fill:var(--ink2);font-size:11px}
.chart .bar{fill:var(--bar)}
.chart .hit{fill:transparent}
.chart .col:hover .hit{fill:var(--track)}
footer{color:var(--ink2);font-size:12px;text-align:center;margin-top:20px}
@media (max-width:560px){.feed li{grid-template-columns:1fr;gap:2px}.value{font-size:26px}}
</style></head><body><main>${body}</main></body></html>`;
}
