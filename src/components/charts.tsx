import {
  ResponsiveContainer,
  AreaChart,
  Area,
  Line,
  BarChart,
  Bar,
  ComposedChart,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  Cell,
} from 'recharts';
import type { Cohort, AgeBand, OhlcvBar } from '../lib/data';
import { fmtUsd, fmtPct } from '../lib/format';

const GREEN = '#14f195';
const AMBER = '#f5b83d';
const RED = '#ff5c6c';
const PURPLE = '#9945ff';
const GRID = '#212838';
const TICK = '#6f7889';

const tooltipStyle = {
  background: '#171c27',
  border: '1px solid #212838',
  borderRadius: 10,
  fontSize: 13,
  color: '#e8ebf1',
} as const;

function axisProps() {
  return { tick: { fill: TICK, fontSize: 12 }, axisLine: { stroke: GRID }, tickLine: { stroke: GRID } };
}

// Survival curve: survival % by cohort age (days since launch).
export function SurvivalCurve({ data }: { data: { ageDays: number; survivalPct: number; launched: number; alive: number }[] }) {
  return (
    <ResponsiveContainer width="100%" height={260}>
      <AreaChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
        <defs>
          <linearGradient id="survGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={GREEN} stopOpacity={0.35} />
            <stop offset="100%" stopColor={GREEN} stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <CartesianGrid stroke={GRID} strokeDasharray="3 3" vertical={false} />
        <XAxis
          dataKey="ageDays"
          type="number"
          domain={['dataMin', 'dataMax']}
          tickFormatter={(v: number) => `${v}d`}
          {...axisProps()}
        />
        <YAxis domain={[0, 100]} tickFormatter={(v: number) => `${v}%`} {...axisProps()} />
        <Tooltip
          contentStyle={tooltipStyle}
          formatter={(value: any, name: any) => {
            if (name === 'survivalPct') return [`${Number(value).toFixed(1)}%`, 'Surviving'];
            return [String(value), name];
          }}
          labelFormatter={(v: any) => `Age: ${v} days`}
        />
        <Area type="monotone" dataKey="survivalPct" stroke={GREEN} strokeWidth={2.5} fill="url(#survGrad)" />
      </AreaChart>
    </ResponsiveContainer>
  );
}

// Liquidity distribution of a cohort's pools, by reserve bucket.
export function LiquidityDist({ pools }: { pools: { reserveUsd: number }[] }) {
  const buckets = [
    { label: '<$100', min: 0, max: 100 },
    { label: '$100–1k', min: 100, max: 1000 },
    { label: '$1k–10k', min: 1000, max: 10000 },
    { label: '$10k–100k', min: 10000, max: 100000 },
    { label: '$100k+', min: 100000, max: Infinity },
  ];
  const data = buckets.map((b) => ({
    label: b.label,
    count: pools.filter((p) => p.reserveUsd >= b.min && p.reserveUsd < b.max).length,
  }));
  const max = Math.max(...data.map((d) => d.count), 1);
  return (
    <ResponsiveContainer width="100%" height={230}>
      <BarChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
        <CartesianGrid stroke={GRID} strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="label" {...axisProps()} />
        <YAxis domain={[0, max]} {...axisProps()} />
        <Tooltip contentStyle={tooltipStyle} formatter={(v: any) => [String(v), 'Pools']} />
        <Bar dataKey="count" radius={[6, 6, 0, 0]}>
          {data.map((_, i) => (
            <Cell key={i} fill={i < 2 ? RED : i === 2 ? AMBER : GREEN} />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

// Launched pools per DEX, stacked by status.
export function DexStacked({ cohorts }: { cohorts: Cohort[] }) {
  const map = new Map<string, { dex: string; alive: number; zombie: number; dead: number }>();
  for (const c of cohorts) {
    for (const d of c.byDex) {
      const cur = map.get(d.dex) || { dex: d.dex, alive: 0, zombie: 0, dead: 0 };
      cur.alive += d.alive;
      cur.zombie += d.zombie;
      cur.dead += d.dead;
      map.set(d.dex, cur);
    }
  }
  const data = [...map.values()]
    .map((d) => ({ ...d, total: d.alive + d.zombie + d.dead }))
    .sort((a, b) => b.total - a.total)
    .slice(0, 8);
  return (
    <ResponsiveContainer width="100%" height={260}>
      <BarChart data={data} layout="vertical" margin={{ top: 4, right: 12, left: 8, bottom: 0 }}>
        <CartesianGrid stroke={GRID} strokeDasharray="3 3" horizontal={false} />
        <XAxis type="number" {...axisProps()} />
        <YAxis type="category" dataKey="dex" width={120} {...axisProps()} />
        <Tooltip contentStyle={tooltipStyle} />
        <Legend wrapperStyle={{ fontSize: 12, color: TICK }} />
        <Bar dataKey="alive" stackId="s" fill={GREEN} name="Alive" />
        <Bar dataKey="zombie" stackId="s" fill={AMBER} name="Zombie" />
        <Bar dataKey="dead" stackId="s" fill={RED} name="Dead" radius={[0, 6, 6, 0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}

// Survivor age profile: count per age band + median market cap line.
export function AgeProfile({ bands }: { bands: AgeBand[] }) {
  const data = bands.map((b) => ({ label: b.label, count: b.count, medianMarketCap: b.medianMarketCap }));
  return (
    <ResponsiveContainer width="100%" height={260}>
      <ComposedChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
        <CartesianGrid stroke={GRID} strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="label" {...axisProps()} />
        <YAxis yAxisId="left" {...axisProps()} />
        <YAxis
          yAxisId="right"
          orientation="right"
          tickFormatter={(v: number) => fmtUsd(v)}
          {...axisProps()}
        />
        <Tooltip
          contentStyle={tooltipStyle}
          formatter={(value: any, name: any) => {
            if (name === 'medianMarketCap') return [fmtUsd(Number(value)), 'Median market cap'];
            return [String(value), 'Tokens'];
          }}
        />
        <Legend wrapperStyle={{ fontSize: 12, color: TICK }} />
        <Bar yAxisId="left" dataKey="count" fill={PURPLE} name="Tokens in band" radius={[6, 6, 0, 0]} />
        <Line
          yAxisId="right"
          type="monotone"
          dataKey="medianMarketCap"
          stroke={GREEN}
          strokeWidth={2.5}
          dot={{ r: 3 }}
          name="Median market cap"
        />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

// Token price history: close line + volume bars.
export function OhlcvChart({ bars }: { bars: OhlcvBar[] }) {
  const data = bars.map((b) => ({
    date: new Date(b.t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
    close: b.c,
    volume: b.v,
  }));
  return (
    <ResponsiveContainer width="100%" height={240}>
      <ComposedChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
        <CartesianGrid stroke={GRID} strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="date" {...axisProps()} />
        <YAxis
          yAxisId="price"
          domain={['auto', 'auto']}
          tickFormatter={(v: number) => `$${v.toFixed(v < 1 ? 4 : 2)}`}
          {...axisProps()}
        />
        <YAxis yAxisId="vol" orientation="right" hide />
        <Tooltip
          contentStyle={tooltipStyle}
          formatter={(value: any, name: any) => {
            if (name === 'close') return [`$${Number(value).toFixed(6)}`, 'Close'];
            return [fmtUsd(Number(value)), 'Volume'];
          }}
        />
        <Bar yAxisId="vol" dataKey="volume" fill="#2a3142" name="volume" />
        <Line yAxisId="price" type="monotone" dataKey="close" stroke={GREEN} strokeWidth={2} dot={false} name="close" />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

// Simple 24h price-change chip.
export function ChangeChip({ value }: { value: number }) {
  const cls = value > 0 ? 'up' : value < 0 ? 'down' : '';
  return <span className={cls}>{fmtPct(value)}</span>;
}
