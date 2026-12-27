import React, { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BarChart3,
  Check,
  GitCompareArrows,
  Globe2,
  GraduationCap,
  Link2,
  Palette,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import BrandMark from './BrandMark';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { useMountedRef } from '../hooks/useMountedRef';
import { THEME_ACCENTS as ACCENTS } from '../utils/format';

const EXP_LEVELS = [
  { id: 'beginner', label: 'Beginner', desc: 'New to stocks. Show me clear basics, ratios, and Market Academy tips.' },
  { id: 'intermediate', label: 'Intermediate', desc: 'Comfortable with orders & charts. Focus on patterns, peers, and risk.' },
  { id: 'advanced', label: 'Advanced', desc: 'Active multi-market investor. Jump straight into signals, Fib & analytics.' },
];

export default function OnboardingWizard({
  user,
  settings,
  onPreviewSettings,
  onComplete,
}) {
  const [step, setStep] = useState(0); // 0..3
  const [name, setName] = useState(user?.name || '');
  const [exp, setExp] = useState('intermediate');
  const onRadioKey = (list, curId, onSelect) => (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowDown' && e.key !== 'ArrowLeft' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const curIdx = list.indexOf(curId);
    const baseIdx = curIdx >= 0 ? curIdx : 0;
    const delta = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1;
    const nextIdx = (baseIdx + delta + list.length) % list.length;
    onSelect(list[nextIdx]);
    const group = e.currentTarget.closest('[role="radiogroup"]');
    const radios = group ? group.querySelectorAll('[role="radio"]') : null;
    if (radios && radios[nextIdx]) radios[nextIdx].focus();
  };
  const expIds = EXP_LEVELS.map((lv) => lv.id);
  const marketIds = ['ALL', 'IN', 'US'];
  const currencyIds = ['USD', 'INR'];
  const themeIds = ['light', 'dark', 'system'];
  const accentIds = ACCENTS.map((a) => a.id);
  const chartTypeIds = ['candles', 'line'];
  const [draft, setDraft] = useState({
    defaultMarket: settings?.defaultMarket || 'ALL',
    usCurrency: settings?.usCurrency || 'USD',
    priceIntervalMin: settings?.priceIntervalMin ?? 5,
    theme: settings?.theme || 'system',
    accent: settings?.accent || 'cobalt',
    chartType: settings?.chartType || 'candles',
    showFibonacci: settings?.showFibonacci ?? true,
    showSrLevels: settings?.showSrLevels ?? true,
    showSma50: settings?.showSma50 ?? true,
    privacyMode: settings?.privacyMode ?? false,
  });
  const [saving, setSaving] = useState(false);
  const mountedRef = useMountedRef();

  const rawName = (name || '').trim() || (user?.name || '').trim() || (user?.email?.split('@')[0] || '').trim() || 'there';
  const firstName = rawName.split(/\s+/)[0];

  const patch = (next) => {
    const merged = { ...draft, ...next };
    setDraft(merged);
    if (onPreviewSettings) onPreviewSettings(merged);
  };

  const finish = async (action = 'explore') => {
    if (saving) return;
    setSaving(true);
    try {
      await onComplete({
        name: name.trim() || user?.name,
        settings: { ...draft, onboardingCompleted: true },
        action,
      });
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };

  useEscapeKey(() => finish('skip'), !saving);

  const stepsMeta = [
    { label: 'Welcome', icon: UserCheck },
    { label: 'Markets', icon: Globe2 },
    { label: 'Style & charts', icon: Palette },
    { label: 'Ready', icon: Sparkles },
  ];

  return (
    <div className="modal-backdrop ob-backdrop" role="dialog" aria-modal="true" aria-label="Meridian onboarding wizard">
      <div className="modal-card ob-card">
        <div className="ob-top">
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <BrandMark size={24} />
          </div>
          <div className="ob-stepper" role="group" aria-label="Setup progress">
            {stepsMeta.map((s, i) => (
              <button
                key={s.label}
                type="button"
                className={`ob-step-dot ${i === step ? 'active' : i < step ? 'done' : ''}`}
                onClick={() => i <= step && setStep(i)}
                disabled={i > step}
                aria-label={`Step ${i + 1}: ${s.label}`}
                aria-current={i === step ? 'step' : undefined}
                title={s.label}
              >
                {i < step ? <Check size={11} aria-hidden="true" /> : i + 1}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="btn btn-ghost"
            style={{ fontSize: 'var(--text-xs)', padding: '4px 8px' }}
            onClick={() => finish('skip')}
            disabled={saving}
          >
            Skip
          </button>
        </div>

        <div className="ob-body">
          {step === 0 && (
            <div className="ob-pane">
              <div className="ob-eyebrow">Step 1 of 4 · Welcome</div>
              <h2 className="ob-title">Welcome to Meridian, {firstName}</h2>
              <p className="ob-desc">
                Your local-first India &amp; US portfolio workbench. Let us take 30 seconds to personalize your markets, theme, and chart defaults.
              </p>

              <div className="field" style={{ marginTop: 6 }}>
                <label htmlFor="ob-name">Display name</label>
                <input
                  id="ob-name"
                  type="text"
                  className="input"
                  value={name}
                  maxLength={80}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="How should we greet you?"
                />
              </div>

              <div className="field" style={{ marginTop: 6 }}>
                <label>Experience level (optional)</label>
                <div className="ob-choice-grid" role="radiogroup" aria-label="Experience level">
                  {EXP_LEVELS.map((lv) => (
                    <button
                      key={lv.id}
                      type="button"
                      role="radio"
                      aria-checked={exp === lv.id}
                      className={`ob-choice ${exp === lv.id ? 'active' : ''}`}
                      onKeyDown={onRadioKey(expIds, exp, setExp)}
                      onClick={() => setExp(lv.id)}
                    >
                      <strong>{lv.label}</strong>
                      <span>{lv.desc}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="ob-pane">
              <div className="ob-eyebrow">Step 2 of 4 · Markets &amp; Currency</div>
              <h2 className="ob-title">Where do you invest?</h2>
              <p className="ob-desc">
                You can switch between markets and currencies anytime from the top bar.
              </p>

              <div className="field">
                <label>Default market filter</label>
                <div className="ob-choice-grid" role="radiogroup" aria-label="Default market filter">
                  {[
                    ['ALL', 'India & US', 'Combined view across NSE, BSE, NASDAQ & NYSE'],
                    ['IN', 'India only', 'Focus on NSE & BSE holdings and INR cash'],
                    ['US', 'US only', 'Focus on NASDAQ & NYSE holdings'],
                  ].map(([k, lbl, desc]) => (
                    <button
                      key={k}
                      type="button"
                      role="radio"
                      aria-checked={draft.defaultMarket === k}
                      className={`ob-choice ${draft.defaultMarket === k ? 'active' : ''}`}
                      onKeyDown={onRadioKey(marketIds, draft.defaultMarket, (v) => patch({ defaultMarket: v }))}
                      onClick={() => patch({ defaultMarket: k })}
                    >
                      <strong>{lbl}</strong>
                      <span>{desc}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="ob-row-2">
                <div className="field">
                  <label>Show US stock prices in</label>
                  <div className="segmented" role="radiogroup" aria-label="Show US stock prices in" style={{ width: '100%' }}>
                    <button type="button" role="radio" aria-checked={draft.usCurrency === 'USD'} className={`seg-btn ${draft.usCurrency === 'USD' ? 'active' : ''}`} style={{ flex: 1 }} onKeyDown={onRadioKey(currencyIds, draft.usCurrency, (v) => patch({ usCurrency: v }))} onClick={() => patch({ usCurrency: 'USD' })}>
                      US: $ USD
                    </button>
                    <button type="button" role="radio" aria-checked={draft.usCurrency === 'INR'} className={`seg-btn ${draft.usCurrency === 'INR' ? 'active' : ''}`} style={{ flex: 1 }} onKeyDown={onRadioKey(currencyIds, draft.usCurrency, (v) => patch({ usCurrency: v }))} onClick={() => patch({ usCurrency: 'INR' })}>
                      US: ₹ INR
                    </button>
                  </div>
                </div>
                <div className="field">
                  <label htmlFor="ob-interval">Live price auto-refresh</label>
                  <select
                    id="ob-interval"
                    className="select"
                    value={draft.priceIntervalMin}
                    onChange={(e) => patch({ priceIntervalMin: Number(e.target.value) })}
                  >
                    <option value={0}>Off (manual only)</option>
                    <option value={2}>Every 2 minutes</option>
                    <option value={5}>Every 5 minutes (recommended)</option>
                    <option value={10}>Every 10 minutes</option>
                    <option value={15}>Every 15 minutes</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="ob-pane">
              <div className="ob-eyebrow">Step 3 of 4 · Appearance &amp; Charts</div>
              <h2 className="ob-title">Make it look yours</h2>
              <p className="ob-desc">
                Changes preview live right away. You can tweak everything later in Profile &amp; settings.
              </p>

              <div className="field">
                <label>Theme</label>
                <div className="segmented" role="radiogroup" aria-label="Theme" style={{ width: '100%' }}>
                  {[['light', 'Light'], ['dark', 'Dark'], ['system', 'System']].map(([k, lbl]) => (
                    <button key={k} type="button" role="radio" aria-checked={draft.theme === k} className={`seg-btn ${draft.theme === k ? 'active' : ''}`} style={{ flex: 1 }} onKeyDown={onRadioKey(themeIds, draft.theme, (v) => patch({ theme: v }))} onClick={() => patch({ theme: k })}>
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>

              <div className="field">
                <label>Accent color</label>
                <div className="ob-swatches" role="radiogroup" aria-label="Accent color">
                  {ACCENTS.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      role="radio"
                      aria-checked={draft.accent === a.id}
                      className={`ob-swatch ${draft.accent === a.id ? 'active' : ''}`}
                      onKeyDown={onRadioKey(accentIds, draft.accent, (v) => patch({ accent: v }))}
                      onClick={() => patch({ accent: a.id })}
                      title={a.label}
                    >
                      <span style={{ background: a.color }} />
                      <span>{a.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="ob-row-2">
                <div className="field">
                  <label>Default chart style</label>
                  <div className="segmented" role="radiogroup" aria-label="Default chart style" style={{ width: '100%' }}>
                    <button type="button" role="radio" aria-checked={draft.chartType === 'candles'} className={`seg-btn ${draft.chartType === 'candles' ? 'active' : ''}`} style={{ flex: 1 }} onKeyDown={onRadioKey(chartTypeIds, draft.chartType, (v) => patch({ chartType: v }))} onClick={() => patch({ chartType: 'candles' })}>
                      Candlesticks
                    </button>
                    <button type="button" role="radio" aria-checked={draft.chartType === 'line'} className={`seg-btn ${draft.chartType === 'line' ? 'active' : ''}`} style={{ flex: 1 }} onKeyDown={onRadioKey(chartTypeIds, draft.chartType, (v) => patch({ chartType: v }))} onClick={() => patch({ chartType: 'line' })}>
                      Line
                    </button>
                  </div>
                </div>
                <div className="field">
                  <label>Default overlays</label>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, paddingTop: 6 }}>
                    <label className="check-label" style={{ fontSize: 'var(--text-xs)' }}>
                      <input type="checkbox" checked={draft.showSrLevels} onChange={(e) => patch({ showSrLevels: e.target.checked })} />
                      S/R &amp; SL
                    </label>
                    <label className="check-label" style={{ fontSize: 'var(--text-xs)' }}>
                      <input type="checkbox" checked={draft.showFibonacci} onChange={(e) => patch({ showFibonacci: e.target.checked })} />
                      Fibonacci
                    </label>
                    <label className="check-label" style={{ fontSize: 'var(--text-xs)' }}>
                      <input type="checkbox" checked={draft.showSma50} onChange={(e) => patch({ showSma50: e.target.checked })} />
                      SMA 50
                    </label>
                    <label className="check-label" style={{ fontSize: 'var(--text-xs)' }}>
                      <input type="checkbox" checked={draft.privacyMode} onChange={(e) => patch({ privacyMode: e.target.checked })} />
                      Privacy blur
                    </label>
                  </div>
                </div>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="ob-pane">
              <div className="ob-eyebrow">Step 4 of 4 · Ready to launch</div>
              <h2 className="ob-title">You are all set, {firstName}</h2>
              <p className="ob-desc">
                Here is what you can explore once you connect a broker or jump into the workspace:
              </p>

              <div className="ob-tour-grid">
                <div className="ob-tour-item">
                  <BarChart3 size={16} />
                  <div>
                    <strong>16+ Technicals &amp; Chart Patterns</strong>
                    <span>Auto-detected wedges, double bottoms, rounding bottoms &amp; Fibonacci overlaid directly on charts.</span>
                  </div>
                </div>
                <div className="ob-tour-item">
                  <GitCompareArrows size={16} />
                  <div>
                    <strong>Sector Peers &amp; Compare</strong>
                    <span>Benchmark any stock against sector medians and share full PNG or tabular comparisons.</span>
                  </div>
                </div>
                <div className="ob-tour-item">
                  <Sparkles size={16} />
                  <div>
                    <strong>Ask Meridian Bot (⌘J)</strong>
                    <span>Query your portfolio in plain English for gainers, RSI filters, patterns, IPOs &amp; dividends.</span>
                  </div>
                </div>
                <div className="ob-tour-item">
                  <GraduationCap size={16} />
                  <div>
                    <strong>Market Academy</strong>
                    <span>30 Beginner-to-Advanced lessons with visual snapshots, quizzes &amp; live portfolio examples.</span>
                  </div>
                </div>
              </div>

              <div className="ob-finish-actions">
                <button type="button" className="btn btn-primary" onClick={() => finish('connect')} disabled={saving}>
                  <Link2 size={14} /> Connect my broker (Zerodha / INDmoney / CSV)
                </button>
                {exp === 'beginner' && (
                  <button type="button" className="btn" onClick={() => finish('learn')} disabled={saving}>
                    <GraduationCap size={14} /> Start in Market Academy
                  </button>
                )}
                <button type="button" className="btn btn-ghost" onClick={() => finish('explore')} disabled={saving}>
                  Explore workspace first
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="ob-foot">
          {step > 0 ? (
            <button type="button" className="btn" onClick={() => setStep((s) => s - 1)}>
              <ArrowLeft size={14} /> Back
            </button>
          ) : (
            <span className="muted" style={{ fontSize: '0.72rem' }}>All data stays local in SQLite</span>
          )}
          {step < 3 && (
            <button type="button" className="btn btn-primary" onClick={() => setStep((s) => s + 1)}>
              Continue <ArrowRight size={14} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
