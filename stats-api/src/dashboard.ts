// The private dashboard page: ONE self-contained HTML document (no external scripts, fonts, images or trackers).
// It is only ever served to a request that carries a valid Cloudflare Access login proof (see index.ts), under a strict CSP.
// All data is inserted with textContent / createElement, never innerHTML, so a hostile tag or app id cannot inject markup.
// Note for edits: this is a TypeScript template string, so the page script must not contain backticks or dollar-brace.

const PAGE = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<meta name="color-scheme" content="light dark">
<title>Factory Stats</title>
<style nonce="__NONCE__">
:root{--bg:#f6f5f1;--card:#fff;--ink:#17181c;--mute:#6a6e78;--line:#e4e2db;--accent:#2f6fed;--good:#1c8a4e;--warn:#c27a00;--bad:#c0392b;--bar:#2f6fed;--bar2:#9bb7f5}
@media (prefers-color-scheme:dark){:root{--bg:#101216;--card:#181b21;--ink:#eceef2;--mute:#9aa0ac;--line:#272b33;--accent:#6b9bff;--good:#4cc98a;--warn:#e3a63a;--bad:#ef6f61;--bar:#6b9bff;--bar2:#4d6aa8}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
main{max-width:1100px;margin:0 auto;padding:20px 16px 48px}
header{display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between;margin-bottom:12px}
h1{font-size:22px;margin:0}
h2{font-size:16px;margin:0 0 10px}
.controls{display:flex;flex-wrap:wrap;gap:8px}
select,button{font:inherit;color:var(--ink);background:var(--card);border:1px solid var(--line);border-radius:10px;padding:8px 12px;min-height:40px}
button{cursor:pointer}
button:hover,select:hover{border-color:var(--accent)}
#status{color:var(--mute);margin:4px 0 12px;min-height:1.4em}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-bottom:16px}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:12px 14px}
.card .k{color:var(--mute);font-size:12px;text-transform:uppercase;letter-spacing:.04em}
.card .v{font-size:26px;font-weight:650;margin-top:2px}
.tablewrap{overflow-x:auto;background:var(--card);border:1px solid var(--line);border-radius:14px}
table{border-collapse:collapse;width:100%;min-width:760px}
th,td{padding:10px 12px;text-align:right;border-bottom:1px solid var(--line);white-space:nowrap}
th:first-child,td:first-child{text-align:left}
th{font-size:12px;color:var(--mute);font-weight:600;text-transform:uppercase;letter-spacing:.04em}
tbody tr{cursor:pointer}
tbody tr:hover{background:rgba(127,127,127,.08)}
tbody tr.sel{background:rgba(47,111,237,.10)}
tr:last-child td{border-bottom:0}
.bad{color:var(--bad);font-weight:600}.warn{color:var(--warn);font-weight:600}.good{color:var(--good)}
#detail{margin-top:16px;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px}
.grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:18px}
.kv{width:100%;min-width:0}.kv td,.kv th{padding:6px 8px;white-space:normal}
.muted{color:var(--mute)}
.bars{display:flex;align-items:flex-end;gap:3px;height:110px;margin:6px 0}
.bars div{flex:1;min-width:3px;background:var(--bar);border-radius:3px 3px 0 0}
.bars div.b2{background:var(--bar2)}
.legend{font-size:12px;color:var(--mute)}
.dot{display:inline-block;width:9px;height:9px;border-radius:2px;margin:0 4px 0 10px;vertical-align:baseline}
.dot.a{background:var(--bar)}.dot.b{background:var(--bar2)}
.empty{padding:28px;text-align:center;color:var(--mute)}
</style>
</head>
<body>
<main>
<header>
  <h1>Factory stats</h1>
  <div class="controls">
    <select id="days" aria-label="Date range">
      <option value="1">Today</option><option value="7" selected>Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option>
    </select>
    <select id="platform" aria-label="Platform">
      <option value="">All platforms</option><option>android</option><option>ios</option><option>roku</option><option>tvos</option><option>web</option>
    </select>
    <button id="refresh" type="button">Refresh</button>
  </div>
</header>
<p id="status" role="status">Loading…</p>
<noscript><p>This dashboard needs JavaScript.</p></noscript>
<section id="cards" class="cards" aria-label="Totals"></section>
<div class="tablewrap"><table id="apps"><thead></thead><tbody></tbody></table></div>
<section id="detail" hidden></section>
</main>
<script nonce="__NONCE__">
(function () {
  "use strict";
  var state = { rows: [], app: null };
  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  }
  function num(n) {
    if (n === null || n === undefined || !isFinite(n)) return "–";
    if (n >= 1e6) return (n / 1e6).toFixed(1) + "M";
    if (n >= 1e4) return (n / 1e3).toFixed(1) + "k";
    return String(Math.round(n * 10) / 10);
  }
  function pct(a, b) { return b > 0 ? (a / b) * 100 : null; }
  function pctText(v) { return v === null ? "–" : (v < 10 ? v.toFixed(1) : String(Math.round(v))) + "%"; }

  function aggregate(rows, platform) {
    var apps = {};
    rows.forEach(function (r) {
      if (platform && r.platform !== platform) return;
      var a = apps[r.app_id] || (apps[r.app_id] = { id: r.app_id, ev: {}, platforms: {}, versions: {}, tags: {} });
      var e = a.ev[r.event] || (a.ev[r.event] = { n: 0, v: 0 });
      e.n += r.count; e.v += r.value_sum;
      a.platforms[r.platform] = true;
      if (r.event === "app_open") a.versions[r.version] = (a.versions[r.version] || 0) + r.count;
      if (r.tag) {
        var k = r.event + "/" + r.tag;
        var t = a.tags[k] || (a.tags[k] = { n: 0, v: 0 });
        t.n += r.count; t.v += r.value_sum;
      }
    });
    return apps;
  }
  function g(a, ev) { return a.ev[ev] ? a.ev[ev].n : 0; }
  function metrics(a) {
    var opens = g(a, "app_open"), rounds = g(a, "mode_started"), done = g(a, "game_over");
    return {
      opens: opens, rounds: rounds,
      winPct: pct(g(a, "win"), done),
      avgScore: done ? Math.round(a.ev.game_over.v / done) : null,
      quitPct: pct(g(a, "quit"), rounds),
      rewardedPct: pct(g(a, "rewarded_completed"), g(a, "rewarded_shown")),
      gifts: g(a, "daily_gift"),
      crash100: opens ? (g(a, "crash_last_session") / opens) * 100 : null,
      errors: g(a, "app_error")
    };
  }

  var COLS = [
    ["Opens", function (m) { return num(m.opens); }],
    ["Rounds", function (m) { return num(m.rounds); }],
    ["Win rate", function (m) { return pctText(m.winPct); }],
    ["Avg score", function (m) { return num(m.avgScore); }],
    ["Quit rate", function (m) { return pctText(m.quitPct); }],
    ["Rewarded done", function (m) { return pctText(m.rewardedPct); }],
    ["Gifts", function (m) { return num(m.gifts); }],
    ["Crashes /100 opens", function (m) { return m.crash100 === null ? "–" : m.crash100.toFixed(1); }, function (m) { return m.crash100 === null ? "" : m.crash100 >= 3 ? "bad" : m.crash100 >= 1 ? "warn" : "good"; }],
    ["Errors", function (m) { return num(m.errors); }]
  ];

  function renderCards(apps) {
    var box = $("cards"); box.textContent = "";
    var ids = Object.keys(apps), opens = 0, rounds = 0, crashes = 0;
    ids.forEach(function (id) { var a = apps[id]; opens += g(a, "app_open"); rounds += g(a, "mode_started"); crashes += g(a, "crash_last_session"); });
    [["Apps reporting", String(ids.length)], ["Opens", num(opens)], ["Rounds started", num(rounds)],
     ["Crashes /100 opens", opens ? ((crashes / opens) * 100).toFixed(1) : "–"]].forEach(function (c) {
      var d = el("div", "card"); d.appendChild(el("div", "k", c[0])); d.appendChild(el("div", "v", c[1])); box.appendChild(d);
    });
  }

  function renderTable(apps) {
    var head = $("apps").tHead, body = $("apps").tBodies[0];
    head.textContent = ""; body.textContent = "";
    var hr = el("tr"); hr.appendChild(el("th", null, "App"));
    COLS.forEach(function (c) { hr.appendChild(el("th", null, c[0])); });
    head.appendChild(hr);
    var ids = Object.keys(apps).sort();
    if (!ids.length) {
      var er = el("tr"), ec = el("td", "empty", "No data for this range yet."); ec.colSpan = COLS.length + 1; er.appendChild(ec); body.appendChild(er); return;
    }
    ids.forEach(function (id) {
      var a = apps[id], m = metrics(a), tr = el("tr", state.app === id ? "sel" : "");
      var first = el("td", null, id); first.title = Object.keys(a.platforms).join(", "); tr.appendChild(first);
      COLS.forEach(function (c) { tr.appendChild(el("td", c[2] ? c[2](m) : "", c[1](m))); });
      tr.addEventListener("click", function () { state.app = id; history.replaceState(null, "", "#app=" + id); renderAll(); loadDetail(id); });
      body.appendChild(tr);
    });
  }

  function kvTable(rows, headers) {
    var t = el("table", "kv"), th = el("thead"), hr = el("tr");
    headers.forEach(function (h, i) { var c = el("th", null, h); if (i === 0) c.style.textAlign = "left"; hr.appendChild(c); });
    th.appendChild(hr); t.appendChild(th);
    var tb = el("tbody");
    rows.forEach(function (r) { var tr = el("tr"); r.forEach(function (v, i) { var c = el("td", null, v); if (i === 0) c.style.textAlign = "left"; tr.appendChild(c); }); tb.appendChild(tr); });
    t.appendChild(tb); return t;
  }

  function renderDetail(apps, daily) {
    var box = $("detail");
    var a = state.app ? apps[state.app] : null;
    if (!a) { box.hidden = true; return; }
    box.hidden = false; box.textContent = "";
    box.appendChild(el("h2", null, a.id + "  ·  " + Object.keys(a.platforms).join(", ")));
    var grid = el("div", "grid2");

    var left = el("div");
    left.appendChild(el("h2", null, "Events"));
    var evRows = Object.keys(a.ev).sort().map(function (e) { var x = a.ev[e]; return [e, num(x.n), x.v ? num(x.v) : ""]; });
    left.appendChild(kvTable(evRows, ["Event", "Count", "Sum"]));
    grid.appendChild(left);

    var mid = el("div");
    mid.appendChild(el("h2", null, "By tag"));
    var tagRows = Object.keys(a.tags).sort().map(function (k) { var x = a.tags[k]; return [k, num(x.n), x.v ? num(x.v) : ""]; });
    mid.appendChild(tagRows.length ? kvTable(tagRows, ["Event / tag", "Count", "Sum"]) : el("p", "muted", "No tags yet."));
    grid.appendChild(mid);

    var right = el("div");
    right.appendChild(el("h2", null, "App versions (by opens)"));
    var vRows = Object.keys(a.versions).sort().reverse().map(function (v) { return [v, num(a.versions[v])]; });
    right.appendChild(vRows.length ? kvTable(vRows, ["Version", "Opens"]) : el("p", "muted", "No opens yet."));
    grid.appendChild(right);
    box.appendChild(grid);

    var chart = el("div"); chart.appendChild(el("h2", null, "Per day"));
    if (!daily) { chart.appendChild(el("p", "muted", "Loading daily numbers…")); }
    else { chart.appendChild(dailyChart(daily)); }
    box.appendChild(chart);
  }

  function dailyChart(rows) {
    var days = {}, platform = $("platform").value;
    rows.forEach(function (r) {
      if (platform && r.platform !== platform) return;
      var d = days[r.day] || (days[r.day] = { open: 0, round: 0 });
      if (r.event === "app_open") d.open += r.count;
      if (r.event === "mode_started") d.round += r.count;
    });
    var keys = Object.keys(days).sort();
    var wrap = el("div");
    if (!keys.length) { wrap.appendChild(el("p", "muted", "No daily data.")); return wrap; }
    var max = 1; keys.forEach(function (k) { max = Math.max(max, days[k].open, days[k].round); });
    var bars = el("div", "bars");
    keys.forEach(function (k) {
      [["", days[k].open, "opens"], ["b2", days[k].round, "rounds"]].forEach(function (s) {
        var b = el("div", s[0]); b.style.height = Math.max(2, (s[1] / max) * 100) + "%"; b.title = k + ": " + s[1] + " " + s[2]; bars.appendChild(b);
      });
    });
    wrap.appendChild(bars);
    var lg = el("div", "legend"); lg.appendChild(el("span", null, keys[0] + " → " + keys[keys.length - 1]));
    var d1 = el("span", "dot a"); var d2 = el("span", "dot b");
    lg.appendChild(d1); lg.appendChild(el("span", null, "opens")); lg.appendChild(d2); lg.appendChild(el("span", null, "rounds started"));
    wrap.appendChild(lg);
    return wrap;
  }

  function load(url) {
    return fetch(url, { credentials: "same-origin", cache: "no-store", headers: { accept: "application/json" } }).then(function (r) {
      if (!r.ok) throw new Error("status " + r.status);
      return r.json();
    });
  }

  function renderAll() {
    var apps = aggregate(state.rows, $("platform").value);
    renderCards(apps); renderTable(apps); renderDetail(apps, null);
  }

  function loadDetail(id) {
    var days = $("days").value;
    load("/dashboard/data?days=" + encodeURIComponent(days) + "&app=" + encodeURIComponent(id) + "&daily=1").then(function (d) {
      if (state.app !== id) return;
      renderDetail(aggregate(state.rows, $("platform").value), d.rows || []);
    }).catch(function () { /* keep the totals visible */ });
  }

  function refresh() {
    var days = $("days").value, st = $("status");
    st.textContent = "Loading…";
    load("/dashboard/data?days=" + encodeURIComponent(days)).then(function (d) {
      state.rows = d.rows || [];
      renderAll();
      if (state.app) loadDetail(state.app);
      st.textContent = "Updated " + new Date().toLocaleTimeString() + (d.rows && d.rows.length >= 20000 ? " (very large range: truncated)" : "");
    }).catch(function () {
      st.textContent = "Could not load. If your login expired, reload this page.";
    });
  }

  var deep = /^#app=([a-z0-9][a-z0-9-]{0,39})$/.exec(location.hash);
  if (deep) state.app = deep[1];
  $("refresh").addEventListener("click", refresh);
  $("days").addEventListener("change", refresh);
  $("platform").addEventListener("change", function () { renderAll(); if (state.app) loadDetail(state.app); });
  refresh();
})();
</script>
</body>
</html>
`;

/** The page with this response's CSP nonce filled in. */
export function dashboardHtml(nonce: string): string {
  return PAGE.replaceAll("__NONCE__", nonce);
}

export function dashboardHeaders(nonce: string): Record<string, string> {
  return {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "content-security-policy":
      `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; ` +
      "img-src 'none'; font-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "referrer-policy": "no-referrer",
    "x-robots-tag": "noindex, nofollow",
  };
}
