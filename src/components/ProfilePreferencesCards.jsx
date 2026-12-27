import React from 'react';
import { EyeOff, LineChart, Monitor, Moon, Palette, SlidersHorizontal, Sun } from 'lucide-react';
import { NAV_GROUPS } from '../utils/portfolioScope';
import { THEME_ACCENTS as ACCENTS } from '../utils/format';

export default function ProfilePreferencesCards({ s, patchSetting }) {
  const onRadioKey = (list, curId, onSelect) => (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowDown' && e.key !== 'ArrowLeft' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const curIdx = list.indexOf(curId);
    const baseIdx = curIdx >= 0 ? curIdx : 0;
    const delta = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1;
    const nextIdx = (baseIdx + delta + list.length) % list.length;
    const next = list[nextIdx];
    onSelect(next);
    const group = e.currentTarget.closest('[role="radiogroup"]');
    const radios = group ? group.querySelectorAll('[role="radio"]') : null;
    if (radios && radios[nextIdx]) radios[nextIdx].focus();
  };
  const themeIds = ['light', 'dark', 'system'];
  const accentIds = ACCENTS.map((a) => a.id);
  const densityIds = ['comfortable', 'compact'];

  return (
    <>
      {/* Appearance */}
      <section className="sheet">
        <div className="sheet-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Palette size={16} className="muted" />
            <h2 className="sheet-title">Appearance</h2>
          </div>
        </div>
        <div className="sheet-body" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div>
            <div className="prof-row-title" style={{ marginBottom: 8 }}>Theme</div>
            <div className="prof-theme-grid" role="radiogroup" aria-label="Theme">
              {[
                { id: 'light', label: 'Light', icon: Sun, bg: '#f6f7f9', card: '#ffffff', half: false },
                { id: 'dark', label: 'Dark', icon: Moon, bg: '#0b1120', card: '#1e293b', half: false },
                { id: 'system', label: 'System', icon: Monitor, half: true },
              ].map((t) => {
                const Icon = t.icon;
                return (
                  <button
                    key={t.id}
                    type="button"
                    role="radio"
                    aria-checked={s.theme === t.id}
                    className={`prof-theme-card ${s.theme === t.id ? 'active' : ''}`}
                    onClick={() => patchSetting({ theme: t.id })}
                    onKeyDown={onRadioKey(themeIds, s.theme, (next) => patchSetting({ theme: next }))}
                  >
                    <span className="prof-swatch-preview" aria-hidden="true">
                      {t.half ? (
                        <>
                          <span style={{ flex: 1, background: '#f6f7f9' }} />
                          <span style={{ flex: 1, background: '#0b1120' }} />
                        </>
                      ) : (
                        <>
                          <span style={{ width: '30%', background: t.bg }} />
                          <span style={{ flex: 1, background: t.card }} />
                        </>
                      )}
                    </span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      <Icon size={13} /> {t.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="prof-row-title" style={{ marginBottom: 8 }}>Accent color</div>
            <div className="prof-accent-row" role="radiogroup" aria-label="Accent color">
              {ACCENTS.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  role="radio"
                  aria-checked={s.accent === a.id}
                  className={`prof-accent-btn ${s.accent === a.id ? 'active' : ''}`}
                  onClick={() => patchSetting({ accent: a.id })}
                  onKeyDown={onRadioKey(accentIds, s.accent, (next) => patchSetting({ accent: next }))}
                >
                  <span className="prof-accent-dot" style={{ background: a.color }} />
                  {a.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="prof-row">
              <div>
                <div className="prof-row-title">Table density</div>
                <div className="prof-row-desc">Choose tighter rows to fit more holdings on screen.</div>
              </div>
              <div className="segmented" role="radiogroup" aria-label="Layout density">
                <button
                  type="button"
                  role="radio"
                  aria-checked={s.density === 'comfortable'}
                  className={`seg-btn ${s.density === 'comfortable' ? 'active' : ''}`}
                  onClick={() => patchSetting({ density: 'comfortable' })}
                  onKeyDown={onRadioKey(densityIds, s.density, (next) => patchSetting({ density: next }))}
                >
                  Comfortable
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={s.density === 'compact'}
                  className={`seg-btn ${s.density === 'compact' ? 'active' : ''}`}
                  onClick={() => patchSetting({ density: 'compact' })}
                  onKeyDown={onRadioKey(densityIds, s.density, (next) => patchSetting({ density: next }))}
                >
                  Compact
                </button>
              </div>
            </div>

            <div className="prof-row">
              <div>
                <div className="prof-row-title">
                  <EyeOff size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} />
                  Privacy mode
                </div>
                <div className="prof-row-desc">Blur headline portfolio balances until you hover over them.</div>
              </div>
              <label className="check-label">
                <input type="checkbox" checked={s.privacyMode} onChange={(e) => patchSetting({ privacyMode: e.target.checked })} />
                <span>{s.privacyMode ? 'On' : 'Off'}</span>
              </label>
            </div>
          </div>
        </div>
      </section>

      {/* Markets & Live Data */}
      <section className="sheet">
        <div className="sheet-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <SlidersHorizontal size={16} className="muted" />
            <h2 className="sheet-title">Markets &amp; live data</h2>
          </div>
        </div>
        <div className="sheet-body">
          <div className="prof-row">
            <div>
              <div className="prof-row-title">Default landing tab</div>
              <div className="prof-row-desc">Which section opens first when you load Meridian.</div>
            </div>
            <select className="select" value={s.defaultTab} onChange={(e) => patchSetting({ defaultTab: e.target.value })} aria-label="Default landing tab">
              {NAV_GROUPS.map((g) => (
                <optgroup key={g.id} label={g.label}>
                  {g.items.map((it) => (
                    <option key={it.id} value={it.id}>{it.label}</option>
                  ))}
                </optgroup>
              ))}
              <optgroup label="Academy">
                <option value="learn">Market Academy</option>
              </optgroup>
            </select>
          </div>

          <div className="prof-row">
            <div>
              <div className="prof-row-title">Default market view</div>
              <div className="prof-row-desc">Scope KPIs and tables on sign-in.</div>
            </div>
            <div className="segmented" role="radiogroup" aria-label="Default market view">
              {[
                ['ALL', 'All'],
                ['IN', 'India'],
                ['US', 'US'],
              ].map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={s.defaultMarket === k}
                  className={`seg-btn ${s.defaultMarket === k ? 'active' : ''}`}
                  onClick={() => patchSetting({ defaultMarket: k })}
                  onKeyDown={onRadioKey(['ALL', 'IN', 'US'], s.defaultMarket, (v) => patchSetting({ defaultMarket: v }))}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          <div className="prof-row">
            <div>
              <div className="prof-row-title">US stock display currency</div>
              <div className="prof-row-desc">Show US prices and P&amp;L in USD or converted INR.</div>
            </div>
            <div className="segmented" role="radiogroup" aria-label="US currency">
              {[
                ['USD', '$ USD'],
                ['INR', '₹ INR'],
              ].map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={s.usCurrency === k}
                  className={`seg-btn ${s.usCurrency === k ? 'active' : ''}`}
                  onClick={() => patchSetting({ usCurrency: k })}
                  onKeyDown={onRadioKey(['USD', 'INR'], s.usCurrency, (v) => patchSetting({ usCurrency: v }))}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          <div className="prof-row">
            <div>
              <div className="prof-row-title">Live price auto-refresh</div>
              <div className="prof-row-desc">Runs quietly while India or US markets are open.</div>
            </div>
            <select className="select" value={s.priceIntervalMin} onChange={(e) => patchSetting({ priceIntervalMin: Number(e.target.value) })} aria-label="Live price auto-refresh interval">
              <option value={0}>Off (manual only)</option>
              <option value={2}>Every 2 minutes</option>
              <option value={5}>Every 5 minutes</option>
              <option value={10}>Every 10 minutes</option>
              <option value={15}>Every 15 minutes</option>
            </select>
          </div>

          <div className="prof-row">
            <div>
              <div className="prof-row-title">Toast notifications</div>
              <div className="prof-row-desc">Show brief confirmation banners after saves and syncs.</div>
            </div>
            <label className="check-label">
              <input type="checkbox" checked={s.showToasts} onChange={(e) => patchSetting({ showToasts: e.target.checked })} />
              <span>{s.showToasts ? 'Enabled' : 'Muted'}</span>
            </label>
          </div>
        </div>
      </section>

      {/* Chart Preferences */}
      <section className="sheet">
        <div className="sheet-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <LineChart size={16} className="muted" />
            <h2 className="sheet-title">Chart preferences</h2>
          </div>
        </div>
        <div className="sheet-body">
          <div className="prof-row">
            <div>
              <div className="prof-row-title">Default chart style</div>
              <div className="prof-row-desc">Line area chart or OHLC candlesticks.</div>
            </div>
            <div className="segmented" role="radiogroup" aria-label="Default chart style">
              {[
                ['line', 'Line'],
                ['candles', 'Candles'],
              ].map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={s.chartType === k}
                  className={`seg-btn ${s.chartType === k ? 'active' : ''}`}
                  onClick={() => patchSetting({ chartType: k })}
                  onKeyDown={onRadioKey(['line', 'candles'], s.chartType, (v) => patchSetting({ chartType: v }))}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          <div className="prof-row">
            <div>
              <div className="prof-row-title">Default timeframe</div>
              <div className="prof-row-desc">Range shown when opening any stock chart.</div>
            </div>
            <div className="segmented" role="radiogroup" aria-label="Default chart timeframe">
              {['1M', '3M', '6M', '1Y'].map((r) => (
                <button
                  key={r}
                  type="button"
                  role="radio"
                  aria-checked={s.chartRange === r}
                  className={`seg-btn ${s.chartRange === r ? 'active' : ''}`}
                  onClick={() => patchSetting({ chartRange: r })}
                  onKeyDown={onRadioKey(['1M', '3M', '6M', '1Y'], s.chartRange, (v) => patchSetting({ chartRange: v }))}
                >
                  {r}
                </button>
              ))}
            </div>
          </div>

          <div style={{ paddingTop: 12 }}>
            <div className="prof-row-title" style={{ marginBottom: 8 }}>Default overlays</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 'var(--text-xs)' }}>
              <label className="check-label">
                <input type="checkbox" checked={s.showFibonacci} onChange={(e) => patchSetting({ showFibonacci: e.target.checked })} />
                <span>Fibonacci retracements &amp; golden pocket (38.2%–61.8%)</span>
              </label>
              <label className="check-label">
                <input type="checkbox" checked={s.showSrLevels} onChange={(e) => patchSetting({ showSrLevels: e.target.checked })} />
                <span>Support &amp; Resistance zones (R1/R2, S1/S2) and Stop-loss</span>
              </label>
              <label className="check-label">
                <input type="checkbox" checked={s.showSma50} onChange={(e) => patchSetting({ showSma50: e.target.checked })} />
                <span>SMA 50 moving average</span>
              </label>
              <label className="check-label">
                <input type="checkbox" checked={s.showBollinger} onChange={(e) => patchSetting({ showBollinger: e.target.checked })} />
                <span>Bollinger Bands (20, 2)</span>
              </label>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
