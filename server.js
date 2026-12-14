import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { coingecko, isSolanaAddress, RANGES } from "./coingecko.js";
import { runChecks, summary } from "./checks.js";

const TYPES = { html: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", css: "text/css; charset=utf-8", txt: "text/plain; charset=utf-8", xml: "application/xml; charset=utf-8", png: "image/png", ico: "image/x-icon", svg: "image/svg+xml" };
// Only these files are served.
const FILES = Object.fromEntries([
  "index.html", "app.js", "theme.js", "style.css", "robots.txt", "sitemap.xml", "og.png", "icon.png", "apple-icon.png", "favicon.ico", "logo-on-dark.png", "logo-on-light.png", "coingecko-on-dark.svg", "coingecko-on-light.svg",
].map((f) => [f === "index.html" ? "/" : `/${f}`, f]));
const HEADERS = {
  "content-security-policy": "default-src 'self'; img-src 'self' https:; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};

export function createApp({ api, dailyCap = 2000, perMinute = 10, now = Date.now }) {
  const cache = new Map(); // query -> { at, body }
  const visitors = new Map(); // ip -> timestamps
  const sources = new Map(); // token address -> where its prices come from
  let day = "";
  let used = 0;

  const send = (res, status, body, type) => {
    res.writeHead(status, { ...HEADERS, "content-type": type ?? "application/json; charset=utf-8" });
    res.end(type ? body : JSON.stringify(body));
  };

  const ipOf = (req) => String(req.headers["x-forwarded-for"] ?? req.socket.remoteAddress).split(",")[0].trim();
  // Counts one lot of API work against today's limit.
  function spend() {
    const today = new Date(now()).toISOString().slice(0, 10);
    if (today !== day) [day, used] = [today, 0];
    return used++ < dailyCap;
  }

  async function history(req, res, kind, address, range) {
    if (!isSolanaAddress(address) || !Object.hasOwn(RANGES, range)) return send(res, 400, { error: "Unknown token or range." });
    // Only tokens that were just checked, so this can't be used to fetch anything else.
    const source = sources.get(address);
    if (!source) return send(res, 404, { error: "Check the token again to see its chart." });
    if (tooMany(`chart ${ipOf(req)}`, perMinute * 3)) return send(res, 429, { error: "Wait a minute and try again." });
    const key = `${kind} ${address} ${range}`;
    const hit = cache.get(key);
    if (hit && now() - hit.at < 60_000) return send(res, 200, hit.body);
    if (!spend()) return send(res, 503, { error: "We've reached today's limit. Please come back tomorrow." });
    try {
      const body = { history: kind === "holders" ? await api.holderTrend(address, range) : await api.history(source, range) };
      cache.set(key, { at: now(), body });
      send(res, 200, body);
    } catch (e) {
      console.error(e.message);
      send(res, 502, { error: "The data service didn't answer. Try again in a moment." });
    }
  }

  function tooMany(ip, max = perMinute) {
    const t = now();
    if (visitors.size > 5000) visitors.clear();
    const recent = (visitors.get(ip) ?? []).filter((x) => t - x < 60_000);
    recent.push(t);
    visitors.set(ip, recent);
    return recent.length > max;
  }

  async function check(req, res, raw) {
    const q = raw.trim();
    if (!q || q.length > 60) return send(res, 400, { error: "Paste a Solana token address, or type a token's name." });
    if (tooMany(ipOf(req))) return send(res, 429, { error: "That's a lot of checks. Wait a minute and try again." });
    // Addresses are case-sensitive; names are not.
    const key = q.length >= 32 ? q : q.toLowerCase();
    const hit = cache.get(key);
    if (hit && now() - hit.at < 60_000) return send(res, 200, hit.body);
    if (!spend()) return send(res, 503, { error: "We've reached today's limit of checks. Please come back tomorrow." });
    try {
      const token = await api.token(q);
      if (!token) return send(res, 404, { error: "We couldn't find that token on Solana. Try pasting its address." });
      const { source, ...shown } = token;
      if (sources.size > 2000) sources.clear();
      if (source) sources.set(token.address, source);
      const checks = runChecks(token);
      const body = { token: shown, checks, summary: summary(checks), checkedAt: new Date(now()).toISOString() };
      if (cache.size > 500) cache.clear();
      cache.set(key, { at: now(), body });
      send(res, 200, body);
    } catch (e) {
      console.error(e.message);
      send(res, 502, { error: "The data service didn't answer. Try again in a moment." });
    }
  }

  return createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    if (req.method !== "GET") return send(res, 405, { error: "Not allowed" });
    if (url.pathname === "/api/check") return check(req, res, url.searchParams.get("t") ?? "");
    if (url.pathname === "/api/history" || url.pathname === "/api/holders") return history(req, res, url.pathname.slice(5), url.searchParams.get("t") ?? "", url.searchParams.get("range") ?? "");
    if (url.pathname === "/health") return send(res, 200, { ok: true });
    const file = FILES[url.pathname];
    if (!file) return send(res, 404, { error: "Not found" });
    send(res, 200, await readFile(new URL(`./public/${file}`, import.meta.url)), TYPES[file.split(".").pop()]);
  });
}

export function start() {
  const key = process.env.COINGECKO_PRO_API_KEY;
  if (!key) throw new Error("Set COINGECKO_PRO_API_KEY (see .env.example)");
  const port = Number(process.env.PORT) || 4310;
  createApp({ api: coingecko(key), dailyCap: Number(process.env.DAILY_CAP) || 2000 })
    .listen(port, () => console.log(`Token check on http://localhost:${port}`));
}

if (import.meta.url === `file://${process.argv[1]}`) start();
