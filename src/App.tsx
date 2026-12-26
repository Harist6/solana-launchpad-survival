import { useEffect, useMemo, useState } from 'react';
import type { Dataset, Pool, Survivor } from './lib/data';
import { loadDataset, loadLiveSol, ageLabel, dexLabel } from './lib/data';
import type { LiveSol } from './lib/data';
import { fmtUsd, fmtUsdFull, fmtNum, fmtPct, fmtPrice, fmtTime } from './lib/format';
import { SurvivalCurve, LiquidityDist, DexStacked, AgeProfile, OhlcvChart, ChangeChip } from './components/charts';
import { Badge, TokenIcon, Stat, Section } from './components/ui';

type View = 'overview' | 'cohorts' | 'explorer' | 'methodology';
type Detail = { kind: 'pool'; pool: Pool } | { kind: 'survivor'; s: Survivor } | null;

const EXPLORER_URL = 'https://explorer.solana.com/address/';
const GT_URL = 'https://www.geckoterminal.com/solana/pools/';
const DS_URL = 'https://dexscreener.com/solana/';

export default function App() {
  const [data, setData] = useState<Dataset | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [liveSol, setLiveSol] = useState<LiveSol | null>(null);
  const [view, setView] = useState<View>('overview');
  const [detail, setDetail] = useState<Detail>(null);

  useEffect(() => {
    loadDataset()
      .then((d) => {
        setData(d);
        loadLiveSol(d.meta.solPriceUsd, d.meta.solChange24h).then(setLiveSol);
      })
      .catch((e) => setError(String(e)));
  }, []);

  useEffect(() => {
    if (!data) return;
    const id = setInterval(() => {
      loadLiveSol(data.meta.solPriceUsd, data.meta.solChange24h).then(setLiveSol);
    }, 60000);
    return () => clearInterval(id);
  }, [data]);

  if (error) {
    return (
      <div className="app">
        <div className="error">
          <h2>Could not load the dataset</h2>
          <p>{error}</p>
          <p>Run <code>node scripts/fetch-data.mjs</code> to regenerate <code>public/data/dataset.json</code>.</p>
        </div>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="app">
        <div className="loading">
          <div className="spin" />
          Loading the survival dataset…
        </div>
      </div>
    );
  }

  const cohort = data.launchCohorts[0];
  const sol = liveSol ?? { usd: data.meta.solPriceUsd ?? 0, change24h: data.meta.solChange24h ?? 0, live: false };

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <h1>
            <span className="sol">Solana</span> Launchpad Survival
          </h1>
          <p>
            How many tokens launched on Solana still survive after 1, 7 and 30 days? A live
            cohort study built on CoinGecko onchain data.
          </p>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'flex-end' }}>
          <div className="ticker">
            <span className="sym">SOL</span>
            <span className="price">{fmtPrice(sol.usd)}</span>
            <span className={`chg ${sol.change24h >= 0 ? 'up' : 'down'}`}>{fmtPct(sol.change24h)} 24h</span>
            <span className="pill">
              <span className="dot" /> {sol.live ? 'Live · CoinGecko' : 'Snapshot'}
            </span>
          </div>
          <span className={`pill ${data.meta.dataMode === 'interim' ? 'warn' : ''}`}>
            <span className="dot" />
            {data.meta.dataMode === 'interim' ? 'Interim dataset' : 'Canonical dataset'} ·{' '}
            {new Date(data.meta.generatedAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })} UTC
          </span>
        </div>
      </header>

      <nav className="nav">
        {(['overview', 'cohorts', 'explorer', 'methodology'] as View[]).map((v) => (
          <button
            key={v}
            className={view === v && !detail ? 'active' : ''}
            onClick={() => {
              setDetail(null);
              setView(v);
            }}
          >
            {v === 'overview' ? 'Overview' : v === 'cohorts' ? 'Cohorts' : v === 'explorer' ? 'Token explorer' : 'Methodology'}
          </button>
        ))}
      </nav>

      {detail ? (
        <DetailView data={data} detail={detail} onBack={() => setDetail(null)} />
      ) : view === 'overview' ? (
        <Overview data={data} cohort={cohort} onOpen={(d) => setDetail(d)} onGo={(v) => setView(v)} />
      ) : view === 'cohorts' ? (
        <CohortsView data={data} />
      ) : view === 'explorer' ? (
        <ExplorerView data={data} onOpen={(d) => setDetail(d)} />
      ) : (
        <MethodologyView data={data} />
      )}

      <footer className="footer">
        <span>
          Data by <a href="https://www.coingecko.com" target="_blank" rel="noreferrer">CoinGecko</a> — CoinGecko API
          and CoinGecko onchain data. Dataset generated{' '}
          {new Date(data.meta.generatedAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })} UTC.
        </span>
        <span>
          Built for the Long Tail hackathon (Analytics track) ·{' '}
          <a href="https://superteam.fun/earn/listing/long-tail-analytics-data-and-media-with-coingecko-data" target="_blank" rel="noreferrer">
            Track listing
          </a>
        </span>
      </footer>
    </div>
  );
}

function Overview({
  data,
  cohort,
  onOpen,
  onGo,
}: {
  data: Dataset;
  cohort: Dataset['launchCohorts'][number] | undefined;
  onOpen: (d: Detail) => void;
  onGo: (v: View) => void;
}) {
  const topSurvivors = [...data.survivors].sort((a, b) => b.marketCap - a.marketCap).slice(0, 10);
  const deadSample = (cohort?.pools || []).filter((p) => p.status === 'dead').slice(0, 5);
  const curve = data.survivalCurve;
  return (
    <div className="grid" style={{ gap: 16 }}>
      <div className="grid stats">
        <Stat
          label="Tokens launched"
          value={fmtNum(cohort?.launched ?? 0)}
          hint={<>{cohort?.label}</>}
        />
        <Stat
          label="Still alive"
          value={<span className="up">{cohort?.survivalPct ?? 0}%</span>}
          hint={
            <>
              <b>{fmtNum(cohort?.alive ?? 0)}</b> alive · <b>{fmtNum(cohort?.zombie ?? 0)}</b> zombie ·{' '}
              <b>{fmtNum(cohort?.dead ?? 0)}</b> dead
            </>
          }
        />
        <Stat
          label="Median liquidity"
          value={fmtUsd(cohort?.medianReserveUsd ?? 0)}
          hint={<>Median 24h volume {fmtUsd(cohort?.medianVolumeH24Usd ?? 0)}</>}
        />
        <Stat
          label="Survivors tracked"
          value={fmtNum(data.survivors.length)}
          hint={<>Top Solana tokens by market cap with a known launch pool</>}
        />
      </div>

      {data.meta.dataMode === 'interim' && (
        <div className="callout">
          <b>Interim dataset.</b> This build measures the newest launch cohort and the age profile of
          established survivors. True 1-day / 7-day / 30-day cohort survival rates are computed from the
          CoinGecko onchain megafilter once the Analyst key is in place — the fetcher already supports it.
          See <button className="linklike" onClick={() => onGo('methodology')}>Methodology</button> for
          exactly what is measured and what is pending.
        </div>
      )}

      <div className="grid two">
        <Section
          title="Survival curve"
          sub={
            curve.length >= 2
              ? 'Share of each launch cohort still alive, by cohort age. Each point is the newest 500 pools created in that window.'
              : 'One cohort point so far — the curve fills in once the 7-day and 30-day cohorts are measured from the CoinGecko onchain megafilter.'
          }
        >
          {curve.length >= 2 ? (
            <SurvivalCurve data={curve} />
          ) : (
            <div style={{ padding: '12px 0' }}>
              <div className="big-number">
                <span className="up">{cohort?.survivalPct ?? 0}%</span>
              </div>
              <p className="sub">
                of the {fmtNum(cohort?.launched ?? 0)} tokens in the latest cohort are still alive
                (liquidity ≥ {fmtUsdFull(data.meta.thresholds.aliveReserveUsd)} and 24h volume ≥{' '}
                {fmtUsdFull(data.meta.thresholds.aliveVolumeH24Usd)}).
              </p>
              <p className="chart-note">
                {data.meta.cohortNote}
              </p>
            </div>
          )}
        </Section>

        <Section title="Where the liquidity sits" sub="Liquidity (reserve in USD) of the latest cohort's pools — most cluster in the $1k–10k band; almost none break $100k.">
          {cohort ? <LiquidityDist pools={cohort.pools} /> : <div className="empty">No cohort data.</div>}
        </Section>
      </div>

      <div className="grid two">
        <Section title="Launches by venue" sub="Pools per DEX / launchpad in the measured cohorts, split by survival status.">
          <DexStacked cohorts={data.launchCohorts} />
          <p className="chart-note">
            Pump.fun is the dominant launch venue; its graduates typically appear as Raydium or PumpSwap
            pools after graduation. See Methodology for the proxy note.
          </p>
        </Section>

        <Section title="Age profile of survivors" sub="Top Solana tokens still tracked by CoinGecko, grouped by age of their first pool — and the median market cap in each band.">
          <AgeProfile bands={data.survivorAgeBands} />
          <p className="chart-note">
            Survivors only: tokens that died left no trace in this sample. The full survival rate needs the
            cohort denominators from the megafilter.
          </p>
        </Section>
      </div>

      <div className="grid two">
        <Section title="Biggest survivors" sub="Top tokens by market cap, with the age of their first Solana pool.">
          <div className="tablewrap">
            <table>
              <thead>
                <tr>
                  <th>Token</th>
                  <th className="r">Market cap</th>
                  <th className="r">24h vol</th>
                  <th className="r">Age</th>
                </tr>
              </thead>
              <tbody>
                {topSurvivors.map((s) => (
                  <tr key={s.coinId} onClick={() => onOpen({ kind: 'survivor', s })}>
                    <td>
                      <span className="token-cell">
                        <TokenIcon image={s.image} name={s.name} />
                        <span>
                          <span className="nm">{s.name}</span>
                          <br />
                          <span className="sb">{s.symbol}</span>
                        </span>
                      </span>
                    </td>
                    <td className="r num">{fmtUsd(s.marketCap)}</td>
                    <td className="r num">{fmtUsd(s.volume24h)}</td>
                    <td className="r num">{s.ageDays == null ? '—' : `${s.ageDays}d`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>

        <Section title="Dead on arrival" sub="A sample of the latest cohort's tokens whose liquidity already collapsed below $100.">
          {deadSample.length ? (
            <div className="tablewrap">
              <table>
                <thead>
                  <tr>
                    <th>Token</th>
                    <th>Venue</th>
                    <th className="r">Liquidity</th>
                    <th className="r">Launched</th>
                  </tr>
                </thead>
                <tbody>
                  {deadSample.map((p) => (
                    <tr key={p.poolAddress} onClick={() => onOpen({ kind: 'pool', pool: p })}>
                      <td>
                        <span className="token-cell">
                          <TokenIcon image={p.image} name={p.name} />
                          <span>
                            <span className="nm">{p.name || p.symbol || 'Unnamed'}</span>
                            <br />
                            <span className="sb">{p.symbol}</span>
                          </span>
                        </span>
                      </td>
                      <td>{dexLabel(p.dex)}</td>
                      <td className="r num">{fmtUsd(p.reserveUsd)}</td>
                      <td className="r num">{ageLabel(p.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="empty">No dead pools in the latest cohort yet.</div>
          )}
        </Section>
      </div>
    </div>
  );
}

function CohortsView({ data }: { data: Dataset }) {
  const curve = data.survivalCurve;
  return (
    <div className="grid" style={{ gap: 16 }}>
      <Section title="Cohorts" sub="Each cohort is the newest 500 pools created inside its window (500-pool cap). Status is measured now, from current liquidity and 24h volume.">
        <div className="tablewrap">
          <table>
            <thead>
              <tr>
                <th>Cohort</th>
                <th className="r">Launched</th>
                <th className="r">Alive</th>
                <th className="r">Zombie</th>
                <th className="r">Dead</th>
                <th className="r">Survival</th>
                <th className="r">Median liquidity</th>
                <th className="r">Median 24h vol</th>
              </tr>
            </thead>
            <tbody>
              {data.launchCohorts.map((c) => (
                <tr key={c.id} style={{ cursor: 'default' }}>
                  <td>{c.label}</td>
                  <td className="r num">{fmtNum(c.launched)}</td>
                  <td className="r num up">{fmtNum(c.alive)}</td>
                  <td className="r num" style={{ color: '#f5b83d' }}>{fmtNum(c.zombie)}</td>
                  <td className="r num down">{fmtNum(c.dead)}</td>
                  <td className="r num">
                    <b>{c.survivalPct}%</b>
                  </td>
                  <td className="r num">{fmtUsd(c.medianReserveUsd)}</td>
                  <td className="r num">{fmtUsd(c.medianVolumeH24Usd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <div className="grid two">
        <Section
          title="Survival curve"
          sub="Share of a launch cohort still alive, by cohort age."
        >
          {curve.length >= 2 ? (
            <>
              <SurvivalCurve data={curve} />
              <p className="chart-note">
                Points: {curve.map((p) => `${p.ageDays}d → ${p.survivalPct}% (n=${p.launched})`).join(' · ')}.
              </p>
            </>
          ) : (
            <div>
              <p className="sub">
                Only the newest cohort is measured in the interim dataset, so there is no curve yet. The
                7-day and 30-day points come from the CoinGecko onchain megafilter (sorted by pool
                creation time, filtered by DEX) once the Analyst key is available.
              </p>
              <p className="chart-note">{data.meta.cohortNote}</p>
            </div>
          )}
        </Section>

        <Section title="Survival by venue" sub="Aggregate across measured cohorts: which launch venues produce the tokens that stay alive.">
          <div className="tablewrap">
            <table>
              <thead>
                <tr>
                  <th>Venue</th>
                  <th className="r">Launched</th>
                  <th className="r">Alive</th>
                  <th className="r">Survival</th>
                  <th className="r">Median liquidity</th>
                </tr>
              </thead>
              <tbody>
                {(() => {
                  const map = new Map<string, { launched: number; alive: number; reserves: number[] }>();
                  for (const c of data.launchCohorts) {
                    for (const d of c.byDex) {
                      const cur = map.get(d.dex) || { launched: 0, alive: 0, reserves: [] };
                      cur.launched += d.launched;
                      cur.alive += d.alive;
                      map.set(d.dex, cur);
                    }
                  }
                  for (const c of data.launchCohorts) {
                    for (const p of c.pools) {
                      const cur = map.get(p.dex);
                      if (cur) cur.reserves.push(p.reserveUsd);
                    }
                  }
                  const med = (xs: number[]) => {
                    if (!xs.length) return 0;
                    const s = [...xs].sort((a, b) => a - b);
                    return s[Math.floor(s.length / 2)];
                  };
                  return [...map.entries()]
                    .sort((a, b) => b[1].launched - a[1].launched)
                    .map(([dex, d]) => (
                      <tr key={dex} style={{ cursor: 'default' }}>
                        <td>{dexLabel(dex)}</td>
                        <td className="r num">{fmtNum(d.launched)}</td>
                        <td className="r num up">{fmtNum(d.alive)}</td>
                        <td className="r num">
                          <b>{d.launched ? Math.round((d.alive / d.launched) * 1000) / 10 : 0}%</b>
                        </td>
                        <td className="r num">{fmtUsd(med(d.reserves))}</td>
                      </tr>
                    ));
                })()}
              </tbody>
            </table>
          </div>
        </Section>
      </div>
    </div>
  );
}

type ExplorerTab = 'launches' | 'survivors';
type SortKey = 'newest' | 'liquidity' | 'volume' | 'change';

function ExplorerView({ data, onOpen }: { data: Dataset; onOpen: (d: Detail) => void }) {
  const [tab, setTab] = useState<ExplorerTab>('launches');
  const [q, setQ] = useState('');
  const [dex, setDex] = useState('all');
  const [status, setStatus] = useState<'all' | 'alive' | 'zombie' | 'dead'>('all');
  const [sort, setSort] = useState<SortKey>('newest');
  const [shown, setShown] = useState(50);

  const allPools = data.launchCohorts.flatMap((c) => c.pools);
  const dexOptions = useMemo(() => {
    const s = new Set(allPools.map((p) => p.dex).filter(Boolean));
    return [...s].sort();
  }, [allPools]);

  const pools = useMemo(() => {
    const query = q.trim().toLowerCase();
    let rows = allPools.filter((p) => {
      if (dex !== 'all' && p.dex !== dex) return false;
      if (status !== 'all' && p.status !== status) return false;
      if (query) {
        const hay = `${p.name} ${p.symbol} ${p.poolAddress} ${p.tokenAddress}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });
    rows = [...rows].sort((a, b) => {
      if (sort === 'newest') return Date.parse(b.createdAt) - Date.parse(a.createdAt);
      if (sort === 'liquidity') return b.reserveUsd - a.reserveUsd;
      if (sort === 'volume') return b.volumeH24 - a.volumeH24;
      return b.priceChangeH24 - a.priceChangeH24;
    });
    return rows;
  }, [allPools, q, dex, status, sort]);

  const survivors = useMemo(() => {
    const query = q.trim().toLowerCase();
    let rows = data.survivors.filter((s) => {
      if (query) {
        const hay = `${s.name} ${s.symbol} ${s.mint} ${s.coinId}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });
    rows = [...rows].sort((a, b) => {
      if (sort === 'newest') return (a.ageDays ?? 1e9) - (b.ageDays ?? 1e9);
      if (sort === 'liquidity') return b.marketCap - a.marketCap;
      if (sort === 'volume') return b.volume24h - a.volume24h;
      return b.change24h - a.change24h;
    });
    return rows;
  }, [data.survivors, q, sort]);

  useEffect(() => setShown(50), [tab, q, dex, status, sort]);

  return (
    <div className="grid" style={{ gap: 16 }}>
      <div className="controls">
        <div className="seg">
          <button className={tab === 'launches' ? 'active' : ''} onClick={() => setTab('launches')}>
            New launches ({fmtNum(allPools.length)})
          </button>
          <button className={tab === 'survivors' ? 'active' : ''} onClick={() => setTab('survivors')}>
            Established survivors ({fmtNum(data.survivors.length)})
          </button>
        </div>
        <input type="search" placeholder="Search name, symbol or address…" value={q} onChange={(e) => setQ(e.target.value)} />
        {tab === 'launches' && (
          <>
            <select value={dex} onChange={(e) => setDex(e.target.value)} aria-label="Venue">
              <option value="all">All venues</option>
              {dexOptions.map((d) => (
                <option key={d} value={d}>
                  {dexLabel(d)}
                </option>
              ))}
            </select>
            <select value={status} onChange={(e) => setStatus(e.target.value as typeof status)} aria-label="Status">
              <option value="all">All statuses</option>
              <option value="alive">Alive</option>
              <option value="zombie">Zombie</option>
              <option value="dead">Dead</option>
            </select>
          </>
        )}
        <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} aria-label="Sort">
          <option value="newest">{tab === 'launches' ? 'Newest first' : 'Youngest first'}</option>
          <option value="liquidity">{tab === 'launches' ? 'Liquidity' : 'Market cap'}</option>
          <option value="volume">24h volume</option>
          <option value="change">24h change</option>
        </select>
      </div>

      <section className="card">
        {tab === 'launches' ? (
          <div className="tablewrap">
            <table>
              <thead>
                <tr>
                  <th>Token</th>
                  <th>Venue</th>
                  <th>Status</th>
                  <th className="r">Liquidity</th>
                  <th className="r">24h vol</th>
                  <th className="r">24h</th>
                  <th className="r">Launched</th>
                </tr>
              </thead>
              <tbody>
                {pools.slice(0, shown).map((p) => (
                  <tr key={p.poolAddress} onClick={() => onOpen({ kind: 'pool', pool: p })}>
                    <td>
                      <span className="token-cell">
                        <TokenIcon image={p.image} name={p.name} />
                        <span>
                          <span className="nm">{p.name || p.symbol || 'Unnamed'}</span>
                          <br />
                          <span className="sb">{p.symbol}</span>
                        </span>
                      </span>
                    </td>
                    <td>{dexLabel(p.dex)}</td>
                    <td>
                      <Badge status={p.status} />
                    </td>
                    <td className="r num">{fmtUsd(p.reserveUsd)}</td>
                    <td className="r num">{fmtUsd(p.volumeH24)}</td>
                    <td className="r num">
                      <ChangeChip value={p.priceChangeH24} />
                    </td>
                    <td className="r num">{ageLabel(p.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {pools.length === 0 && <div className="empty">No tokens match the filters.</div>}
          </div>
        ) : (
          <div className="tablewrap">
            <table>
              <thead>
                <tr>
                  <th>Token</th>
                  <th className="r">Price</th>
                  <th className="r">Market cap</th>
                  <th className="r">24h vol</th>
                  <th className="r">24h</th>
                  <th className="r">30d</th>
                  <th className="r">Age</th>
                </tr>
              </thead>
              <tbody>
                {survivors.slice(0, shown).map((s) => (
                  <tr key={s.coinId} onClick={() => onOpen({ kind: 'survivor', s })}>
                    <td>
                      <span className="token-cell">
                        <TokenIcon image={s.image} name={s.name} />
                        <span>
                          <span className="nm">{s.name}</span>
                          <br />
                          <span className="sb">{s.symbol}</span>
                        </span>
                      </span>
                    </td>
                    <td className="r num">{fmtPrice(s.price)}</td>
                    <td className="r num">{fmtUsd(s.marketCap)}</td>
                    <td className="r num">{fmtUsd(s.volume24h)}</td>
                    <td className="r num">
                      <ChangeChip value={s.change24h} />
                    </td>
                    <td className="r num">
                      <ChangeChip value={s.change30d} />
                    </td>
                    <td className="r num">{s.ageDays == null ? '—' : `${s.ageDays}d`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {survivors.length === 0 && <div className="empty">No tokens match the filters.</div>}
          </div>
        )}
        {(tab === 'launches' ? pools.length : survivors.length) > shown && (
          <div style={{ marginTop: 14, textAlign: 'center' }}>
            <button className="btn ghost" onClick={() => setShown((n) => n + 50)}>
              Load more ({fmtNum((tab === 'launches' ? pools.length : survivors.length) - shown)} remaining)
            </button>
          </div>
        )}
      </section>
    </div>
  );
}

function DetailView({ data, detail, onBack }: { data: Dataset; detail: Exclude<Detail, null>; onBack: () => void }) {
  const isPool = detail.kind === 'pool';
  const pool: Pool | null = isPool ? detail.pool : null;
  const s: Survivor | null = !isPool ? detail.s : null;
  const mint = pool?.tokenAddress ?? s?.mint ?? '';
  const ohlcv = data.featuredOhlcv[mint];
  const name = pool?.name || s?.name || 'Unnamed token';
  const symbol = pool?.symbol || s?.symbol || '';

  return (
    <div className="grid" style={{ gap: 16 }}>
      <div>
        <button className="btn ghost" onClick={onBack}>
          ← Back
        </button>
      </div>
      <section className="card">
        <div className="detail-head">
          <TokenIcon image={pool?.image || s?.image} name={name} size={46} />
          <div>
            <h2>
              {name} <span style={{ color: 'var(--muted)', fontWeight: 500 }}>{symbol}</span>
            </h2>
            <div className="meta">
              {pool ? (
                <>
                  {dexLabel(pool.dex)} pool · launched {fmtTime(pool.createdAt)} ({ageLabel(pool.createdAt)})
                </>
              ) : (
                <>
                  First Solana pool {s?.firstPoolCreatedAt ? `${fmtTime(s.firstPoolCreatedAt)} (${s?.ageDays ?? '—'}d ago)` : 'unknown'} · {dexLabel(s?.dex ?? '')}
                </>
              )}
            </div>
          </div>
          {pool && <Badge status={pool.status} />}
        </div>

        <div className="kv">
          {pool ? (
            <>
              <div>
                <div className="k">Price</div>
                <div className="v">{fmtPrice(pool.priceUsd)}</div>
              </div>
              <div>
                <div className="k">Liquidity</div>
                <div className="v">{fmtUsdFull(pool.reserveUsd)}</div>
              </div>
              <div>
                <div className="k">24h volume</div>
                <div className="v">{fmtUsdFull(pool.volumeH24)}</div>
              </div>
              <div>
                <div className="k">24h change</div>
                <div className="v">
                  <ChangeChip value={pool.priceChangeH24} />
                </div>
              </div>
              <div>
                <div className="k">Market cap / FDV</div>
                <div className="v">
                  {fmtUsd(pool.marketCapUsd)} / {fmtUsd(pool.fdvUsd)}
                </div>
              </div>
              <div>
                <div className="k">24h trades</div>
                <div className="v">
                  {fmtNum(pool.txnsH24)} ({fmtNum(pool.buysH24)} buys / {fmtNum(pool.sellsH24)} sells)
                </div>
              </div>
            </>
          ) : (
            s && (
              <>
                <div>
                  <div className="k">Price</div>
                  <div className="v">{fmtPrice(s.price)}</div>
                </div>
                <div>
                  <div className="k">Market cap</div>
                  <div className="v">{fmtUsdFull(s.marketCap)}</div>
                </div>
                <div>
                  <div className="k">24h volume</div>
                  <div className="v">{fmtUsdFull(s.volume24h)}</div>
                </div>
                <div>
                  <div className="k">24h / 7d / 30d</div>
                  <div className="v">
                    <ChangeChip value={s.change24h} /> / <ChangeChip value={s.change7d} /> /{' '}
                    <ChangeChip value={s.change30d} />
                  </div>
                </div>
                <div>
                  <div className="k">Market cap rank</div>
                  <div className="v">#{s.rank || '—'}</div>
                </div>
                <div>
                  <div className="k">First pool venue</div>
                  <div className="v">{dexLabel(s.dex)}</div>
                </div>
              </>
            )
          )}
        </div>

        {ohlcv ? (
          <>
            <h3 style={{ marginTop: 8 }}>Price history — last 30 days</h3>
            <OhlcvChart bars={ohlcv.bars} />
            <p className="chart-note">Daily OHLCV from CoinGecko onchain data (pool {ohlcv.pool.slice(0, 8)}…).</p>
          </>
        ) : (
          pool && (
            <p className="chart-note">
              Too new for a 30-day price chart — this pool was created {ageLabel(pool.createdAt)}.
            </p>
          )
        )}

        <div className="ext-links">
          {mint && (
            <a href={`${EXPLORER_URL}${mint}`} target="_blank" rel="noreferrer">
              Solana Explorer ↗
            </a>
          )}
          {pool && (
            <>
              <a href={`${GT_URL}${pool.poolAddress}`} target="_blank" rel="noreferrer">
                GeckoTerminal ↗
              </a>
              <a href={`${DS_URL}${pool.poolAddress}`} target="_blank" rel="noreferrer">
                DexScreener ↗
              </a>
            </>
          )}
          {s?.poolAddress && (
            <a href={`${GT_URL}${s.poolAddress}`} target="_blank" rel="noreferrer">
              GeckoTerminal ↗
            </a>
          )}
        </div>
      </section>
    </div>
  );
}

function MethodologyView({ data }: { data: Dataset }) {
  const t = data.meta.thresholds;
  const pct = (id: string) => data.launchCohorts.find((c) => c.id === id)?.survivalPct;
  const d1 = pct('d1');
  const d7 = pct('d7');
  const d30 = pct('d30');
  return (
    <div className="grid" style={{ gap: 16 }}>
      <section className="card method">
        <h2>What this measures</h2>
        <p>
          Every day, thousands of tokens launch on Solana. This dashboard follows launch cohorts — the
          newest 500 tokens whose first pool was created inside a time window — and asks how many are
          still alive later. A cohort is a denominator: without it, “survivors” are just the tokens that happened to
          make it, and the death rate is invisible.
        </p>
        <h2>Survival definitions</h2>
        <p>Measured from current pool state (liquidity and 24h volume, from CoinGecko onchain data):</p>
        <ul>
          <li>
            <b>Alive</b> — reserve (liquidity) ≥ {fmtUsdFull(t.aliveReserveUsd)} and 24h volume ≥{' '}
            {fmtUsdFull(t.aliveVolumeH24Usd)}.
          </li>
          <li>
            <b>Zombie</b> — reserve ≥ {fmtUsdFull(t.zombieReserveUsd)} but below the alive bar (thin
            liquidity, or no meaningful volume).
          </li>
          <li>
            <b>Dead</b> — reserve below {fmtUsdFull(t.zombieReserveUsd)}: effectively no liquidity left.
          </li>
        </ul>
        <p>
          Thresholds are arbitrary but fixed and stated here, so the numbers are reproducible. Change
          them in <code>scripts/fetch-data.mjs</code> and the whole dashboard recomputes.
        </p>
        <h2>Cohort construction</h2>
        <p>{data.meta.cohortNote}</p>
        <p>
          Launch venue is the DEX of a token’s first pool (pump-fun, PumpSwap, Raydium, Meteora, Orca,
          …). Pump.fun-launched tokens trade on the bonding curve first and typically appear as Raydium
          or PumpSwap pools after graduation, so the Raydium/PumpSwap buckets include many Pump.fun
          graduates — the venue split is a proxy, not a verified launchpad registry.
        </p>
        <h2>Reading the survival curve</h2>
        <p>
          The survival curve is not monotonic: {d1}% of the 1-day cohort is alive, but only {d7}% of the
          7-day cohort, while the 30-day cohort is {d30}% alive. That shape is most likely index
          survivorship bias: pools that die completely drop out of the megafilter index, so older
          windows only list pools that persisted long enough to stay indexed. Each cohort is the newest
          500 pools created in its age window, with status measured now — a sample of recent launches,
          not every pool ever launched.
        </p>
        <p>
          <b>
            Headline finding: by day 7, {d7 != null ? Math.round((100 - d7) * 10) / 10 : '—'}% of sampled
            pools are dead or zombie.
          </b>
        </p>
        <p>
          This snapshot was refreshed on 26 Dec 2026 with the same method. In the previous snapshot
          (8 Dec 2026) survival was 60.4% at day 1, 0.4% at day 7 and 9.0% at day 30 — the first day
          has gotten harsher, while week one remains a graveyard.
        </p>
        <div className="callout">
          <b>Honest limitation.</b> This dataset is canonical: the 1-day, 7-day and 30-day cohorts come
          from the CoinGecko onchain megafilter (<code>sort=pool_created_at_desc</code>, filtered by
          pool age in hours). The “age profile of survivors” is still survivors-only (tokens that died
          left no trace in that sample), so it must not be read as a survival rate.
        </div>
        <h2>Data sources</h2>
        <ul>
          {data.meta.sources.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ul>
        <p>
          The live SOL price in the header calls the CoinGecko API directly (
          <code>/simple/price</code>) and falls back to the snapshot price baked into the dataset if the
          call fails. No API key is used anywhere in the shipped site: all cohort data is fetched at
          build time by <code>scripts/fetch-data.mjs</code> and baked into a static JSON file.
        </p>
        <h2>Attribution</h2>
        <p>
          Market and onchain data: CoinGecko API. Shown as “Data by CoinGecko” wherever data appears,
          following the CoinGecko brand attribution guide.
        </p>
        <h2>Reproduce it</h2>
        <p>
          Clone the repo, run <code>npm install</code>, then <code>node scripts/fetch-data.mjs</code> to
          regenerate <code>public/data/dataset.json</code> (no key needed for the interim dataset; set{' '}
          <code>COINGECKO_API_KEY</code> for the canonical megafilter dataset). Then <code>npm run build</code>{' '}
          and serve <code>dist/</code>.
        </p>
      </section>
    </div>
  );
}
