// Types for the build-time dataset (public/data/dataset.json) + live price fetch.
export type Status = 'alive' | 'zombie' | 'dead';

export interface Pool {
  poolAddress: string;
  tokenAddress: string;
  name: string;
  symbol: string;
  image: string;
  dex: string;
  quoteSymbol: string;
  createdAt: string;
  reserveUsd: number;
  volumeH24: number;
  priceUsd: number;
  priceChangeH24: number;
  fdvUsd: number;
  marketCapUsd: number;
  txnsH24: number;
  buysH24: number;
  sellsH24: number;
  status: Status;
}

export interface DexSummary {
  dex: string;
  launched: number;
  alive: number;
  zombie: number;
  dead: number;
  medianReserveUsd: number;
}

export interface Cohort {
  id: string;
  label: string;
  launched: number;
  alive: number;
  zombie: number;
  dead: number;
  survivalPct: number;
  medianReserveUsd: number;
  medianVolumeH24Usd: number;
  medianAgeDays: number | null;
  byDex: DexSummary[];
  pools: Pool[];
}

export interface Survivor {
  coinId: string;
  name: string;
  symbol: string;
  image: string;
  mint: string;
  price: number;
  marketCap: number;
  volume24h: number;
  change24h: number;
  change7d: number;
  change30d: number;
  rank: number;
  firstPoolCreatedAt: string;
  ageDays: number | null;
  dex: string;
  poolAddress: string;
  status: Status;
}

export interface AgeBand {
  id: string;
  label: string;
  count: number;
  medianMarketCap: number;
  medianVolume24h: number;
  medianChange30d: number;
}

export interface OhlcvBar {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export interface Dataset {
  meta: {
    generatedAt: string;
    dataMode: 'interim' | 'canonical';
    solPriceUsd: number | null;
    solChange24h: number | null;
    sources: string[];
    thresholds: { aliveReserveUsd: number; aliveVolumeH24Usd: number; zombieReserveUsd: number };
    cohortNote: string;
    hasFullCohorts: boolean;
  };
  launchCohorts: Cohort[];
  survivalCurve: { ageDays: number; survivalPct: number; launched: number; alive: number }[];
  survivorAgeBands: AgeBand[];
  survivors: Survivor[];
  topMarkets: Survivor[];
  featuredOhlcv: Record<string, { pool: string; name: string; symbol: string; bars: OhlcvBar[] }>;
}

export async function loadDataset(): Promise<Dataset> {
  const base = import.meta.env.BASE_URL;
  const res = await fetch(`${base}data/dataset.json`);
  if (!res.ok) throw new Error(`dataset fetch failed: HTTP ${res.status}`);
  return (await res.json()) as Dataset;
}

export interface LiveSol {
  usd: number;
  change24h: number;
  live: boolean;
}

// Keyless CoinGecko simple price. Fails gracefully (rate limits) — the app
// then falls back to the static snapshot price baked into the dataset.
export async function loadLiveSol(fallbackUsd: number | null, fallbackChg: number | null): Promise<LiveSol> {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 8000);
    const res = await fetch(
      'https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd&include_24hr_change=true',
      { signal: ctrl.signal }
    );
    clearTimeout(t);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const j = await res.json();
    return { usd: j.solana.usd, change24h: j.solana.usd_24h_change, live: true };
  } catch {
    return { usd: fallbackUsd ?? 0, change24h: fallbackChg ?? 0, live: false };
  }
}

export function ageLabel(createdAt: string): string {
  const ms = Date.now() - Date.parse(createdAt);
  if (!Number.isFinite(ms) || ms < 0) return '—';
  const mins = Math.floor(ms / 60000);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 48) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

export function dexLabel(dex: string): string {
  if (!dex) return 'Unknown';
  return dex
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}
