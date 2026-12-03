import type { ReactNode } from 'react';
import type { Status } from '../lib/data';

export function Badge({ status }: { status: Status }) {
  const label = status === 'alive' ? 'Alive' : status === 'zombie' ? 'Zombie' : 'Dead';
  return <span className={`badge ${status}`}>{label}</span>;
}

export function TokenIcon({ image, name, size = 30 }: { image?: string; name: string; size?: number }) {
  const initials = (name || '?')
    .split(' ')
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
  return (
    <span className="token-icon" style={{ width: size, height: size, fontSize: size * 0.4 }}>
      {image ? <img src={image} alt="" onError={(e) => ((e.target as HTMLImageElement).style.display = 'none')} /> : initials}
    </span>
  );
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="card stat">
      <div className="label">{label}</div>
      <div className="value">{value}</div>
      {hint ? <div className="hint">{hint}</div> : null}
    </div>
  );
}

export function Section({ title, sub, children }: { title: string; sub?: string; children: ReactNode }) {
  return (
    <section className="card">
      <h2>{title}</h2>
      {sub ? <p className="sub">{sub}</p> : null}
      {children}
    </section>
  );
}
