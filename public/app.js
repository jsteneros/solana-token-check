const form = document.querySelector("#form");
const input = document.querySelector("#t");
const result = document.querySelector("#result");
const LABEL = { warn: "Warning", ok: "Looks fine", unknown: "Couldn't check" };
const ORDER = { warn: 0, unknown: 1, ok: 2 };

// Token names come from strangers, so text is only ever set with textContent.
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
};

const svg = (tag, attrs) => {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
};

// One block per check, so the result can be read at a glance.
function meter(checks) {
  const row = el("div", "meter");
  row.setAttribute("role", "img");
  row.setAttribute("aria-label", ["warn", "unknown", "ok"].map((s) => `${checks.filter((c) => c.status === s).length} ${LABEL[s].toLowerCase()}`).join(", "));
  for (const c of checks) {
    const block = el("span", c.status);
    block.title = `${c.title} ${LABEL[c.status]}`;
    row.append(block);
  }
  return row;
}

function split({ percent, left, right }) {
  const wrap = el("div", "split");
  const track = el("div", "track");
  const fill = el("span");
  fill.style.width = `${Math.min(100, Math.max(0, percent))}%`;
  track.append(fill);
  const legend = el("div", "legend");
  legend.append(el("span", "", left), el("span", "", right));
  wrap.append(track, legend);
  return wrap;
}

const percentText = (n) => (Math.round(n) === 0 ? "No real change" : `${n > 0 ? "+" : ""}${Math.round(n).toLocaleString("en-US")}%`);

const RANGES = [["1d", "1D", 1], ["5d", "5D", 5], ["30d", "30D", 30], ["1y", "1Y", 365], ["5y", "5Y", 1825]];

const span = (seconds) => {
  const days = seconds / 86_400;
  if (days < 1.5) return `${Math.max(1, Math.round(days * 24))} hours`;
  if (days < 700) return `${Math.round(days)} days`;
  return `${(days / 365).toFixed(1)} years`;
};

function drawing(history, wanted) {
  if (!history || history.length < 2) return [el("p", "muted empty", "Not enough trading to draw a chart for this period.")];
  const closes = history.map((d) => d.close);
  const first = history[0].time;
  const length = history.at(-1).time - first || 1;
  // Scaled from zero, so a price that barely moved looks flat.
  const max = Math.max(...closes);
  const points = history.map((d) => `${(((d.time - first) / length) * 600).toFixed(1)},${(112 - (d.close / max) * 104).toFixed(1)}`);
  const last = closes.at(-1);
  const change = (last / closes[0] - 1) * 100;
  const fromHigh = (last / Math.max(...history.map((d) => d.high ?? d.close)) - 1) * 100;
  const short = length < wanted * 86_400 * 0.9 ? " (all we have)" : "";
  const text = `${percentText(change)} over ${span(length)}${short}. Now ${Math.abs(Math.round(fromHigh))}% below the highest price in that time.`;
  const picture = svg("svg", { viewBox: "0 0 600 120", preserveAspectRatio: "none", role: "img", class: change < 0 ? "down" : "up", "aria-label": `Price chart: ${text}` });
  picture.append(svg("path", { class: "area", d: `M${points.join(" L")} L600,120 L0,120Z` }), svg("path", { class: "line", d: `M${points.join(" L")}` }));
  return [picture, el("p", "muted", text)];
}

// A card with range buttons: each range is fetched once, when first asked for.
function rangeCard({ title, className, ranges, first, url, draw }) {
  const card = el("section", `card chart ${className}`);
  const head = el("div", "chart-head");
  const tabs = el("div", "ranges");
  const body = el("div");
  const loaded = new Map([["30d", first]]);
  let current = "30d";
  const show = async (key, days) => {
    current = key;
    for (const b of tabs.children) b.setAttribute("aria-pressed", String(b.dataset.range === key));
    if (!loaded.has(key)) {
      body.replaceChildren(el("p", "muted empty", "Loading…"));
      try {
        const r = await fetch(url(key));
        const json = await r.json();
        if (!r.ok) throw new Error(json.error);
        loaded.set(key, json.history);
      } catch (e) {
        if (current === key) body.replaceChildren(el("p", "muted empty", e.message || "Couldn't load the chart."));
        return;
      }
    }
    if (current === key) body.replaceChildren(...draw(loaded.get(key), days));
  };
  for (const [key, label, days] of ranges) {
    const button = el("button", "", label);
    button.type = "button";
    button.dataset.range = key;
    button.addEventListener("click", () => show(key, days));
    tabs.append(button);
  }
  head.append(el("h3", "", title), tabs);
  card.append(head, body);
  show("30d", 30);
  return card;
}

const chart = ({ address, history }) =>
  rangeCard({ title: "Price", className: "price", ranges: RANGES, first: history, draw: drawing, url: (key) => `/api/history?t=${encodeURIComponent(address)}&range=${key}` });

const usd = (n) => {
  if (n == null) return "Unknown";
  const options = n >= 1000 ? { notation: "compact", maximumFractionDigits: 1 } : { maximumSignificantDigits: 4 };
  return `$${n.toLocaleString("en-US", options)}`;
};

function about(token) {
  const card = el("section", "card about");
  card.append(el("h3", "", `About ${token.name}`));
  if (token.description) {
    const text = el("p", "description clamp", token.description);
    card.append(text);
    if (token.description.length > 220) {
      const more = el("button", "more", "Read more");
      more.type = "button";
      more.addEventListener("click", () => {
        more.textContent = text.classList.toggle("clamp") ? "Read more" : "Show less";
      });
      card.append(more);
    }
  } else card.append(el("p", "description muted", "This token has no description. That is common for new or copied tokens."));
  const facts = el("dl", "facts");
  const value = token.marketCapUsd != null ? ["Market value", token.marketCapUsd] : ["Value of all tokens", token.fdvUsd];
  for (const [label, shown] of [
    ["Price", usd(token.priceUsd)],
    [value[0], usd(value[1])],
    ["Traded today", usd(token.volume24hUsd)],
    ["Holders", token.holders == null ? "Unknown" : token.holders.toLocaleString("en-US")],
  ]) {
    const fact = el("div");
    fact.append(el("dt", "", label), el("dd", "", shown));
    facts.append(fact);
  }
  card.append(facts);
  if (token.links.length) {
    const row = el("p", "links");
    for (const link of token.links) {
      const a = el("a", "btn", link.label);
      a.href = link.url;
      a.target = "_blank";
      a.rel = "noopener noreferrer nofollow";
      row.append(a);
    }
    card.append(row, el("p", "why", "Description and links come from the token's listing. We haven't verified them, and scammers can add fake ones."));
  } else if (token.description) card.append(el("p", "why", "The description comes from the token's listing. We haven't verified it."));
  return card;
}

function holderDrawing(trend, wanted) {
  if (!trend || trend.length < 2) return [el("p", "muted empty", "No holder history for this period.")];
  const first = trend[0];
  const last = trend.at(-1);
  const change = last.count - first.count;
  const length = last.time - first.time || 1;
  const count = Math.abs(change).toLocaleString("en-US");
  // Holder history is only recorded now and then, so allow a bigger gap before calling it short.
  const ago = `${span(length)} ago${length < wanted * 86_400 * 0.85 ? " (as far back as we have)" : ""}`;
  const text = change === 0 ? `Same number of holders as ${ago}.` : `${count} ${change > 0 ? "more" : "fewer"} holders than ${ago}.`;
  const max = Math.max(...trend.map((d) => d.count));
  const points = trend.map((d) => `${(((d.time - first.time) / length) * 600).toFixed(1)},${(56 - (d.count / max) * 50).toFixed(1)}`);
  const picture = svg("svg", { viewBox: "0 0 600 60", preserveAspectRatio: "none", role: "img", class: change < 0 ? "down" : "up", "aria-label": `Holders chart: ${text}` });
  picture.append(svg("path", { class: "area", d: `M${points.join(" L")} L600,60 L0,60Z` }), svg("path", { class: "line", d: `M${points.join(" L")}` }));
  return [picture, el("p", "muted", text)];
}

function holderCard({ address, holderTrend }) {
  if (!holderTrend || holderTrend.length < 2) return null;
  const ranges = RANGES.filter(([key]) => ["30d", "1y", "5y"].includes(key));
  return rangeCard({ title: "Holders over time", className: "holders", ranges, first: holderTrend, draw: holderDrawing, url: (key) => `/api/holders?t=${encodeURIComponent(address)}&range=${key}` });
}

function render({ token, checks, summary }) {
  const head = el("section", `card summary ${summary.warnings ? "warn" : "unknown"}`);
  const who = el("div", "who");
  if (token.image) {
    const logo = el("img");
    logo.src = token.image;
    logo.alt = "";
    logo.width = logo.height = 32;
    logo.addEventListener("error", () => logo.remove());
    who.append(logo);
  }
  who.append(el("p", "token", `${token.name} (${token.symbol})`));
  head.append(who, el("h2", "", summary.headline), el("p", "", summary.note), meter(checks), el("p", "address", token.address));
  if (token.matchedByName) head.append(el("p", "match", "Found by name. Copycat tokens exist, so make sure this address is the one you mean."));
  const list = el("ul", "checks");
  for (const c of [...checks].sort((a, b) => ORDER[a.status] - ORDER[b.status])) {
    const item = el("li", `card ${c.status}`);
    item.append(el("span", "badge", LABEL[c.status]), el("h3", "", c.title), el("p", "", c.text));
    if (c.bar) item.append(split(c.bar));
    if (c.other) {
      const link = el("a", "other", "Check that one instead");
      link.href = `/?t=${encodeURIComponent(c.other)}`;
      item.append(link);
    }
    item.append(el("p", "why", c.why));
    list.append(item);
  }
  result.replaceChildren(...[head, list, about(token), chart(token), holderCard(token)].filter(Boolean));
}

let latest = 0;
async function run(query) {
  const mine = ++latest;
  input.value = query;
  result.replaceChildren(el("p", "status", "Checking…"));
  try {
    const r = await fetch(`/api/check?t=${encodeURIComponent(query)}`);
    const body = await r.json();
    if (mine !== latest) return;
    if (!r.ok) return result.replaceChildren(el("p", "status", body.error));
    render(body);
  } catch {
    if (mine === latest) result.replaceChildren(el("p", "status", "Couldn't connect. Check your internet and try again."));
  }
}

form.addEventListener("submit", (e) => {
  e.preventDefault();
  const q = input.value.trim();
  if (!q) return;
  history.pushState(null, "", `/?t=${encodeURIComponent(q)}`);
  run(q);
});

const fromUrl = () => {
  const q = new URLSearchParams(location.search).get("t");
  if (q) run(q);
  else { latest++; input.value = ""; result.replaceChildren(); }
};
addEventListener("popstate", fromUrl);
fromUrl();
