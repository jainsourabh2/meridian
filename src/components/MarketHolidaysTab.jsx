import React, { useMemo, useState } from 'react';
import {
  NSE_HOLIDAYS,
  US_HOLIDAYS,
  WEEKEND_HOLIDAYS_2027,
  daysBetweenIso,
  formatIsoDate,
  getUsMarketStatus,
} from '../utils/marketClock';

export default function MarketHolidaysTab({ marketStatus, usMarketStatus: usProp }) {
  const usStatus = usProp || getUsMarketStatus();
  const [region, setRegion] = useState('IN');
  const [filter, setFilter] = useState('upcoming');
  const todayIso = region === 'US' ? usStatus.etDate : marketStatus.istDate;
  const sourceList = region === 'US' ? US_HOLIDAYS : NSE_HOLIDAYS;

  const enriched = useMemo(
    () =>
      sourceList.map((h) => {
        const diff = daysBetweenIso(todayIso, h.date);
        const f = formatIsoDate(h.date);
        return {
          ...h,
          year: Number(h.date.slice(0, 4)),
          diff,
          dateStr: f.short,
          dayLong: f.dayLong,
          status: diff === 0 ? 'today' : diff > 0 ? 'upcoming' : 'past',
        };
      }),
    [sourceList, todayIso]
  );

  const nextHoliday = useMemo(() => enriched.find((h) => h.diff >= 0) || null, [enriched]);

  const rows = useMemo(() => {
    if (filter === 'upcoming') return enriched.filter((h) => h.diff >= 0);
    if (filter === '2026') return enriched.filter((h) => h.year === 2026);
    if (filter === '2027') return enriched.filter((h) => h.year === 2027);
    return enriched;
  }, [enriched, filter]);

  return (
    <>
      <div className="grid-2">
        <section className="sheet">
          <div className="sheet-head">
            <div>
              <h2 className="sheet-title">NSE / BSE trading hours (IST)</h2>
              <p className="sheet-desc">
                Regular equity and ETF sessions run Monday through Friday, excluding exchange
                holidays below.
              </p>
            </div>
            <span className={`mkt-pill mkt-${marketStatus.state}`}>
              <span className="mkt-dot" />
              {marketStatus.label}
            </span>
          </div>
          <div className="sheet-body">
            <div className="kv-grid-2">
              <div className="kv-item">
                <div className="kv-label">Current IST time</div>
                <div className="kv-val num">{marketStatus.istTime}</div>
              </div>
              <div className="kv-item">
                <div className="kv-label">Current status</div>
                <div className="kv-val">{marketStatus.reason}</div>
              </div>
              <div className="kv-item">
                <div className="kv-label">Pre-open session</div>
                <div className="kv-val num">09:00 AM - 09:15 AM</div>
              </div>
              <div className="kv-item">
                <div className="kv-label">Regular trading</div>
                <div className="kv-val num">09:15 AM - 03:30 PM</div>
              </div>
              <div className="kv-item">
                <div className="kv-label">Zerodha MIS auto-square-off</div>
                <div className="kv-val num">03:20 PM IST</div>
              </div>
              <div className="kv-item">
                <div className="kv-label">Post-close session</div>
                <div className="kv-val num">03:40 PM - 04:00 PM</div>
              </div>
            </div>
          </div>
        </section>

        <section className="sheet">
          <div className="sheet-head">
            <div>
              <h2 className="sheet-title">NYSE / NASDAQ trading hours ({usStatus.tzAbbr} / IST)</h2>
              <p className="sheet-desc">
                Regular US equity sessions run Monday through Friday. DST (EST/EDT) is adjusted automatically.
              </p>
            </div>
            <span className={`mkt-pill mkt-${usStatus.state}`}>
              <span className="mkt-dot" />
              {usStatus.label}
            </span>
          </div>
          <div className="sheet-body">
            <div className="kv-grid-2">
              <div className="kv-item">
                <div className="kv-label">Current US time</div>
                <div className="kv-val num">{usStatus.etTime}</div>
              </div>
              <div className="kv-item">
                <div className="kv-label">Current status</div>
                <div className="kv-val">{usStatus.reason}</div>
              </div>
              <div className="kv-item">
                <div className="kv-label">Pre-market ({usStatus.tzAbbr})</div>
                <div className="kv-val num">04:00 AM – 09:30 AM</div>
              </div>
              <div className="kv-item">
                <div className="kv-label">Regular ({usStatus.tzAbbr})</div>
                <div className="kv-val num">09:30 AM – 04:00 PM</div>
              </div>
              <div className="kv-item">
                <div className="kv-label">Regular (IST equiv.)</div>
                <div className="kv-val num">{usStatus.hoursIstText}</div>
              </div>
              <div className="kv-item">
                <div className="kv-label">After-hours ({usStatus.tzAbbr})</div>
                <div className="kv-val num">04:00 PM – 08:00 PM</div>
              </div>
            </div>
            <div className="kv-item" style={{ padding: '10px 14px', marginTop: 12 }}>
              <div className="kv-label">{usStatus.state === 'open' ? 'Active US session' : 'Next US market open'}</div>
              <div className="kv-val num" style={{ fontSize: 'var(--text-sm)', marginTop: 2 }}>
                {usStatus.nextOpenText}
              </div>
            </div>
          </div>
        </section>
      </div>

      <section className="sheet">
        <div className="sheet-head">
          <div>
            <h2 className="sheet-title">Next session and upcoming closure ({region === 'US' ? 'US' : 'India'})</h2>
            <p className="sheet-desc">
              Markets are closed every Saturday and Sunday in addition to the weekday holidays below.
            </p>
          </div>
        </div>
        <div className="sheet-body" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(240px, 100%), 1fr))', gap: 14 }}>
          <div className="kv-item" style={{ padding: '14px 16px' }}>
            <div className="kv-label">India · {marketStatus.state === 'open' ? 'Active session' : 'Next open & close'}</div>
            <div className="kv-val num" style={{ fontSize: 'var(--text-sm)', marginTop: 2 }}>
              {marketStatus.nextOpenText}
            </div>
          </div>

          <div className="kv-item" style={{ padding: '14px 16px' }}>
            <div className="kv-label">US · {usStatus.state === 'open' ? 'Active session' : 'Next open'}</div>
            <div className="kv-val num" style={{ fontSize: 'var(--text-sm)', marginTop: 2 }}>
              {usStatus.nextOpenText}
            </div>
          </div>

          {nextHoliday && (
            <div className="kv-item" style={{ padding: '14px 16px', borderLeft: '3px solid var(--warn)' }}>
              <div className="kv-label">Next {region === 'US' ? 'US' : 'India'} weekday holiday</div>
              <div className="kv-val" style={{ fontSize: 'var(--text-sm)', marginTop: 2 }}>
                {nextHoliday.name}
              </div>
              <div className="muted num" style={{ fontSize: 'var(--text-xs)', marginTop: 2 }}>
                {nextHoliday.dayLong}, {nextHoliday.dateStr} (
                {nextHoliday.diff === 0 ? 'today' : `in ${nextHoliday.diff} days`})
              </div>
            </div>
          )}
        </div>
      </section>

      <section className="sheet">
        <div className="sheet-head">
          <div>
            <h2 className="sheet-title">
              {region === 'US' ? 'NYSE / NASDAQ weekday trading holidays (2026-2027)' : 'NSE / BSE weekday trading holidays (2026-2027)'}
            </h2>
            <p className="sheet-desc">
              Full-day equity segment closures on Monday through Friday.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <div className="segmented" role="tablist" aria-label="Select exchange calendar">
              <button type="button" role="tab" aria-selected={region === 'IN'} className={`seg-btn ${region === 'IN' ? 'active' : ''}`} onClick={() => setRegion('IN')}>
                India (NSE/BSE)
              </button>
              <button type="button" role="tab" aria-selected={region === 'US'} className={`seg-btn ${region === 'US' ? 'active' : ''}`} onClick={() => setRegion('US')}>
                US (NYSE/NASDAQ)
              </button>
            </div>
            <div className="segmented" role="tablist" aria-label="Filter holiday year">
              {[
                ['upcoming', `Upcoming (${enriched.filter((h) => h.diff >= 0).length})`],
                ['2026', `2026 (${enriched.filter((h) => h.year === 2026).length})`],
                ['2027', `2027 (${enriched.filter((h) => h.year === 2027).length})`],
                ['all', `All (${enriched.length})`],
              ].map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  role="tab"
                  aria-selected={filter === k}
                  className={`seg-btn ${filter === k ? 'active' : ''}`}
                  onClick={() => setFilter(k)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Day</th>
                <th>Holiday</th>
                <th>Calendar</th>
                <th>Status</th>
                <th className="r">Countdown</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="empty-state">No holidays match the selected filter.</td>
                </tr>
              ) : rows.map((h) => (
                <tr key={h.date} style={h.status === 'past' ? { background: 'var(--surface-subtle)', color: 'var(--ink-muted)' } : undefined}>
                  <td className="num"><strong>{h.dateStr}</strong></td>
                  <td>{h.dayLong}</td>
                  <td>{h.name}</td>
                  <td className="muted" style={{ fontSize: 'var(--text-xs)' }}>
                    {h.official ? (region === 'US' ? 'Official NYSE/NASDAQ' : 'Official NSE') : 'Provisional'}
                  </td>
                  <td>
                    <span
                      className={`tier-pill ${
                        h.status === 'today' ? 'tier-C' : h.status === 'upcoming' ? 'tier-B' : 'tier-D'
                      }`}
                    >
                      {h.status === 'today' ? 'Closed today' : h.status === 'upcoming' ? 'Upcoming' : 'Passed'}
                    </span>
                  </td>
                  <td className="r num muted">
                    {h.diff === 0 ? 'Today' : h.diff > 0 ? `In ${h.diff}d` : `${Math.abs(h.diff)}d ago`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {region === 'IN' && (
        <section className="sheet">
          <div className="sheet-head">
            <div>
              <h2 className="sheet-title">2027 India (NSE/BSE) holidays falling on weekends</h2>
              <p className="sheet-desc">
                These major Indian holidays fall on Saturdays or Sundays in 2027, so no additional weekday
                trading sessions are lost.
              </p>
            </div>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Day</th>
                  <th>Holiday</th>
                </tr>
              </thead>
              <tbody>
                {WEEKEND_HOLIDAYS_2027.map((h) => {
                  const f = formatIsoDate(h.date);
                  return (
                    <tr key={h.date}>
                      <td className="num">{f.short}</td>
                      <td>{h.day}</td>
                      <td>{h.name}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
