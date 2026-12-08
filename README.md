# Solana Token Check by Folioscope

Paste a Solana token and see its warning signs in plain language, before you buy. No account, no wallet connection.

Live: https://solana-token-check.folioscope.tech

![Start page](screenshots/home.png)
![Result](screenshots/result.png)

## Who it's for
Someone new to crypto who was sent a token and doesn't know what "mint authority" or "liquidity" means. Each check is a plain question: Is it the real one? Can you sell it? Is it a trap? Can more be made? Can yours be frozen? Who owns it? How new is it? Are people selling?

The warnings come from fixed rules (see `checks.js`). Missing data is shown as "Couldn't check", never as fine, and no token is ever called safe.

## Run it
Needs Node 20 or later and a CoinGecko API key with onchain access. There are no dependencies to install.

```bash
cp .env.example .env
```
Put your key in `.env`, then:
```bash
node --env-file=.env server.js
```
Open http://localhost:4310. Tests: `npm test`.

## How CoinGecko API is used
The data drives every check. Onchain endpoints, network `solana`:
- `/onchain/networks/solana/tokens/{address}/info`: mint and freeze authority, honeypot flag, holder count and top-10 share
- `/onchain/networks/solana/tokens/{address}?include=top_pools`: liquidity, pool age, 24-hour buys and sells
- `/onchain/search/pools`: finding a token by name, and spotting copycats that share its symbol
- `/onchain/networks/solana/pools/{pool}/ohlcv/day`: the price chart (1 day to 5 years) for tokens not listed on CoinGecko
- `/coins/{id}/market_chart`: the price chart for listed tokens
- `/onchain/networks/solana/tokens/{address}/holders_chart`: holders over 30 days, 1 year and 5 years (as far back as the data goes)

Answers are cached for a minute, with per-visitor and daily limits. The key stays on the server.

## How Solana is used
Every check is about Solana onchain data. Mint and freeze rights are read directly from the token's account over Solana RPC (`getAccountInfo`); holders and trading pools come through CoinGecko's onchain API. Set `SOLANA_RPC_URL` to use another RPC service.

## What was built when
This checker was built from 1 December 2026 for the Long Tail hackathon. It is a standalone app. The warning rules were first written in December 2026 for the assistant in [Folioscope](https://folioscope.tech), a portfolio tracker whose code is separate.
