import { test } from "node:test";
import assert from "node:assert/strict";
import { runChecks, summary } from "../checks.js";
import { coingecko } from "../coingecko.js";
import { createApp } from "../server.js";

const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const healthy = { copycats: { count: 0, bigger: null }, liquidityUsd: 5e6, oldestPoolDays: 400, honeypot: "no", mintAuthority: "no", freezeAuthority: "no", top10Pct: 20, mainPool: { buys24h: 500, sells24h: 400 } };

test("a healthy token has no warnings but is not called safe", () => {
  const s = summary(runChecks(healthy));
  assert.equal(s.warnings, 0);
  assert.match(s.note, /does not mean it is safe/);
});

test("risky values warn", () => {
  const risky = { symbol: "BONK", copycats: { count: 3, bigger: { address: BONK, volumeUsd: 9e6 } }, liquidityUsd: 4000, oldestPoolDays: 2, honeypot: "yes", mintAuthority: "yes", freezeAuthority: "yes", top10Pct: 80, mainPool: { buys24h: 50, sells24h: 200 } };
  assert.equal(summary(runChecks(risky)).warnings, 8);
});

test("missing data is never shown as fine", () => {
  const checks = runChecks({ liquidityUsd: null, oldestPoolDays: null, honeypot: "unknown", mintAuthority: "unknown", freezeAuthority: "unknown", top10Pct: null, mainPool: null });
  assert.ok(checks.every((c) => c.status === "unknown"));
});

test("the key is sent in a header, not the URL, and empty values stay unknown", async () => {
  const calls = [];
  const fetcher = async (url, opts) => {
    calls.push([url, opts.headers]);
    return { ok: true, status: 200, json: async () => ({ data: { attributes: { name: "Bonk", total_reserve_in_usd: "" } } }) };
  };
  const t = await coingecko("SECRET", fetcher).token(BONK);
  assert.equal(t.liquidityUsd, null);
  const [gecko, chain] = [true, false].map((own) => calls.filter(([url]) => url.includes("coingecko") === own));
  assert.ok(gecko.every(([url, h]) => !url.includes("SECRET") && h["x-cg-demo-api-key"] === "SECRET"));
  // The key is CoinGecko's only: it must never be sent to the Solana service.
  assert.ok(chain.length === 1 && !JSON.stringify(chain).includes("SECRET"));
});

test("a name search picks the most traded token, even if a fake claims more money in its pool", async () => {
  const FAKE = "F".repeat(40);
  const pool = (address, reserve, volume) => ({ attributes: { reserve_in_usd: reserve, volume_usd: { h24: volume } }, relationships: { base_token: { data: { id: `solana_${address}` } } } });
  const fetcher = async (url) => ({ ok: true, status: 200, json: async () => {
    if (url.includes("/search/pools")) return { data: [pool(FAKE, "9000000", "1"), pool(BONK, "9000", "800000")], included: [FAKE, BONK].map((a) => ({ id: `solana_${a}`, attributes: { symbol: "Bonk" } })) };
    return { data: { attributes: { symbol: "Bonk", volume_usd: { h24: url.includes(FAKE) ? "1" : "800000" } } } };
  } });
  const api = coingecko("k", fetcher);
  assert.equal((await api.token("bonk")).address, BONK);
  assert.equal((await api.token(FAKE)).copycats.bigger.address, BONK);
  assert.equal((await api.token(BONK)).copycats.bigger, null);
});

test("mint and freeze rights come from Solana when CoinGecko has none", async () => {
  const fetcher = async (url, opts) => ({ ok: true, status: 200, json: async () =>
    opts.method === "POST"
      ? { result: { value: { data: { parsed: { type: "mint", info: { mintAuthority: null, freezeAuthority: "SomeWallet" } } } } } }
      : { data: { attributes: { mint_authority: null, freeze_authority: null } } } });
  const t = await coingecko("k", fetcher).token(BONK);
  assert.equal(t.mintAuthority, "no");
  assert.equal(t.freezeAuthority, "yes");
});

test("answers are cached and visitors are rate limited", async (t) => {
  let calls = 0;
  const api = { token: async () => (calls++, { address: BONK, name: "Bonk", symbol: "Bonk", ...healthy }) };
  const server = createApp({ api, perMinute: 2 }).listen(0);
  t.after(() => server.close());
  const get = () => fetch(`http://localhost:${server.address().port}/api/check?t=bonk`);
  assert.equal((await get()).status, 200);
  assert.equal((await get()).status, 200);
  assert.equal((await get()).status, 429);
  assert.equal(calls, 1);
});
