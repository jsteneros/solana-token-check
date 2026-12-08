// Read-only calls to CoinGecko's onchain API for Solana. The key goes in a header, never the URL.
const API = "https://pro-api.coingecko.com/api/v3";
const BASE = `${API}/onchain`;
// Chart ranges: how many days, and how to ask for them from a pool.
export const RANGES = {
  "1d": { days: 1, timeframe: "minute", aggregate: 15, limit: 96 },
  "5d": { days: 5, timeframe: "hour", aggregate: 1, limit: 120 },
  "30d": { days: 30, timeframe: "day", aggregate: 1, limit: 30 },
  "1y": { days: 365, timeframe: "day", aggregate: 1, limit: 365 },
  "5y": { days: 1825, timeframe: "day", aggregate: 1, limit: 1000 },
};
const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export const isSolanaAddress = (s) => ADDRESS.test(s);

const num = (v) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const tri = (v) => (v === "yes" || v === "no" ? v : "unknown");

// Text and links come from the token's own listing, so only plain text and https links get through.
const plain = (s) => String(s ?? "").replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim().slice(0, 2000);
function links(a) {
  const out = [];
  const site = Array.isArray(a.websites) ? String(a.websites[0] ?? "") : "";
  if (URL.canParse(site) && new URL(site).protocol === "https:") out.push({ label: new URL(site).hostname.replace(/^www\./, ""), url: new URL(site).href });
  const handle = String(a.twitter_handle ?? "");
  if (/^\w{1,15}$/.test(handle)) out.push({ label: `@${handle} on X`, url: `https://x.com/${handle}` });
  return out;
}

const RPC = "https://api.mainnet-beta.solana.com";

export function coingecko(apiKey, fetcher = fetch, rpcUrl = process.env.SOLANA_RPC_URL || RPC) {
  // Who may mint or freeze is written in the token's own account on Solana, so read it there.
  async function rights(address) {
    const r = await fetcher(rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getAccountInfo", params: [address, { encoding: "jsonParsed" }] }),
      signal: AbortSignal.timeout(8_000),
    });
    if (!r.ok) return null;
    const parsed = (await r.json())?.result?.value?.data?.parsed;
    if (parsed?.type !== "mint" || !parsed.info) return null;
    const held = (key) => (parsed.info[key] === null ? "no" : typeof parsed.info[key] === "string" ? "yes" : "unknown");
    return { mint: held("mintAuthority"), freeze: held("freezeAuthority") };
  }

  async function get(path, base = BASE) {
    const r = await fetcher(`${base}${path}`, { headers: { "x-cg-pro-api-key": apiKey }, signal: AbortSignal.timeout(10_000) });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`CoinGecko answered ${r.status}`);
    return r.json();
  }

  // Tokens found by a search, with their 24-hour trading added up. Pool "liquidity" is not used to compare: it is easy to fake.
  // Only the first page of pools is searched.
  async function search(query) {
    const r = await get(`/search/pools?query=${encodeURIComponent(query)}&network=solana&include=base_token&page=1`);
    if (!Array.isArray(r?.data)) return null;
    const symbols = new Map((r.included ?? []).map((t) => [t.id, t.attributes?.symbol]));
    const found = new Map();
    for (const p of r.data) {
      const id = p.relationships?.base_token?.data?.id;
      if (!id) continue;
      const address = id.replace("solana_", "");
      const token = found.get(address) ?? { address, symbol: String(symbols.get(id) ?? ""), volumeUsd: 0 };
      token.volumeUsd += num(p.attributes?.volume_usd?.h24) ?? 0;
      found.set(address, token);
    }
    return [...found.values()];
  }

  const sameSymbol = (a, b) => a.toLowerCase() === b.toLowerCase();
  const biggest = (list) => [...list].sort((a, b) => b.volumeUsd - a.volumeUsd)[0];

  // By name: among tokens with exactly that symbol, take the most traded one.
  async function resolve(query) {
    if (isSolanaAddress(query)) return query;
    const found = (await search(query)) ?? [];
    const exact = found.filter((t) => sameSymbol(t.symbol, query));
    return (exact.length ? biggest(exact) : found[0])?.address ?? null;
  }

  async function copycats(symbol, address, volumeUsd) {
    if (!symbol) return null;
    const found = await search(symbol);
    if (!found) return null;
    const others = found.filter((t) => t.address !== address && sameSymbol(t.symbol, symbol));
    const top = biggest(others);
    return { count: others.length, bigger: top && volumeUsd != null && top.volumeUsd >= 10_000 && top.volumeUsd > volumeUsd ? top : null };
  }

  // Closing prices in US dollars. A listed coin has its whole market history; others only what their main pool has seen.
  async function history({ coinId, pool, address }, range = "30d") {
    const { days, timeframe, aggregate, limit } = RANGES[range];
    if (coinId) {
      const r = await get(`/coins/${encodeURIComponent(coinId)}/market_chart?vs_currency=usd&days=${days}`, API);
      return (r?.prices ?? [])
        .map(([ms, price]) => ({ time: Math.floor(ms / 1000), high: price, close: price }))
        .filter((d) => d.close > 0);
    }
    if (!pool) return [];
    const r = await get(`/networks/solana/pools/${encodeURIComponent(pool)}/ohlcv/${timeframe}?aggregate=${aggregate}&limit=${limit}&token=${encodeURIComponent(address)}`);
    const from = Date.now() / 1000 - days * 86_400;
    return (r?.data?.attributes?.ohlcv_list ?? [])
      .map((row) => ({ time: num(row[0]), high: num(row[2]), close: num(row[4]) }))
      .filter((d) => d.time >= from && d.close > 0)
      .sort((a, b) => a.time - b.time);
  }

  // The API only offers 30 days or everything, so longer ranges are cut from everything.
  async function holderTrend(address, range = "30d") {
    const r = await get(`/networks/solana/tokens/${encodeURIComponent(address)}/holders_chart?days=${range === "30d" ? 30 : "max"}`);
    const from = range === "30d" ? 0 : Date.now() / 1000 - RANGES[range].days * 86_400;
    return (r?.data?.attributes?.token_holders_list ?? [])
      .map(([when, count]) => ({ time: Math.floor(Date.parse(when) / 1000), count: num(count) }))
      .filter((d) => d.time >= from && d.count > 0)
      .sort((a, b) => a.time - b.time);
  }

  return {
    holderTrend,
    history,
    async token(query) {
      const address = await resolve(query);
      if (!address) return null;
      const path = `/networks/solana/tokens/${encodeURIComponent(address)}`;
      const [info, market] = await Promise.all([get(`${path}/info`), get(`${path}?include=top_pools`)]);
      if (!info || !market) return null;
      const a = info.data.attributes;
      const m = market.data.attributes;
      const pools = (market.included ?? []).filter((p) => p.attributes).slice(0, 3).map((p) => ({
        address: p.attributes.address ?? null,
        name: String(p.attributes.name ?? ""),
        createdAt: p.attributes.pool_created_at ?? null,
        buys24h: num(p.attributes.transactions?.h24?.buys),
        sells24h: num(p.attributes.transactions?.h24?.sells),
      }));
      const created = pools.map((p) => Date.parse(p.createdAt)).filter(Number.isFinite);
      const symbol = String(a.symbol ?? m.symbol ?? "");
      const liquidityUsd = num(m.total_reserve_in_usd);
      // Extras: if either fails, the rest of the check still shows.
      const source = { coinId: a.coingecko_coin_id ?? m.coingecko_coin_id ?? null, pool: pools[0]?.address ?? null, address };
      const [copies, prices, trend, chain] = await Promise.all([
        copycats(symbol, address, num(m.volume_usd?.h24)).catch(() => null),
        history(source).catch(() => []),
        holderTrend(address).catch(() => []),
        rights(address).catch(() => null),
      ]);
      const image = String(a.image_url ?? "");
      return {
        copycats: copies,
        listed: Boolean(source.coinId),
        history: prices,
        holderTrend: trend,
        description: plain(a.description),
        links: links(a),
        marketCapUsd: num(m.market_cap_usd),
        fdvUsd: num(m.fdv_usd),
        source,
        image: image.startsWith("https://") ? image : null,
        address,
        matchedByName: !isSolanaAddress(query),
        name: String(a.name ?? m.name ?? ""),
        symbol,
        priceUsd: num(m.price_usd),
        liquidityUsd,
        volume24hUsd: num(m.volume_usd?.h24),
        holders: num(a.holders?.count),
        top10Pct: num(a.holders?.distribution_percentage?.top_10),
        mintAuthority: chain && chain.mint !== "unknown" ? chain.mint : tri(a.mint_authority),
        freezeAuthority: chain && chain.freeze !== "unknown" ? chain.freeze : tri(a.freeze_authority),
        honeypot: tri(a.is_honeypot),
        mainPool: pools[0] ?? null,
        oldestPoolDays: created.length ? Math.max(0, Math.floor((Date.now() - Math.min(...created)) / 86_400_000)) : null,
      };
    },
  };
}
