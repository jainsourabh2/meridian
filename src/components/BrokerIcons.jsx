import React from 'react';
import { FileSpreadsheet } from 'lucide-react';

const BROKER_META = {
  zerodha: { label: 'Zerodha Kite', logo: '/logos/zerodha.png' },
  indmoney: { label: 'INDmoney', logo: '/logos/indmoney.png' },
  groww: { label: 'Groww', logo: '/logos/groww.png' },
  upstox: { label: 'Upstox', logo: '/logos/upstox.png' },
  angelone: { label: 'Angel One', logo: '/logos/angelone.png' },
  dhan: { label: 'Dhan', logo: '/logos/dhan.png' },
  icicidirect: { label: 'ICICI Direct', logo: '/logos/icicidirect.png' },
  custom: { label: 'CSV Import', logo: null },
};

function resolveBroker(raw) {
  const key = String(raw || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (key.includes('zerodha') || key === 'kite' || key === 'zk') return BROKER_META.zerodha;
  if (key.includes('indmoney') || key === 'ind' || key === 'im') return BROKER_META.indmoney;
  if (key.includes('groww') || key === 'gr') return BROKER_META.groww;
  if (key.includes('upstox') || key === 'up') return BROKER_META.upstox;
  if (key.includes('angel') || key === 'ao') return BROKER_META.angelone;
  if (key.includes('dhan') || key === 'dh') return BROKER_META.dhan;
  if (key.includes('icici') || key === 'ic') return BROKER_META.icicidirect;
  return { label: String(raw || 'CSV'), logo: null };
}

export default function BrokerIcons({ brokers, size = 16, showLabel = false }) {
  if (!Array.isArray(brokers) || brokers.length === 0) return null;
  const resolved = [];
  const seen = new Set();
  for (const b of brokers) {
    const m = resolveBroker(b);
    if (!seen.has(m.label)) {
      seen.add(m.label);
      resolved.push(m);
    }
  }
  const title = `Source: ${resolved.map((r) => r.label).join(', ')}`;

  return (
    <span
      className="broker-icons"
      title={title}
      {...(!showLabel ? { role: 'img', 'aria-label': title } : {})}
    >
      {resolved.map((m) => (
        <span
          key={m.label}
          className="broker-icon-chip"
          style={{ width: size, height: size }}
        >
          {m.logo ? (
            <img src={m.logo} alt="" className="broker-icon-img" loading="lazy" decoding="async" />
          ) : (
            <FileSpreadsheet size={Math.max(10, Math.round(size * 0.65))} aria-hidden="true" />
          )}
        </span>
      ))}
      {showLabel && (
        <span className="broker-icons-label">
          {resolved.map((r) => r.label).join(', ')}
        </span>
      )}
    </span>
  );
}
