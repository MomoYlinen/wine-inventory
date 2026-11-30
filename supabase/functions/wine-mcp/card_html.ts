// The wine card: an MCP Apps view (text/html;profile=mcp-app) rendered inline by Claude and ChatGPT.
// Self-contained: no external scripts. Data arrives in the tool result's structuredContent.card.
// Keep this file free of backticks and "${" (it is one String.raw template).
export const CARD_HTML = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
:root {
  color-scheme: light dark;
  --bg: var(--color-background-primary, light-dark(#ffffff, #1f1e1d));
  --bg2: var(--color-background-secondary, light-dark(#f5f4f0, #2a2927));
  --fg: var(--color-text-primary, light-dark(#1f1e1d, #f5f4f0));
  --fg2: var(--color-text-secondary, light-dark(#6b6a65, #b4b2a9));
  --line: var(--color-border-tertiary, light-dark(rgba(0,0,0,0.12), rgba(255,255,255,0.14)));
  --ok-bg: var(--color-background-success, light-dark(#eaf3de, #27500a));
  --ok-fg: var(--color-text-success, light-dark(#3b6d11, #c0dd97));
  --warn-bg: var(--color-background-warning, light-dark(#faeeda, #633806));
  --warn-fg: var(--color-text-warning, light-dark(#854f0b, #fac775));
  --info-bg: var(--color-background-info, light-dark(#e6f1fb, #0c447c));
  --info-fg: var(--color-text-info, light-dark(#185fa5, #b5d4f4));
  --radius: var(--border-radius-md, 8px);
}
* { box-sizing: border-box; }
html, body { margin: 0; background: transparent; }
body { font-family: var(--font-sans, system-ui, -apple-system, sans-serif); color: var(--fg); font-size: 14px; line-height: 1.5; }
.card { background: var(--bg); border: 0.5px solid var(--line); border-radius: 12px; padding: 14px 16px; }
.top { display: grid; grid-template-columns: 88px minmax(0, 1fr); gap: 14px; }
.top.compact { grid-template-columns: 44px minmax(0, 1fr) auto; align-items: center; }
.photo { width: 88px; height: 128px; border-radius: var(--radius); background: var(--bg2); object-fit: contain; display: flex; align-items: center; justify-content: center; color: var(--fg2); }
.compact .photo { width: 44px; height: 60px; }
.badges { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 6px; }
.badge { font-size: 12px; padding: 2px 9px; border-radius: var(--radius); }
.b-ok { background: var(--ok-bg); color: var(--ok-fg); }
.b-warn { background: var(--warn-bg); color: var(--warn-fg); }
.b-info { background: var(--info-bg); color: var(--info-fg); }
.title { font-size: 16px; font-weight: 500; margin: 0; }
.sub { font-size: 13px; color: var(--fg2); margin: 2px 0 0; }
.stock { margin-top: 8px; }
.stock b { font-size: 22px; font-weight: 500; }
.stock span { font-size: 13px; color: var(--fg2); margin-left: 4px; }
table { width: 100%; border-collapse: collapse; font-size: 13px; margin-top: 12px; border-top: 0.5px solid var(--line); table-layout: fixed; }
td { padding: 3px 0; vertical-align: top; }
td.k { width: 86px; color: var(--fg2); }
.ok { color: var(--ok-fg); }
.stars { color: var(--warn-fg); letter-spacing: 1px; }
.review { font-size: 13px; margin: 2px 0 0; }
.review .who { color: var(--fg2); }
.actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
button { font: inherit; font-size: 13px; color: var(--fg); background: transparent; border: 0.5px solid var(--line); border-radius: var(--radius); padding: 6px 12px; cursor: pointer; }
button:hover { background: var(--bg2); }
button:disabled { opacity: 0.6; cursor: default; }
.list { margin: 8px 0 0; padding: 0; list-style: none; }
.list li { padding: 6px 0; border-top: 0.5px solid var(--line); font-size: 13px; }
.list li:first-child { border-top: 0; }
.muted { color: var(--fg2); font-size: 13px; }
.msg { font-size: 13px; color: var(--fg2); margin-top: 8px; min-height: 1em; }
</style>
</head>
<body>
<div id="root"><div class="card muted">Loading wine…</div></div>
<script>
(function () {
  var nextId = 1;
  var pending = {};
  var card = null;
  var note = "";

  function send(msg) { window.parent.postMessage(msg, "*"); }
  function request(method, params) {
    var id = nextId++;
    send({ jsonrpc: "2.0", id: id, method: method, params: params || {} });
    return new Promise(function (resolve, reject) { pending[id] = { resolve: resolve, reject: reject }; });
  }
  function notify(method, params) { send({ jsonrpc: "2.0", method: method, params: params || {} }); }

  function applyHost(ctx) {
    if (!ctx) return;
    var root = document.documentElement;
    if (ctx.theme) root.style.colorScheme = ctx.theme;
    var vars = ctx.styles && ctx.styles.variables;
    if (vars) Object.keys(vars).forEach(function (k) { if (vars[k]) root.style.setProperty(k, vars[k]); });
    var fonts = ctx.styles && ctx.styles.css && ctx.styles.css.fonts;
    if (fonts && !document.getElementById("host-fonts")) {
      var s = document.createElement("style"); s.id = "host-fonts"; s.textContent = fonts; document.head.appendChild(s);
    }
  }

  window.addEventListener("message", function (ev) {
    var m = ev.data;
    if (!m || m.jsonrpc !== "2.0") return;
    if (m.id != null && pending[m.id] && (m.result !== undefined || m.error !== undefined)) {
      var p = pending[m.id]; delete pending[m.id];
      if (m.error) p.reject(new Error(m.error.message || "Request failed")); else p.resolve(m.result);
      return;
    }
    if (m.method === "ui/notifications/tool-result") {
      var sc = m.params && m.params.structuredContent;
      if (sc && sc.card) { card = sc.card; note = ""; render(); }
      else showText(m.params);
    } else if (m.method === "ui/notifications/tool-cancelled") {
      setRoot(el("div", "card muted", "Cancelled."));
    } else if (m.method === "ui/notifications/host-context-changed") {
      applyHost(m.params);
    } else if (m.method === "ping" && m.id != null) {
      send({ jsonrpc: "2.0", id: m.id, result: {} });
    }
  });

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function setRoot(node) { var r = document.getElementById("root"); r.textContent = ""; r.appendChild(node); }
  function showText(params) {
    var t = params && params.content && params.content[0] && params.content[0].text;
    setRoot(el("div", "card muted", params && params.isError ? (t || "Something went wrong.") : "Done."));
  }

  function wineTitle(w) {
    var parts = [w.producer];
    if (w.name) parts.push(w.name);
    if (w.vintage) parts.push(String(w.vintage)); else parts.push("NV");
    return parts.join(" ");
  }
  function origin(w) {
    var parts = [];
    if (w.appellation) parts.push(w.appellation);
    var place = [w.region, w.country].filter(Boolean).join(", ");
    if (place) parts.push(place);
    if (w.color) parts.push(w.color);
    if (w.abv != null) parts.push(w.abv + "%");
    return parts.join(" · ");
  }
  function grapes(w) {
    return (w.grapes || []).map(function (g) {
      if (typeof g === "string") return g;
      return g.percent != null ? g.grape + " " + g.percent + "%" : g.grape;
    }).join(", ");
  }
  function windowText(w) {
    if (!w.drink_from && !w.drink_until) return null;
    var y = new Date().getFullYear();
    var t = (w.drink_from || "…") + "–" + (w.drink_until || "…");
    var ready = (!w.drink_from || w.drink_from <= y) && (!w.drink_until || w.drink_until >= y);
    return { text: t, ready: ready, late: w.drink_until && w.drink_until < y };
  }
  function stars(n) { var s = ""; for (var i = 0; i < 5; i++) s += i < n ? "★" : "☆"; return s; }
  function badge(text, kind) { return el("span", "badge " + kind, text); }
  function photo(url, compact) {
    if (url) { var img = el("img", "photo"); img.src = url; img.alt = ""; return img; }
    var ph = el("div", "photo", "🍷"); ph.setAttribute("aria-hidden", "true"); return ph;
  }

  function badgesFor(c) {
    var b = el("div", "badges");
    var a = c.action;
    if (a === "add_bottles") {
      if (c.status === "created") b.appendChild(badge("New wine · added " + (c.quantity || 1), "b-ok"));
      else b.appendChild(badge("Added " + (c.quantity || 1), "b-ok"));
    } else if (a === "find_wines") {
      b.appendChild(c.in_stock > 0 ? badge("Already have it", "b-info") : badge("None left", "b-warn"));
    } else if (a === "set_photo_from_url") {
      b.appendChild(badge("Photo saved", "b-ok"));
    } else if (a === "undo") {
      b.appendChild(badge("Undone", "b-info"));
    } else if (a === "checked") {
      b.appendChild(badge("Specs checked", "b-ok"));
    }
    if (c.wine && !c.wine.specs_verified && a !== "checked") b.appendChild(badge("Specs not checked", "b-warn"));
    return b;
  }

  function reviewsBlock(c) {
    var box = el("div");
    (c.reviews || []).slice(0, 3).forEach(function (r) {
      var p = el("p", "review");
      if (r.rating) p.appendChild(el("span", "stars", stars(r.rating) + " "));
      p.appendChild(el("span", "who", (r.by || "") + (r.note ? ": " : "")));
      if (r.note) p.appendChild(document.createTextNode(r.note));
      box.appendChild(p);
    });
    return box;
  }

  function actions(c, full) {
    var row = el("div", "actions");
    var msg = el("div", "msg", note);
    if (full && c.wine && !c.wine.specs_verified) {
      var ok = el("button", null, "✓ Looks right");
      ok.onclick = function () { act(ok, function () {
        return request("tools/call", { name: "update_wine", arguments: { wine_id: c.wine.id, changes: { specs_verified: true } } })
          .then(function () { return refresh(c.wine.id, "checked"); });
      }); };
      row.appendChild(ok);
    }
    if (full && c.wine) {
      var wrong = el("button", null, "Wrong photo ↗");
      wrong.onclick = function () { act(wrong, function () {
        return request("ui/message", { role: "user", content: { type: "text",
          text: "That's the wrong photo for " + wineTitle(c.wine) + ". Please find a better one from another page." } })
          .then(function () { note = "Asked for a better photo."; render(); });
      }); };
      row.appendChild(wrong);
    }
    if (c.action === "add_bottles" || c.action === "drink_bottle" || c.action === "set_photo_from_url") {
      var undo = el("button", null, "↶ Undo");
      undo.onclick = function () { act(undo, function () {
        return request("tools/call", { name: "undo_last", arguments: {} }).then(function (res) {
          if (res && res.isError) throw new Error(res.content && res.content[0] && res.content[0].text);
          return refresh(c.wine.id, "undo");
        });
      }); };
      if (c.action !== "set_photo_from_url") row.appendChild(undo);
    }
    var box = el("div");
    if (row.childNodes.length) box.appendChild(row);
    box.appendChild(msg);
    return box;
  }

  function act(btn, fn) {
    btn.disabled = true;
    fn().catch(function (e) { note = (e && e.message) || "That didn't work."; render(); });
  }

  function refresh(wineId, as) {
    return request("tools/call", { name: "get_wine", arguments: { wine_id: wineId } }).then(function (res) {
      var next = res && res.structuredContent && res.structuredContent.card;
      if (next) { next.action = as; card = next; }
      note = as === "undo" ? "Undone." : "";
      render();
    });
  }

  function renderCandidates(c) {
    var box = el("div", "card");
    var b = el("div", "badges"); b.appendChild(badge("Possible duplicate · nothing saved", "b-warn")); box.appendChild(b);
    box.appendChild(el("p", "title", "Is it one of these?"));
    var ul = el("ul", "list");
    (c.candidates || []).forEach(function (w) {
      var li = el("li");
      li.appendChild(el("span", null, wineTitle(w)));
      li.appendChild(el("span", "muted", " · " + (w.in_stock || 0) + " in stock"));
      ul.appendChild(li);
    });
    box.appendChild(ul);
    box.appendChild(el("p", "muted", "Answer in the chat: same wine, or a different one."));
    return box;
  }

  function renderNotFound() {
    var box = el("div", "card");
    var b = el("div", "badges"); b.appendChild(badge("Not in the inventory", "b-info")); box.appendChild(b);
    box.appendChild(el("p", "muted", "No matching wine. You don't have this one yet."));
    return box;
  }

  function renderCompact(c) {
    var w = c.wine;
    var box = el("div", "card");
    var top = el("div", "top compact");
    top.appendChild(photo(c.photo_url, true));
    var mid = el("div");
    mid.appendChild(el("p", "title", wineTitle(w)));
    var what = c.action === "drink_bottle" ? "Drank 1 · " + c.in_stock + " left" : c.in_stock + " in stock";
    mid.appendChild(el("p", "sub", what));
    mid.appendChild(reviewsBlock(c));
    top.appendChild(mid);
    var right = el("div");
    top.appendChild(right);
    box.appendChild(top);
    box.appendChild(actions(c, false));
    return box;
  }

  function renderFull(c) {
    var w = c.wine;
    var box = el("div", "card");
    var top = el("div", "top");
    top.appendChild(photo(c.photo_url, false));
    var right = el("div");
    right.appendChild(badgesFor(c));
    right.appendChild(el("p", "title", wineTitle(w)));
    var o = origin(w); if (o) right.appendChild(el("p", "sub", o));
    var st = el("div", "stock"); st.appendChild(el("b", null, String(c.in_stock)));
    st.appendChild(el("span", null, c.in_stock === 1 ? "bottle in stock" : "bottles in stock"));
    right.appendChild(st);
    top.appendChild(right);
    box.appendChild(top);

    var t = el("table");
    function row(k, v, extra) {
      if (!v) return;
      var tr = el("tr"); tr.appendChild(el("td", "k", k));
      var td = el("td", null, v); if (extra) td.appendChild(extra); tr.appendChild(td); t.appendChild(tr);
    }
    row("Grapes", grapes(w));
    row("Style", w.style);
    var win = windowText(w);
    if (win) row("Drink", win.text, el("span", win.ready ? "ok" : "muted", win.ready ? " · ready now" : (win.late ? " · past its window" : " · not yet")));
    row("Pairs with", (w.pairings || []).join(", "));
    var ev = c.last_event;
    if (ev && ev.type === "purchase") {
      var when = ev.occurred_at ? new Date(ev.occurred_at).toLocaleDateString() : "";
      row("Bought", [when, ev.by ? "by " + ev.by : ""].filter(Boolean).join(" · "));
    }
    if (t.childNodes.length) box.appendChild(t);
    if ((c.reviews || []).length) box.appendChild(reviewsBlock(c));
    if (c.matches && c.matches.length > 1) {
      box.appendChild(el("p", "muted", "Also: " + c.matches.slice(1, 4).map(function (m) {
        return wineTitle(m) + " (" + (m.in_stock || 0) + ")";
      }).join(", ")));
    }
    box.appendChild(actions(c, true));
    return box;
  }

  function render() {
    if (!card) return;
    if (card.candidates) return setRoot(renderCandidates(card));
    if (!card.wine) return setRoot(renderNotFound());
    var compact = card.action === "drink_bottle" || card.action === "review_wine";
    setRoot(compact ? renderCompact(card) : renderFull(card));
  }

  new ResizeObserver(function () {
    var r = document.documentElement.getBoundingClientRect();
    notify("ui/notifications/size-changed", { width: Math.ceil(r.width), height: Math.ceil(r.height) });
  }).observe(document.documentElement);

  request("ui/initialize", {
    protocolVersion: "2026-01-26",
    appInfo: { name: "wine-card", version: "1.0.0" },
    appCapabilities: { availableDisplayModes: ["inline"] }
  }).then(function (res) {
    applyHost(res && res.hostContext);
    notify("ui/notifications/initialized", {});
  }).catch(function () { notify("ui/notifications/initialized", {}); });
})();
</script>
</body>
</html>`;
