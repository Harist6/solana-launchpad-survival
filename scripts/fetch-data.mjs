// scripts/fetch-data.mjs
// Build-time dataset fetcher for "Solana Launchpad Survival".
// Two source paths, one output schema (public/data/dataset.json):
//   - Interim (no key): CoinGecko public API (keyless) + CoinGecko onchain data
//     via the GeckoTerminal public API (same onchain dataset, keyless).
//   - Canonical (COINGECKO_API_KEY set): CoinGecko Pro API onchain megafilter,
//     which can query pools by creation-time window per DEX.
// The API key is ONLY ever sent as an HTTP header. It is never written to any
// file, never baked into the dataset, never bundled into the app.
// Usage:
//   node scripts/fetch-data.mjs            # interim dataset (no key needed)
//   COINGECKO_API_KEY=xxx node scripts/fetch-data.mjs   # canonical megafilter dataset
import { writeFileSync, mkdirSync } from 'node:fs';

const GT = 'https://api.geckoterminal.com/api/v2';
const CG = 'https://api.coingecko.com/api/v3';
const CG_PRO = 'https://pro-api.coingecko.com/api/v3';
const KEY = process.env.COINGECKO_API_KEY || '';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

// Survival thresholds (documented in the app's Methodology view).
const T = { aliveReserveUsd: 1000, aliveVolumeH24Usd: 100, zombieReserveUsd: 100 };
function statusOf(reserveUsd, volumeH24Usd) {
  if (reserveUsd >= T.aliveReserveUsd && volumeH24Usd >= T.aliveVolumeH24Usd) return 'alive';
  if (reserveUsd >= T.zombieReserveUsd) return 'zombie';
  return 'dead';
}

async function fetchJson(url, { headers = {}, tries = 5 } = {}) {
  let delay = 2000;
  for (let i = 0; i < tries; i++) {
    const r = await fetch(url, { headers: { Accept: 'application/json', ...headers } });
    if (r.ok) return r.json();
    // 429 = rate limit; 401 from the public GeckoTerminal API is also a
    // transient limit response in practice; 5xx = server error. Retry all.
    if (r.status === 429 || r.status === 401 || r.status >= 500) {
      console.log(`  retry ${r.status} ${url.slice(0, 90)} in ${delay}ms`);
      await sleep(delay);
      delay = Math.min(delay * 2.5, 30000);
      continue;
    }
    throw new Error(`HTTP ${r.status} for ${url}`);
  }
  throw new Error(`failed after ${tries} tries: ${url}`);
}

// Gentle rate limiting: GeckoTerminal public ~30/min, CoinGecko keyless is strict.
let lastGt = 0;
let lastCg = 0;
async function gtGet(path) {
  const wait = 3500 - (Date.now() - lastGt);
  if (wait > 0) await sleep(wait);
  lastGt = Date.now();
  return fetchJson(GT + path);
}
async function cgGet(path) {
  const wait = 3000 - (Date.now() - lastCg);
  if (wait > 0) await sleep(wait);
  lastCg = Date.now();
  return fetchJson(CG + path);
}
async function cgProGet(path) {
  const wait = 300 - (Date.now() - lastCg);
  if (wait > 0) await sleep(wait);
  lastCg = Date.now();
  return fetchJson(CG_PRO + path, { headers: { 'x-cg-pro-api-key': KEY } });
}

function median(xs) {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
function mean(xs) {
  if (!xs.length) return 0;
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}
function tokenLookup(included = []) {
  const map = {};
  for (const it of included) {
    if (it.type === 'token') map[it.id] = it.attributes || {};
  }
  return map;
}
// GeckoTerminal / CoinGecko onchain pool shape -> internal pool record.
function normalizePool(item, tokens) {
  const a = item.attributes || {};
  const rel = item.relationships || {};
  const baseId = rel.base_token?.data?.id || '';
  const quoteId = rel.quote_token?.data?.id || '';
  const base = tokens[baseId] || {};
  const quote = tokens[quoteId] || {};
  const reserveUsd = num(a.reserve_in_usd);
  const volumeH24 = num(a.volume_usd?.h24);
  return {
    poolAddress: a.address || '',
    tokenAddress: base.address || baseId.replace(/^solana_/, ''),
    name: base.name || a.name || '',
    symbol: base.symbol || '',
    image: base.image_url || '',
    dex: rel.dex?.data?.id || '',
    quoteSymbol: quote.symbol || '',
    createdAt: a.pool_created_at || '',
    reserveUsd,
    volumeH24,
    priceUsd: num(a.base_token_price_usd),
    priceChangeH24: num(a.price_change_percentage?.h24),
    fdvUsd: num(a.fdv_usd),
    marketCapUsd: num(a.market_cap_usd),
    txnsH24: num(a.transactions?.h24?.buys) + num(a.transactions?.h24?.sells),
    buysH24: num(a.transactions?.h24?.buys),
    sellsH24: num(a.transactions?.h24?.sells),
    status: statusOf(reserveUsd, volumeH24),
  };
}

// ---- Interim path: GeckoTerminal new pools (newest first) -----------------
// Pages drift while new pools are created (new items shift page boundaries),
// so dedupe by pool address and stop on a unique-pool target, not page count.
async function fetchNewPools(maxPages = 15, targetUnique = 300) {
  const pools = [];
  const seen = new Set();
  for (let page = 1; page <= maxPages; page++) {
    let j;
    try {
      j = await gtGet(`/networks/solana/new_pools?include=base_token,quote_token,dex&page=${page}`);
    } catch (e) {
      console.log(`  new_pools page ${page} failed (${e.message}); keeping ${pools.length} pools collected so far`);
      break;
    }
    const items = j.data || [];
    if (!items.length) break;
    const tokens = tokenLookup(j.included);
    let added = 0;
    for (const it of items) {
      const p = normalizePool(it, tokens);
      if (!p.poolAddress || seen.has(p.poolAddress)) continue;
      seen.add(p.poolAddress);
      pools.push(p);
      added += 1;
    }
    console.log(`  new_pools page ${page}: ${items.length} rows, +${added} new (total ${pools.length})`);
    if (pools.length >= targetUnique) break;
  }
  return pools;
}

// ---- Survivors: top Solana-ecosystem tokens + first-pool age ---------------
async function fetchSurvivors(topN = 80) {
  const markets = await cgGet(
    '/coins/markets?vs_currency=usd&category=solana-ecosystem&order=market_cap_desc&per_page=250&page=1&price_change_percentage=24h,7d,30d'
  );
  console.log(`  coins/markets solana-ecosystem: ${markets.length} tokens`);
  // Mint addresses: one big /coins/list call beats 250 per-coin calls.
  let mintById = {};
  try {
    const list = await cgGet('/coins/list?include_platform=true');
    for (const c of list) {
      const m = c.platforms && c.platforms.solana;
      if (m) mintById[c.id] = m;
    }
    console.log(`  coins/list: ${Object.keys(mintById).length} coins with a Solana mint`);
  } catch (e) {
    console.log(`  coins/list failed (${e.message}); age lookup will be skipped for tokens without a mint`);
  }
  const survivors = [];
  const candidates = markets.filter((m) => mintById[m.id]).slice(0, topN);
  console.log(`  age lookup for ${candidates.length} top tokens (first pool via GeckoTerminal)`);
  for (const m of candidates) {
    const mint = mintById[m.id];
    let firstPoolAt = '';
    let firstDex = '';
    let bestPool = '';
    let bestReserve = -1;
    try {
      const pj = await gtGet(`/networks/solana/tokens/${mint}/pools?include=base_token,dex&page=1`);
      for (const p of pj.data || []) {
        const ca = p.attributes?.pool_created_at || '';
        if (ca && (!firstPoolAt || ca < firstPoolAt)) {
          firstPoolAt = ca;
          firstDex = p.relationships?.dex?.data?.id || '';
        }
        const res = num(p.attributes?.reserve_in_usd);
        if (res > bestReserve) {
          bestReserve = res;
          bestPool = p.attributes?.address || '';
        }
      }
    } catch (e) {
      console.log(`  token pools failed for ${m.id}: ${e.message}`);
    }
    const ageDays = firstPoolAt ? (Date.now() - Date.parse(firstPoolAt)) / 86400000 : null;
    survivors.push({
      coinId: m.id,
      name: m.name,
      symbol: (m.symbol || '').toUpperCase(),
      image: m.image || '',
      mint,
      price: num(m.current_price),
      marketCap: num(m.market_cap),
      volume24h: num(m.total_volume),
      change24h: num(m.price_change_percentage_24h),
      change7d: num(m.price_change_percentage_7d_in_currency),
      change30d: num(m.price_change_percentage_30d_in_currency),
      rank: num(m.market_cap_rank),
      firstPoolCreatedAt: firstPoolAt,
      ageDays: ageDays == null ? null : Math.round(ageDays * 10) / 10,
      dex: firstDex,
      poolAddress: bestPool,
      status: 'alive',
    });
  }
  return { markets, survivors };
}

// ---- OHLCV (daily) for featured survivor pools ---------------------------
async function fetchOhlcv(poolAddress, days = 30) {
  const j = await gtGet(`/networks/solana/pools/${poolAddress}/ohlcv/day?aggregate=1&limit=${days}`);
  const list = j?.data?.attributes?.ohlcv_list || [];
  return list.map(([t, o, h, l, c, v]) => ({
    t: t * 1000,
    o: num(o),
    h: num(h),
    l: num(l),
    c: num(c),
    v: num(v),
  }));
}

// ---- Canonical path: CoinGecko Pro onchain megafilter ----------------------
// Windows are [ageDaysLo, ageDaysHi]; pools are collected newest-first and the
// loop stops once pool_created_at falls below the window (sorted desc).
async function fetchMegafilterCohorts() {
  const windows = [
    { id: 'd1', label: '1 day', lo: 0, hi: 1 },
    { id: 'd7', label: '7 days', lo: 6, hi: 8 },
    { id: 'd30', label: '30 days', lo: 29, hi: 31 },
  ];
  const now = Date.now();
  const cohorts = [];
  for (const w of windows) {
    const start = new Date(now - w.hi * 86400000).toISOString();
    const end = new Date(now - w.lo * 86400000).toISOString();
    const pools = [];
    const seen = new Set();
    for (let page = 1; page <= 300; page++) {
      const j = await cgProGet(`/onchain/pools/megafilter?networks=solana&sort=pool_created_at_desc&include=base_token,quote_token,dex&pool_created_hour_min=${w.lo * 24}&pool_created_hour_max=${w.hi * 24}&page=${page}`);
      const items = j.data || [];
      if (!items.length) break;
      const tokens = tokenLookup(j.included);
      let below = false;
      for (const it of items) {
        const ca = it.attributes?.pool_created_at || '';
        if (!ca) continue;
        if (ca < start) {
          below = true;
          break;
        }
        if (ca > end) continue;
        const p = normalizePool(it, tokens);
        if (!p.poolAddress || seen.has(p.poolAddress)) continue;
        seen.add(p.poolAddress);
        pools.push(p);
        if (pools.length >= 500) break;
      }
      if (below || pools.length >= 500) break;
      if (page % 10 === 0) console.log(`  megafilter ${w.label} page ${page}: collected ${pools.length}`);
    }
    console.log(`  megafilter ${w.label}: ${pools.length} pools in window ${start} .. ${end}`);
    cohorts.push({ id: w.id, label: w.label, ageDays: (w.lo + w.hi) / 2, pools });
  }
  return cohorts;
}

// ---- Aggregation ----------------------------------------------------------
function summarizeCohort(id, label, pools) {
  const alive = pools.filter((p) => p.status === 'alive').length;
  const zombie = pools.filter((p) => p.status === 'zombie').length;
  const dead = pools.filter((p) => p.status === 'dead').length;
  const ages = pools
    .map((p) => (Date.now() - Date.parse(p.createdAt)) / 86400000)
    .filter((a) => Number.isFinite(a));
  const byDexMap = {};
  for (const p of pools) {
    const d = p.dex || 'unknown';
    byDexMap[d] = byDexMap[d] || { dex: d, launched: 0, alive: 0, zombie: 0, dead: 0, reserves: [] };
    byDexMap[d].launched += 1;
    byDexMap[d][p.status] += 1;
    byDexMap[d].reserves.push(p.reserveUsd);
  }
  const byDex = Object.values(byDexMap)
    .map((d) => ({ ...d, medianReserveUsd: Math.round(median(d.reserves)), reserves: undefined }))
    .sort((a, b) => b.launched - a.launched);
  return {
    id,
    label,
    launched: pools.length,
    alive,
    zombie,
    dead,
    survivalPct: pools.length ? Math.round((alive / pools.length) * 1000) / 10 : 0,
    medianReserveUsd: Math.round(median(pools.map((p) => p.reserveUsd))),
    medianVolumeH24Usd: Math.round(median(pools.map((p) => p.volumeH24))),
    medianAgeDays: ages.length ? Math.round(median(ages) * 100) / 100 : null,
    byDex,
    pools,
  };
}

const AGE_BANDS = [
  { id: 'b0', label: '0–1d', lo: 0, hi: 1 },
  { id: 'b1', label: '2–7d', lo: 1, hi: 7 },
  { id: 'b2', label: '8–30d', lo: 7, hi: 30 },
  { id: 'b3', label: '31–90d', lo: 30, hi: 90 },
  { id: 'b4', label: '91–365d', lo: 90, hi: 365 },
  { id: 'b5', label: '1y+', lo: 365, hi: Infinity },
];
function ageBands(survivors) {
  return AGE_BANDS.map((b) => {
    const inBand = survivors.filter((s) => s.ageDays != null && s.ageDays > b.lo && s.ageDays <= b.hi);
    return {
      id: b.id,
      label: b.label,
      count: inBand.length,
      medianMarketCap: Math.round(median(inBand.map((s) => s.marketCap))),
      medianVolume24h: Math.round(median(inBand.map((s) => s.volume24h))),
      medianChange30d: inBand.length ? Math.round(median(inBand.map((s) => s.change30d)) * 10) / 10 : 0,
    };
  });
}

// ---- Main -----------------------------------------------------------------
async function main() {
  const startedAt = new Date().toISOString();
  console.log(`fetch started ${startedAt} — mode: ${KEY ? 'CANONICAL (CoinGecko Pro megafilter)' : 'INTERIM (GeckoTerminal public + CoinGecko keyless)'}`);
  let launchCohorts;
  let cohortNote;
  if (KEY) {
    const cohorts = await fetchMegafilterCohorts();
    launchCohorts = cohorts.map((c) => summarizeCohort(c.id, c.label, c.pools));
    cohortNote =
      'Cohorts are the newest 500 pools created in each window (500-pool cap), status measured now. Survival = reserve ≥ $1,000 and 24h volume ≥ $100.';
  } else {
    let pools = [];
    try {
      pools = await fetchNewPools();
    } catch (e) {
      console.log(`new-pools stage failed (${e.message}); continuing with ${pools.length} pools`);
    }
    const created = pools.map((p) => p.createdAt).filter(Boolean).sort();
    const windowLabel = created.length
      ? `Launched ${created[0].slice(0, 16).replace('T', ' ')} → ${created[created.length - 1].slice(0, 16).replace('T', ' ')} UTC`
      : 'No pools fetched';
    launchCohorts = [summarizeCohort('recent', windowLabel, pools)];
    cohortNote =
      'Interim cohort: the newest Solana pools (GeckoTerminal public API). True 1/7/30-day cohort survival rates are computed from the CoinGecko onchain megafilter once the Analyst key is available — the fetcher already supports it (COINGECKO_API_KEY).';
  }

  let markets = [];
  let survivors = [];
  try {
    ({ markets, survivors } = await fetchSurvivors(80));
  } catch (e) {
    console.log(`survivors stage failed (${e.message}); continuing with ${survivors.length} survivors`);
  }

  let solPrice = null;
  try {
    const sp = await cgGet('/simple/price?ids=solana&vs_currencies=usd&include_24hr_change=true');
    solPrice = { usd: num(sp?.solana?.usd), change24h: num(sp?.solana?.usd_24h_change) };
  } catch (e) {
    console.log('SOL price fetch failed:', e.message);
  }

  // OHLCV for the top 10 survivors with a pool.
  const featuredOhlcv = {};
  const topWithPool = survivors.filter((s) => s.poolAddress).slice(0, 10);
  for (const s of topWithPool) {
    try {
      const bars = await fetchOhlcv(s.poolAddress, 30);
      if (bars.length) featuredOhlcv[s.mint] = { pool: s.poolAddress, name: s.name, symbol: s.symbol, bars };
      console.log(`  ohlcv ${s.symbol}: ${bars.length} daily bars`);
    } catch (e) {
      console.log(`  ohlcv failed for ${s.symbol}: ${e.message}`);
    }
  }

  const survivalCurve = launchCohorts
    .filter((c) => c.medianAgeDays != null)
    .map((c) => ({ ageDays: c.medianAgeDays, survivalPct: c.survivalPct, launched: c.launched, alive: c.alive }))
    .sort((a, b) => a.ageDays - b.ageDays);

  const dataset = {
    meta: {
      generatedAt: startedAt,
      dataMode: KEY ? 'canonical' : 'interim',
      solPriceUsd: solPrice?.usd ?? null,
      solChange24h: solPrice?.change24h ?? null,
      sources: KEY
        ? [
            'CoinGecko API (Pro): /onchain/pools/megafilter?networks=solana',
            'CoinGecko API: /coins/markets (category=solana-ecosystem)',
            'CoinGecko API: /simple/price',
            'CoinGecko onchain data via GeckoTerminal public API: /networks/solana/tokens/{address}/pools, /pools/{address}/ohlcv',
          ]
        : [
            'CoinGecko API: /coins/markets (category=solana-ecosystem)',
            'CoinGecko API: /simple/price',
            'CoinGecko onchain data via GeckoTerminal public API: /networks/solana/new_pools, /networks/solana/tokens/{address}/pools, /pools/{address}/ohlcv',
          ],
      thresholds: T,
      cohortNote,
      hasFullCohorts: !!KEY,
    },
    launchCohorts,
    survivalCurve,
    survivorAgeBands: ageBands(survivors),
    survivors,
    topMarkets: markets.slice(0, 50).map((m) => ({
      coinId: m.id,
      name: m.name,
      symbol: (m.symbol || '').toUpperCase(),
      image: m.image || '',
      price: num(m.current_price),
      marketCap: num(m.market_cap),
      volume24h: num(m.total_volume),
      change24h: num(m.price_change_percentage_24h),
      change7d: num(m.price_change_percentage_7d_in_currency),
      change30d: num(m.price_change_percentage_30d_in_currency),
      rank: num(m.market_cap_rank),
    })),
    featuredOhlcv,
  };

  const totalPools = launchCohorts.reduce((a, c) => a + c.launched, 0);
  if (totalPools === 0 && survivors.length === 0) {
    console.error('FETCH FAILED: no pools and no survivors collected — refusing to write an empty dataset');
    process.exit(1);
  }

  mkdirSync('public/data', { recursive: true });
  writeFileSync('public/data/dataset.json', JSON.stringify(dataset, null, 2));
  console.log('--- SUMMARY ---');
  console.log(`mode: ${dataset.meta.dataMode}`);
  for (const c of launchCohorts) {
    console.log(`cohort ${c.id} (${c.label}): launched=${c.launched} alive=${c.alive} zombie=${c.zombie} dead=${c.dead} survival=${c.survivalPct}% medianReserve=$${c.medianReserveUsd} medianVol24h=$${c.medianVolumeH24Usd}`);
  }
  console.log(`survivors with age: ${survivors.filter((s) => s.ageDays != null).length}/${survivors.length}`);
  console.log(`featured OHLCV series: ${Object.keys(featuredOhlcv).length}`);
  console.log('wrote public/data/dataset.json');
}

main().catch((e) => {
  console.error('FETCH FAILED:', e);
  process.exit(1);
});
