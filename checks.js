// Fixed rules on public data. Every check answers "warn", "ok" or "unknown" (couldn't check): missing data is never shown as fine.
const money = (n) => `$${Math.round(n).toLocaleString("en-US")}`;
const check = (id, title, status, text, why) => ({ id, title, status, text, why });
const unknown = (id, title, why) => check(id, title, "unknown", "No data is available for this one.", why);

function liquidity(t) {
  const title = "Can you sell it?";
  const why = "Liquidity is the money sitting in the token's trading pools. The less there is, the harder it is to sell at the price you see.";
  const v = t.liquidityUsd;
  if (v == null) return unknown("liquidity", title, why);
  if (v < 10_000) return check("liquidity", title, "warn", `Very little money in its trading pools (${money(v)}). It may be hard to sell.`, why);
  if (v < 100_000) return check("liquidity", title, "warn", `Not much money in its pools (${money(v)}). Selling a larger amount could move the price a lot.`, why);
  return check("liquidity", title, "ok", `${money(v)} sits in its trading pools.`, why);
}

function age(t) {
  const title = "How new is it?";
  const why = "Many scams happen in a token's first days.";
  const d = t.oldestPoolDays;
  if (d == null) return unknown("age", title, why);
  const days = `${d} day${d === 1 ? "" : "s"}`;
  if (d < 7) return check("age", title, "warn", `Very new: it has been trading for only ${days}.`, why);
  return check("age", title, "ok", `Its main pools go back at least ${days}.`, why);
}

function flag(id, title, value, bad, good, why) {
  if (value === "yes") return check(id, title, "warn", bad, why);
  if (value === "no") return check(id, title, "ok", good, why);
  return unknown(id, title, why);
}

function holders(t) {
  const title = "Who owns it?";
  const why = "If a few wallets hold most of a token, one of them selling can crash the price. Some of these wallets may be exchanges.";
  const p = t.top10Pct;
  if (p == null) return unknown("holders", title, why);
  const share = `The 10 biggest wallets hold ${Math.round(p)}%.`;
  const bar = { percent: p, left: `Top 10: ${Math.round(p)}%`, right: `Everyone else: ${Math.round(100 - p)}%` };
  return { ...check("holders", title, p >= 50 ? "warn" : "ok", share, why), bar };
}

function selling(t) {
  const title = "Are people selling?";
  const why = "Many more sells than buys can mean people are trying to get out.";
  const { buys24h: b, sells24h: s } = t.mainPool ?? {};
  if (b == null || s == null || b + s < 100) return unknown("selling", title, why);
  const counts = `${s.toLocaleString("en-US")} sells and ${b.toLocaleString("en-US")} buys in the last 24 hours.`;
  const percent = (s / (b + s)) * 100;
  const bar = { percent, left: `Sells: ${Math.round(percent)}%`, right: `Buys: ${Math.round(100 - percent)}%` };
  return { ...check("selling", title, s > b * 1.5 ? "warn" : "ok", counts, why), bar };
}

function copycat(t) {
  const title = "Is it the real one?";
  const why = "Anyone can reuse a popular token's name. Always compare the address with one from the project's own website.";
  const c = t.copycats;
  const n = c ? `${c.count} other token${c.count === 1 ? "" : "s"} we found use${c.count === 1 ? "s" : ""} this symbol.` : "";
  if (t.listed) return check("copycat", title, "ok", `This address is listed on CoinGecko. ${n}`.trim(), why);
  if (!c) return unknown("copycat", title, why);
  if (c.bigger) return { ...check("copycat", title, "warn", `Possible copycat: another token called ${t.symbol} is traded far more (${money(c.bigger.volumeUsd)} today), and this one isn't listed on CoinGecko.`, why), other: c.bigger.address };
  if (c.count) return check("copycat", title, "unknown", `Not listed on CoinGecko. ${n} Make sure this is the address you mean.`, why);
  return check("copycat", title, "ok", "We found no other token using this symbol.", why);
}

export const runChecks = (t) => [
  copycat(t),
  liquidity(t),
  flag("honeypot", "Is it a trap?", t.honeypot, "Flagged as a honeypot: you may be able to buy but not sell.", "Not flagged as a honeypot.", "A honeypot is a token built so that buyers can't sell."),
  flag("mint", "Can more be made?", t.mintAuthority, "The creator can still make more, which could shrink what yours is worth.", "No more can be made.", "Solana calls this the mint authority."),
  flag("freeze", "Can yours be frozen?", t.freezeAuthority, "The creator can freeze wallets, which could stop you selling.", "The creator can't freeze your tokens.", "Solana calls this the freeze authority."),
  holders(t),
  age(t),
  selling(t),
];

export function summary(checks) {
  const count = (s) => checks.filter((c) => c.status === s).length;
  const warn = count("warn");
  const missing = count("unknown");
  const headline = warn ? `${warn} warning sign${warn === 1 ? "" : "s"}` : "No warning signs found";
  const note = (warn ? "Read these before you buy. " : "That does not mean it is safe. ") + (missing ? `${missing} check${missing === 1 ? "" : "s"} couldn't be done.` : "");
  return { warnings: warn, unknown: missing, headline, note: note.trim() };
}
