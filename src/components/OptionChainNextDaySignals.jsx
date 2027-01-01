import React, { memo } from 'react';
import {
  ArrowRight,
  CalendarClock,
  Compass,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { fmtDateTime, fmtIsoDayShort } from '../utils/format';
import {
  fmtOc2 as fmt2,
  fmtOcStrike as fmtStrike,
  ocToneCls as toneCls,
} from '../utils/optionChainFormat';
import { optNum } from '../utils/safePrimitives';

function SignalIndexCard({ item, isActiveSymbol, onSelectSymbol }) {
  if (!item) {
    return (
      <div className="oc-nd-card oc-nd-card-empty">
        <p>Option chain data unavailable for this index.</p>
      </div>
    );
  }
  const chg = optNum(item.spotChange);
  const chgCls = chg == null ? '' : (chg >= 0 ? 'pos' : 'neg');
  const score = optNum(item.score) ?? 0;
  const scoreCls = score > 10 ? 'pos' : (score < -10 ? 'neg' : '');
  const lv = item.levels || {};
  const netGex = optNum(item.netGexCr) ?? 0;

  return (
    <article className={`oc-nd-card oc-nd-${item.tone || 'accent'}${isActiveSymbol ? ' active' : ''}`}>
      <div className="oc-nd-card-head">
        <div>
          <div className="oc-nd-sym-row">
            <h4>{item.label}</h4>
            {item.expiry && <span className="oc-mini-pill">Exp {fmtIsoDayShort(item.expiry)}</span>}
            <span className={`oc-mini-pill ${toneCls(item.tone)}`}>{item.confidence} Conf.</span>
          </div>
          <div className="oc-nd-spot-line num">
            <strong>{fmt2(item.spot)}</strong>
            <span className={chgCls}>
              {fmt2(item.spotChange, true)} ({item.spotChangePct != null ? `${item.spotChangePct >= 0 ? '+' : ''}${item.spotChangePct.toFixed(2)}%` : '—'})
            </span>
            {item.futureBasisPts != null && (
              <span className="oc-nd-muted">· Fut Basis {fmt2(item.futureBasisPts, true)}</span>
            )}
          </div>
        </div>
        <div className="oc-nd-verdict-col">
          <span className={`oc-nd-signal-badge ${toneCls(item.tone)}`}>{item.signal}</span>
          <span className={`oc-nd-score num ${scoreCls}`}>
            Score {score > 0 ? `+${score}` : score} / 100
          </span>
        </div>
      </div>

      <div className="oc-nd-bias-bar">
        <span><strong>Opening Bias:</strong> {item.openingBias}</span>
        <span className="num">
          <strong>Next-Day 1σ Band:</strong> {fmtStrike(item.projectedRange?.low)} – {fmtStrike(item.projectedRange?.high)}
          {item.dailyMovePts != null ? ` (±${item.dailyMovePts} pts / ±${item.dailyMovePct?.toFixed(2) ?? '—'}%)` : ''}
        </span>
      </div>

      {/* 3-Column Actionable Next-Day Spot Triggers */}
      <div className="oc-nd-triggers num">
        <div className="oc-nd-trig oc-nd-trig-bull">
          <div className="oc-nd-trig-head pos"><TrendingUp size={13} /> Bullish Above {fmtStrike(lv.bullTrigger)}</div>
          <div className="oc-nd-trig-row"><span>Targets</span><strong>{fmtStrike(lv.bullTarget1)} → {fmtStrike(lv.bullTarget2)}</strong></div>
          <div className="oc-nd-trig-row"><span>Invalidation</span><strong>&lt; {fmtStrike(lv.bullStop)}</strong></div>
        </div>

        <div className="oc-nd-trig oc-nd-trig-mid">
          <div className="oc-nd-trig-head"><Compass size={13} /> Magnet & OI Corridor</div>
          <div className="oc-nd-trig-row"><span>Max Pain</span><strong>{fmtStrike(item.maxPainStrike)} ({fmt2(item.maxPainDistPts, true)})</strong></div>
          <div className="oc-nd-trig-row"><span>Walls (S / R)</span><strong>{fmtStrike(item.supportWall)} / {fmtStrike(item.resistanceWall)}</strong></div>
          <div className="oc-nd-trig-row"><span>PCR / GEX</span><strong>{item.pcrNear != null ? item.pcrNear.toFixed(2) : '—'} · {netGex >= 0 ? '+' : '−'}₹{Math.abs(netGex).toFixed(0)}Cr</strong></div>
        </div>

        <div className="oc-nd-trig oc-nd-trig-bear">
          <div className="oc-nd-trig-head neg"><TrendingDown size={13} /> Bearish Below {fmtStrike(lv.bearTrigger)}</div>
          <div className="oc-nd-trig-row"><span>Targets</span><strong>{fmtStrike(lv.bearTarget1)} → {fmtStrike(lv.bearTarget2)}</strong></div>
          <div className="oc-nd-trig-row"><span>Invalidation</span><strong>&gt; {fmtStrike(lv.bearStop)}</strong></div>
        </div>
      </div>

      {/* Key Quantitative Drivers */}
      {Array.isArray(item.drivers) && item.drivers.length > 0 && (
        <ul className="oc-nd-drivers">
          {item.drivers.map((d, idx) => (
            <li key={idx}>{d}</li>
          ))}
        </ul>
      )}

      <div className="oc-nd-card-foot">
        <span className="oc-nd-playbook">
          <ShieldAlert size={12} /> <strong>Setup:</strong> {item.preferredPlaybook}
        </span>
        {onSelectSymbol && (
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => onSelectSymbol(item.symbol)}
            disabled={isActiveSymbol}
          >
            <span>{isActiveSymbol ? 'Viewing Chain' : `Open ${item.symbol} Chain`}</span>
            {!isActiveSymbol && <ArrowRight size={12} />}
          </button>
        )}
      </div>
    </article>
  );
}

const OptionChainNextDaySignals = memo(function OptionChainNextDaySignals({
  brief,
  schedule,
  loading = false,
  refreshing = false,
  activeSymbol = 'NIFTY',
  onSelectSymbol,
  onRefresh,
}) {
  const isPostCloseAuto = brief?.triggerSource === 'scheduled_1600';
  const nextSessionLabel = brief?.nextTradingDay ? fmtIsoDayShort(brief.nextTradingDay) : 'Next NSE Session';

  return (
    <section className="oc-section-box oc-nd-wrap" aria-label="Next-Day Nifty and BankNifty Option Chain Signals">
      <div className="oc-nd-top">
        <div>
          <div className="oc-nd-title-row">
            <h3><Sparkles size={16} /> Next-Day Spot Signals — NIFTY 50 &amp; BANKNIFTY</h3>
            <span className="oc-mini-pill oc-tone-accent">For {nextSessionLabel}</span>
            <span className={`oc-mini-pill ${schedule?.ranTodayScheduled ? 'oc-tone-profit' : 'oc-tone-muted'}`}>
              <CalendarClock size={11} /> Auto 16:00 IST (30m post-close)
            </span>
          </div>
          <p className="oc-nd-sub">
            Dual-index next-day spot direction, breakout/breakdown levels, OI corridor, and dealer gamma read — scheduled automatically every trading day at 16:00 IST (30 minutes after NSE close).
          </p>
        </div>

        <div className="oc-nd-actions">
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={() => onRefresh?.()}
            disabled={refreshing}
            title="Analyze both NIFTY 50 & BANKNIFTY option chains right now and refresh next-day signals"
          >
            {refreshing ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />}
            <span>{refreshing ? 'Analyzing Both…' : 'Analyze Both Now'}</span>
          </button>
        </div>
      </div>

      <div className="oc-nd-sched-strip num">
        <span>
          Last Generated: <strong>{brief?.generatedAt ? fmtDateTime(brief.generatedAt) : 'Not generated yet'}</strong>
          {brief?.triggerSource && (
            <> ({isPostCloseAuto ? '16:00 IST Post-Close Auto' : 'Manual Run'})</>
          )}
        </span>
        {schedule?.nextScheduledRunIst && (
          <span>Next Auto Run: <strong>{schedule.nextScheduledRunIst}</strong></span>
        )}
        {brief?.sessionDay && (
          <span>Session Base: <strong>{fmtIsoDayShort(brief.sessionDay)}</strong></span>
        )}
      </div>

      {loading && !brief ? (
        <div className="oc-nd-empty">
          <Loader2 size={16} className="spin" />
          <span>Loading Next-Day Nifty &amp; BankNifty Option Chain signals…</span>
        </div>
      ) : !brief ? (
        <div className="oc-nd-empty">
          <span>No post-close Next-Day Signals stored yet. They run automatically at <strong>16:00 IST</strong> (30 min post NSE close), or click <strong>Analyze Both Now</strong> to generate immediately.</span>
        </div>
      ) : (
        <>
          {brief.crossIndex?.headline && (
            <div className={`oc-nd-cross ${toneCls(brief.crossIndex.tone)}`}>
              <div className="oc-nd-cross-head">
                <strong>{brief.crossIndex.headline}</strong>
                {brief.crossIndex.leader && <span className="oc-mini-pill">Relative Strength: {brief.crossIndex.leader}</span>}
              </div>
              {brief.crossIndex.detail && <p>{brief.crossIndex.detail}</p>}
            </div>
          )}

          <div className="oc-nd-grid">
            <SignalIndexCard
              item={brief.nifty}
              isActiveSymbol={activeSymbol === 'NIFTY'}
              onSelectSymbol={onSelectSymbol}
            />
            <SignalIndexCard
              item={brief.banknifty}
              isActiveSymbol={activeSymbol === 'BANKNIFTY'}
              onSelectSymbol={onSelectSymbol}
            />
          </div>
        </>
      )}
    </section>
  );
});

export default OptionChainNextDaySignals;
