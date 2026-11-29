// benbraw.com/stats — private dashboard, protected by the STATS_PASSWORD secret.
// Answers four questions, in order: how many people came, where from, where they went,
// and did anyone try to buy. Everything is counted in people, not raw hits.
import { ensureTable, OWNER_COOKIE_HEADER, ownerToken } from "./track.js";
import { LINKS } from "./links.js";

// Days on the dashboard are shown in this time zone.
const TIME_ZONE = "America/Denver";
const RANGES = [[1, "Today"], [7, "7 days"], [30, "30 days"], [0, "All time"]];
const VISIT_GAP = 30 * 60e3; // a new visit starts after 30 quiet minutes
const MAX_ROWS = 50000;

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
  // "Today" starts at local midnight; other ranges are rolling.
  const since = days === 1 ? startOfLocalDay(now, offsetMin) : days ? now - days * 864e5 : 0;
  const prevSince = days ? since - (days === 1 ? 864e5 : days * 864e5) : null;
  const localDay = `date(ts / 1000 + ${offsetMin * 60}, 'unixepoch')`;
  const cols = `ts, kind, path, source, device, country, city, visitor`;

  const q = (sql, ...args) => env.DB.prepare(sql).bind(...args);
  const [cur, prevRows, perDay] = await env.DB.batch([
    q(`SELECT ${cols} FROM events WHERE ts >= ? ORDER BY ts LIMIT ${MAX_ROWS}`, since),
    q(`SELECT ${cols} FROM events WHERE ts >= ? AND ts < ? ORDER BY ts LIMIT ${MAX_ROWS}`, prevSince ?? 0, prevSince === null ? 0 : since),
    q(`SELECT ${localDay} AS day, ts, kind, path, visitor FROM events WHERE ts >= ? ORDER BY ts LIMIT ${MAX_ROWS}`, days === 1 ? now - 13 * 864e5 : since),
  ]);

  const s = summarize(cur.results || []);
  const p = summarize(prevRows.results || []);
  const region = regionNamer();
  const rangeLabel = RANGES.find(([d]) => d === days)[1];
  const prevLabel = days === 1 ? "yesterday" : days ? `the ${days} days before` : "";
  const cmp = (a, b) => (days ? delta(a, b, prevLabel) : "");

  const range = `<nav class="range">${RANGES.map(([d, label]) => `<a href="?days=${d}" class="${d === days ? "on" : ""}">${label}</a>`).join("")}</nav>`;
  const head = `<header class="head"><div><h1>Your stats</h1><p class="muted">benbraw.com and shop.benbraw.com</p></div>${range}</header>`;

  if (!s.people) {
    const body = `${head}
      <section class="card headline"><p>Nobody has come by ${esc(when(days))} yet.</p>
      <p class="muted">Anyone who taps <b>benbraw.com/youtube</b>, <b>benbraw.com/linktree</b> or visits the shop will show up here within a few seconds.</p></section>
      ${days !== 0 ? `<p class="muted center"><a href="?days=0">See all time</a></p>` : ""}
      ${await footer(env)}`;
    return withOwnerCookie(html(page("Your stats", body)), url);
  }

  // ---------- 1. the story in one paragraph
  const topSource = s.bySource.find(([k]) => k !== "Direct / unknown");
  const topLink = s.links.find(([, n]) => n > 0);
  const lines = [
    `<b>${people(s.people)}</b> came by ${esc(when(days))}${days ? `${p.people ? `, ${s.people >= p.people ? "up" : "down"} from ${p.people} ${esc(prevLabel)}` : ""}` : ""}.`,
    topSource ? `Most came from <b>${esc(sourceName(topSource[0]))}</b>.` : "",
    topLink ? `The link they tapped most was <b>${esc(LINKS[topLink[0]]?.name || topLink[0])}</b> (${people(topLink[1])}).` : "Nobody tapped a link yet.",
    s.shop ? `${cap(people(s.shop))} looked at the shop${s.buy ? ` and <b>${people(s.buy)}</b> tapped Buy now` : ", but nobody tapped Buy now yet"}.` : "",
  ].filter(Boolean);

  // ---------- 2. four numbers
  const tiles = [
    tile("People", s.people, cmp(s.people, p.people), "came by"),
    tile("Tapped a link", s.tapped, cmp(s.tapped, p.tapped), "people"),
    tile("Looked at the shop", s.shop, cmp(s.shop, p.shop), "people"),
    tile("Tapped Buy now", s.buy, cmp(s.buy, p.buy), "people", s.buy > 0),
  ].join("");

  // ---------- 3. where from / where to
  const fromList = barList(s.bySource.map(([k, n]) => [sourceName(k), n]));
  const toList = barList(s.links.map(([path, n]) => [LINKS[path]?.name || path, n]), true);
  const pageNote = s.home
    ? `${cap(people(s.homeTapped))} of the ${people(s.home)} who opened your link page tapped something on it.`
    : `Nobody opened your link page ${esc(when(days))}. These taps came straight from short links like benbraw.com/youtube.`;

  // ---------- 4. the shop
  const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : "–");
  const shop = `
    <div class="funnel">
      <div><span class="fnum">${s.shop}</span><span class="flabel">looked at the shop</span></div>
      <div class="arrow" aria-hidden="true">→</div>
      <div><span class="fnum">${s.buy}</span><span class="flabel">tapped Buy now <span class="muted">(${pct(s.buy, s.shop)})</span></span></div>
    </div>
    ${s.buys.length ? `<h3>What they picked</h3>${barList(s.buys)}` : ""}
    <p class="hint">Buy now sends people to the Fourthwall checkout. Finished orders and money show up in your Fourthwall dashboard, not here.</p>`;

  const body = `${head}
    <section class="card headline">${lines.map((l) => `<p>${l}</p>`).join("")}</section>
    <section class="tiles">${tiles}</section>

    <section class="card">
      <h2>People per day ${days === 1 ? `<span class="sub">last 14 days</span>` : ""}</h2>
      ${dayChart(peoplePerDay(perDay.results || []), days === 1 ? 14 : days, offsetMin)}
    </section>

    <div class="two">
      <section class="card"><h2>Where they came from</h2>${fromList}
        <p class="hint">The app they were in when they tapped your link. "Unknown" usually means they typed it in or the app hides it.</p></section>
      <section class="card"><h2>What they tapped</h2>${toList}
        <p class="hint">${pageNote}</p></section>
    </div>

    <section class="card"><h2>The shop</h2>${shop}</section>

    <section class="card">
      <h2>Recent visits</h2>
      ${visitList(s.visits, region)}
    </section>

    <details class="card more">
      <summary><h2>Countries and devices</h2></summary>
      <div class="two inner">
        <div><h3>Countries</h3>${barList(s.byCountry.slice(0, 10).map(([k, n]) => [region(k), n]))}</div>
        <div><h3>Devices</h3>${barList(s.byDevice.map(([k, n]) => [deviceName(k), n]))}</div>
      </div>
    </details>

    ${await footer(env)}`;

  return withOwnerCookie(html(page("Your stats", body)), url);
}

// benbraw.com/me/<token> — open once in any browser (Instagram's, TikTok's…) to stop counting it.
export async function handleOwnerLink(request, env, token) {
  const good = await ownerToken(env);
  if (!good || !safeEqual(token, good)) return Response.redirect(new URL("/", request.url), 302);
  const res = html(page("That's you", `<section class="card headline"><p><b>Done.</b> Visits from this browser won't count in your stats anymore.</p>
    <p class="muted">You can close this.</p></section>`));
  res.headers.append("set-cookie", OWNER_COOKIE_HEADER);
  return res;
}

// Mark the browser that opens /stats as yours, so your own visits aren't counted.
function withOwnerCookie(res, url) {
  if (url.hostname.endsWith("benbraw.com")) res.headers.append("set-cookie", OWNER_COOKIE_HEADER);
  return res;
}

async function footer(env) {
  const token = await ownerToken(env);
  const link = token ? `https://benbraw.com/me/${token}` : "";
  return `<section class="card owner">
      <h2>Keep your own visits out</h2>
      <p>This browser is already skipped. Instagram, TikTok and Snapchat open links in their own built-in browser, which doesn't know that. Copy this private link, send it to yourself in a DM on each app, and tap it there once.</p>
      ${link ? `<div class="copyrow"><code id="ownerlink">${esc(link)}</code><button type="button" onclick="navigator.clipboard.writeText(document.getElementById('ownerlink').textContent).then(()=>{this.textContent='Copied'})">Copy</button></div>` : ""}
    </section>
    <footer>Bots and link-preview robots are filtered out. No IP addresses are stored. Someone who comes back on another day counts again that day.</footer>`;
}

// ---------- turning raw events into people and visits ----------

// A "visitor" that taps 3+ different links within a few seconds is a robot following every
// link on the page, not a person. Those are left out entirely.
function robotVisitors(rows) {
  const clicks = new Map(), bots = new Set();
  for (const r of rows) {
    if (r.kind !== "click") continue;
    const list = clicks.get(r.visitor) || [];
    list.push(r);
    clicks.set(r.visitor, list);
    const burst = new Set(list.filter((c) => r.ts - c.ts <= 5000).map((c) => c.path));
    if (burst.size >= 3) bots.add(r.visitor);
  }
  return bots;
}

function peoplePerDay(rows) {
  const bots = robotVisitors(rows), days = new Map();
  for (const r of rows) {
    if (bots.has(r.visitor)) continue;
    if (!days.has(r.day)) days.set(r.day, new Set());
    days.get(r.day).add(r.visitor);
  }
  return [...days].map(([day, set]) => ({ day, n: set.size }));
}

function summarize(rows) {
  const bots = robotVisitors(rows);
  rows = rows.filter((r) => !bots.has(r.visitor));
  const all = new Set(), home = new Set(), tapped = new Set(), shop = new Set(), buy = new Set();
  const linkPeople = new Map(Object.keys(LINKS).map((k) => [k, new Set()]));
  const buys = new Map();
  const byVisitor = new Map();

  for (const r of rows) {
    const v = r.visitor;
    all.add(v);
    if (r.kind === "view") home.add(v);
    else if (r.kind === "shopview") shop.add(v);
    else if (r.kind === "checkout") {
      buy.add(v);
      const item = itemName(r.path);
      buys.set(item, (buys.get(item) || 0) + 1);
    } else if (r.kind === "click") {
      tapped.add(v);
      if (!linkPeople.has(r.path)) linkPeople.set(r.path, new Set());
      linkPeople.get(r.path).add(v);
    }
    if (!byVisitor.has(v)) byVisitor.set(v, []);
    byVisitor.get(v).push(r);
  }

  // Split each person's events into visits.
  const visits = [];
  for (const evs of byVisitor.values()) {
    let cur = null;
    for (const r of evs) {
      if (!cur || r.ts - cur.end > VISIT_GAP) visits.push((cur = { visitor: r.visitor, start: r.ts, end: r.ts, events: [] }));
      cur.end = r.ts;
      cur.events.push(r);
    }
  }
  for (const v of visits) {
    const first = v.events[0];
    Object.assign(v, { device: first.device, country: first.country, city: first.city, source: originOf(v.events) });
  }
  visits.sort((a, b) => b.end - a.end);

  return {
    people: all.size,
    home: home.size,
    homeTapped: [...home].filter((v) => tapped.has(v)).length,
    tapped: tapped.size,
    shop: shop.size,
    buy: buy.size,
    links: [...linkPeople].map(([k, set]) => [k, set.size]).sort((a, b) => b[1] - a[1]),
    buys: [...buys].sort((a, b) => b[1] - a[1]),
    visits,
    bySource: peopleBy(visits, (v) => v.source),
    byCountry: peopleBy(visits, (v) => v.country || "??"),
    byDevice: peopleBy(visits, (v) => v.device || "Other"),
  };
}

// Where a visit really started: the first outside app/site, not the link page or shop itself.
function originOf(events) {
  for (const e of events) {
    if (e.source && e.source !== "benbraw.com" && e.source !== "Direct / unknown") return e.source;
  }
  return "Direct / unknown";
}

function peopleBy(visits, keyOf) {
  const m = new Map();
  for (const v of visits) {
    const k = keyOf(v);
    if (!m.has(k)) m.set(k, new Set());
    m.get(k).add(v.visitor);
  }
  return [...m].map(([k, set]) => [k, set.size]).sort((a, b) => b[1] - a[1]);
}

function itemName(path) {
  return (path || "").replace(/^shop\//, "") || "Unknown item";
}

function stepOf(r) {
  if (r.kind === "view") return { cls: "page", text: "Opened your link page" };
  if (r.kind === "shopview") return { cls: "shop", text: "Looked at the shop" };
  if (r.kind === "checkout") {
    const size = itemName(r.path).match(/\(([^)]+)\)\s*$/)?.[1];
    return { cls: "buy", text: `Tapped Buy now${size ? ` · size ${size}` : ""}` };
  }
  if (r.kind === "click") return { cls: "tap", text: `Tapped ${LINKS[r.path]?.name || r.path}` };
  return { cls: "", text: r.kind };
}

function visitList(visits, region) {
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone: TIME_ZONE, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const item = (v) => {
    const steps = [];
    for (const r of v.events) {
      const st = stepOf(r);
      const last = steps[steps.length - 1];
      if (last && last.text === st.text) last.n++;
      else steps.push({ ...st, n: 1 });
    }
    const place = [v.city, v.country ? region(v.country) : ""].filter(Boolean).join(", ");
    const from = v.source !== "Direct / unknown" ? `from ${sourceName(v.source)}` : "";
    const who = [deviceName(v.device), from, place].filter(Boolean).join(" · ");
    return `<li><div class="vhead"><span>${esc(who)}</span><time>${fmt.format(new Date(v.start))}</time></div>
      <ol class="steps">${steps.map((st) => `<li class="${st.cls}">${esc(st.text)}${st.n > 1 ? ` <span class="x">×${st.n}</span>` : ""}</li>`).join("")}</ol></li>`;
  };
  const shown = visits.slice(0, 8), rest = visits.slice(8, 60);
  return `<ul class="visits">${shown.map(item).join("")}</ul>${rest.length
    ? `<details class="morevisits"><summary>Show ${rest.length} more</summary><ul class="visits">${rest.map(item).join("")}</ul></details>` : ""}`;
}

// ---------- words ----------

function when(days) {
  return days === 1 ? "today" : days ? `in the last ${days} days` : "so far";
}

function people(n) {
  return `${n.toLocaleString("en-US")} ${n === 1 ? "person" : "people"}`;
}

function cap(s) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function sourceName(s) {
  if (!s || s === "Direct / unknown") return "Unknown";
  if (s === "benbraw.com") return "Your link page";
  return s;
}

function deviceName(d) {
  return { Windows: "Windows PC", Linux: "Linux computer", Other: "Unknown device" }[d] || d || "Unknown device";
}

function delta(now, before, prevLabel) {
  if (!before && !now) return `<span class="delta">same as ${esc(prevLabel)}</span>`;
  if (!before) return `<span class="delta up">▲ none ${esc(prevLabel)}</span>`;
  const diff = now - before;
  const cls = diff > 0 ? "up" : diff < 0 ? "down" : "";
  return `<span class="delta ${cls}">${diff > 0 ? "▲" : diff < 0 ? "▼" : "="} ${Math.abs(diff)} vs ${esc(prevLabel)}</span>`;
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

// ---------- charts & lists ----------

function tile(label, value, extra, unit, highlight = false) {
  return `<div class="tile${highlight ? " hl" : ""}"><div class="label">${esc(label)}</div><div class="value">${value.toLocaleString("en-US")}</div><div class="unit">${esc(unit)}</div>${extra}</div>`;
}

function barList(rows, keepZeros = false) {
  if (!keepZeros) rows = rows.filter(([, n]) => n > 0);
  if (!rows.length) return `<p class="muted">Nothing yet.</p>`;
  const max = Math.max(1, ...rows.map(([, n]) => n));
  return `<ul class="bars">${rows.map(([label, n]) => `<li class="${n ? "" : "zero"}"><span class="name">${esc(label)}</span>
      <span class="track"><span class="fill" style="width:${n ? Math.max(3, (n / max) * 100) : 0}%"></span></span>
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
  return columnChart(series, fmtDay, Math.max(1, Math.ceil(span / 7)));
}

// Single-series column chart as inline SVG. Hover or tap a column to see its value.
function columnChart(series, labelOf, labelEvery) {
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
    return `<g class="col"><title>${labelOf(k)}: ${people(n)}</title><rect class="hit" x="${padL + i * slot}" y="${padT}" width="${slot}" height="${plotH}"/>${path}${xLabel}</g>`;
  }).join("");
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="People per day">${grid}<line class="base" x1="${padL}" x2="${W}" y1="${y(0)}" y2="${y(0)}"/>${bars}</svg>`;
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
:root{--bg:#f4f4f2;--surface:#fcfcfb;--ink:#0b0b0b;--ink2:#52514e;--ink3:#8a8984;--line:#e4e3df;--bar:#2a78d6;--track:#eceae6;--up:#006300;--down:#b3261e;--hl:#d94c86}
@media (prefers-color-scheme:dark){:root{--bg:#111110;--surface:#1a1a19;--ink:#f0efec;--ink2:#c3c2b7;--ink3:#8d8c85;--line:#2c2c2a;--bar:#3987e5;--track:#262624;--up:#0ca30c;--down:#f2766b;--hl:#f07aaa}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;padding:24px 16px 48px}
main{max-width:920px;margin:0 auto}
a{color:inherit}
.head{display:flex;flex-wrap:wrap;gap:12px;align-items:flex-end;justify-content:space-between;margin-bottom:16px}
h1{font-size:24px;margin:0}
h2{font-size:15px;margin:0 0 14px}
h3{font-size:13px;font-weight:600;color:var(--ink2);margin:16px 0 10px}
.sub{font-weight:400;color:var(--ink2);font-size:13px}
.muted{color:var(--ink2);margin:2px 0 0}
.center{text-align:center}
.range{display:flex;gap:4px;background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:3px}
.range a{color:var(--ink2);text-decoration:none;padding:6px 11px;border-radius:7px;font-size:13px}
.range a.on{background:var(--ink);color:var(--surface)}
.card,.tile{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:18px}
.card{margin-bottom:12px;min-width:0}
.headline p{margin:0 0 6px;font-size:17px;line-height:1.5}
.headline p:last-child{margin-bottom:0}
.headline .muted{font-size:14px}
.tiles{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-bottom:12px}
.tile .label{color:var(--ink2);font-size:13px}
.tile .value{font-size:34px;font-weight:650;font-variant-numeric:tabular-nums;line-height:1.1;margin-top:6px}
.tile .unit{color:var(--ink3);font-size:12px;margin-bottom:6px}
.tile.hl .value{color:var(--hl)}
.delta{font-size:12px;color:var(--ink2)}.delta.up{color:var(--up)}.delta.down{color:var(--down)}
.two{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:12px}
.two .card{margin-bottom:0}
.bars{list-style:none;margin:0;padding:0;display:grid;gap:11px}
.bars li{display:grid;grid-template-columns:minmax(80px,40%) 1fr 34px;gap:10px;align-items:center;font-size:14px}
.bars li.zero{color:var(--ink3)}
.name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.track{height:8px;background:var(--track);border-radius:4px;overflow:hidden}
.fill{display:block;height:100%;background:var(--bar);border-radius:4px}
.num{font-variant-numeric:tabular-nums;text-align:right;font-weight:600}
.hint{color:var(--ink2);font-size:12.5px;margin:14px 0 0}
.note{background:var(--surface);border:1px dashed var(--line);border-radius:12px;padding:14px 16px}
.funnel{display:flex;align-items:center;gap:18px;flex-wrap:wrap}
.funnel>div:not(.arrow){display:flex;flex-direction:column}
.fnum{font-size:30px;font-weight:650;font-variant-numeric:tabular-nums;line-height:1.1}
.flabel{color:var(--ink2);font-size:13px}
.arrow{color:var(--ink3);font-size:22px}
.visits{list-style:none;margin:0;padding:0}
.visits>li{padding:12px 0;border-bottom:1px solid var(--line)}
.visits>li:first-child{padding-top:0}
.visits>li:last-child{border-bottom:0}
.vhead{display:flex;justify-content:space-between;gap:12px;font-size:13px;color:var(--ink2);margin-bottom:7px}
.vhead time{white-space:nowrap;font-variant-numeric:tabular-nums}
.steps{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:6px 4px;align-items:center}
.steps li{font-size:13px;padding:3px 9px;border-radius:999px;background:var(--track)}
.steps li+li::before{content:"→";color:var(--ink3);margin:0 6px 0 -2px}
.steps li+li{background:none;padding-left:0}
.steps li+li{position:relative}
.steps li.buy{color:var(--hl);font-weight:600}
.steps .x{color:var(--ink3)}
details summary{cursor:pointer;list-style:none}
details summary::-webkit-details-marker{display:none}
.more summary h2{margin:0;display:flex;justify-content:space-between}
.more summary h2::after{content:"Show";font-weight:400;font-size:13px;color:var(--ink2)}
.more[open] summary h2::after{content:"Hide"}
.more .inner{margin:4px 0 0}
.more .inner h3{margin-top:14px}
.morevisits summary{color:var(--ink2);font-size:13px;padding-top:12px;border-top:1px solid var(--line)}
.morevisits[open] summary{margin-bottom:12px}
.owner p{margin:0;color:var(--ink2);font-size:14px}
.copyrow{display:flex;gap:8px;align-items:center;margin-top:12px;flex-wrap:wrap}
.copyrow code{flex:1;min-width:0;overflow-wrap:anywhere;font-size:12.5px;background:var(--track);padding:8px 10px;border-radius:8px}
.copyrow button{font:inherit;font-size:13px;border:1px solid var(--line);background:var(--ink);color:var(--surface);border-radius:8px;padding:7px 14px;cursor:pointer}
.chart{width:100%;height:auto;display:block}
.chart .gridline{stroke:var(--line);stroke-width:1}
.chart .base{stroke:var(--ink2);stroke-width:1}
.chart .axis{fill:var(--ink2);font-size:11px}
.chart .bar{fill:var(--bar)}
.chart .hit{fill:transparent}
.chart .col:hover .hit{fill:var(--track)}
footer{color:var(--ink2);font-size:12px;text-align:center;margin-top:18px}
@media (max-width:700px){.tiles{grid-template-columns:1fr 1fr}.two{grid-template-columns:1fr}.tile .value{font-size:28px}.headline p{font-size:16px}}
</style></head><body><main>${body}</main></body></html>`;
}
