import React from 'react';
import { Radio, Link2, Loader2, RefreshCw } from 'lucide-react';
import InfoTip from './InfoTip';
import PortfolioSearch from './PortfolioSearch';
import { fmtInr, fmtLakh, fmtPct, fmtUsd } from '../utils/format';
import { optNum, safePositiveFx } from '../utils/safePrimitives';

function fmtRefreshClock(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });
}

function MarketAndKpiBar({
  anyBrokerSyncing,
  brokers,
  connectedBrokerCount,
  setShowZerodhaModal,
  tab,
  marketCounts,
  marketFilter,
  setMarketFilter,
  portfolio,
  activePortfolio,
  summary,
  isUsOnly,
  showKpiUsd,
  usCurrency,
  handleSetUsCurrency,
  fxRate,
  fxUpdatedAt,
  fxSource,
  fxRefreshing,
  onRefreshFx,
  openLoser,
  autoFetchEnabled,
  marketStatus,
  usMarketStatus,
  handleRefreshPrices,
  pricesRefreshing,
  pricesUpdatedAt,
  pricesMeta = {},
  priceIntervalMin,
  onChangePriceInterval,
  autoRefreshPaused,
  kiteSessionActive = false,
  liveStreamEnabled = false,
  liveStreamStatus = null,
  onToggleLiveStream = null,
}) {
  const safeFx = safePositiveFx(fxRate, 86);
  const refreshedClock = fmtRefreshClock(pricesUpdatedAt);
  const fxClock = fmtRefreshClock(fxUpdatedAt);
  return (
    <>
        {anyBrokerSyncing && (
          <div className="sync-banner" role="status">
            <Loader2 size={15} className="spin" />
            <span>
              Syncing fresh data from{' '}
              <strong>
                {Object.values(brokers)
                  .filter((b) => b?.status === 'syncing')
                  .map((b) => b.label || 'broker')
                  .join(', ')}
              </strong>{' '}
              in the background. This view refreshes automatically once complete.
            </span>
          </div>
        )}
        {connectedBrokerCount === 0 && (
          <div className="connect-banner">
            <span>No broker connected yet. Connect Zerodha, INDmoney, Groww, or upload a CSV to sync your portfolio.</span>
            <button type="button" className="btn btn-primary" onClick={() => setShowZerodhaModal(true)}>
              <Link2 size={14} /> Connect brokers
            </button>
          </div>
        )}
        {!['profile', 'learn', 'admin', 'networth', 'alerts', 'earnings', 'brief', 'intelligence', 'wealth', 'pulse', 'indices', 'analytics', 'tax', 'compare', 'holidays', 'globalcues', 'intraday'].includes(tab) && marketCounts.all > 0 && (
          <div className="market-bar" role="group" aria-label="Filter by market">
            <div className="segmented" role="tablist" aria-label="Market">
              {[
                ['ALL', `All markets (${marketCounts.all})`],
                ['IN', `India (${marketCounts.inCount})`],
                ['US', `US (${marketCounts.usCount})`],
              ].map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  role="tab"
                  aria-selected={marketFilter === k}
                  className={`seg-btn ${marketFilter === k ? 'active' : ''}`}
                  title={k === 'ALL' ? 'Show combined India and US holdings' : k === 'IN' ? 'Filter to India (NSE/BSE) holdings only' : 'Filter to US (NASDAQ/NYSE) holdings only'}
                  onClick={() => setMarketFilter(k)}
                >
                  {label}
                </button>
              ))}
            </div>
            <PortfolioSearch
              holdings={portfolio.holdings || []}
              usCurrency={usCurrency}
              fxRate={safeFx}
              onSelect={openLoser}
            />
            <div className="market-bar-right">
              <div style={{ display: 'inline-flex', alignItems: 'center', flexWrap: 'wrap', gap: 4 }}>
                <button
                  type="button"
                  className="btn"
                  style={{ padding: '4px 10px', fontSize: 'var(--text-xs)' }}
                  onClick={() => {
                    const inOpen = marketStatus?.state === 'open';
                    const usOpen = usMarketStatus?.state === 'open';
                    const incIn = marketFilter === 'US' ? false : (!autoFetchEnabled || marketFilter === 'IN' || inOpen || !usOpen);
                    const incUs = marketFilter === 'IN' ? false : (!autoFetchEnabled || marketFilter === 'US' || usOpen || !inOpen);
                    handleRefreshPrices({ silent: false, mode: 'manual', includeIn: incIn, includeUs: incUs });
                  }}
                  disabled={pricesRefreshing}
                  title={
                    refreshedClock
                      ? `Last refreshed ${refreshedClock} IST${pricesMeta?.markets?.length ? ` (${pricesMeta.markets.join('/')})` : ''} · ${priceIntervalMin ? `Auto-refreshes every ${priceIntervalMin}m while market is open` : 'Auto-refresh off'}`
                      : 'Refresh live prices for portfolio & Nifty 50/100/500'
                  }
                >
                  {pricesRefreshing ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />}
                  {pricesRefreshing
                    ? 'Refreshing...'
                    : refreshedClock
                    ? `Prices ${refreshedClock}${pricesMeta?.markets?.length ? ` · ${pricesMeta.markets.join('/')}` : ''}`
                    : 'Refresh prices'}
                </button>
                <select
                  className="select"
                  value={priceIntervalMin}
                  onChange={(e) => {
                    onChangePriceInterval?.(Number(e.target.value));
                  }}
                  aria-label="Live price auto-refresh interval"
                  title={autoRefreshPaused ? 'Auto-refresh paused after auth error — click Refresh to resume' : 'Auto-refresh interval while market is open'}
                  style={{
                    padding: '0 8px',
                    height: 32,
                    minHeight: 32,
                    lineHeight: '30px',
                    fontSize: '0.72rem',
                    minWidth: 0,
                    borderColor: autoRefreshPaused ? '#f59e0b' : undefined,
                  }}
                >
                  <option value={0}>Auto: Off</option>
                  <option value={2}>Every 2m</option>
                  <option value={5}>Every 5m</option>
                  <option value={10}>Every 10m</option>
                  <option value={15}>Every 15m</option>
                </select>
                {kiteSessionActive && onToggleLiveStream && (() => {
                  const activeMkts = Array.isArray(liveStreamStatus?.activeMarkets) && liveStreamStatus.activeMarkets.length
                    ? liveStreamStatus.activeMarkets
                    : (usMarketStatus?.state === 'open' || usMarketStatus?.state === 'preopen'
                        ? (marketStatus?.state === 'open' || marketStatus?.state === 'preopen' ? ['IN', 'US'] : ['US'])
                        : ['IN']);
                  const mktTag = activeMkts.join('+');
                  const providerLabel = liveStreamStatus?.provider === 'indmoney' ? 'INDmoney' : 'Live';
                  return (
                    <button
                      type="button"
                      className={`btn ws-live-btn ${liveStreamEnabled ? 'active' : ''}`}
                      onClick={onToggleLiveStream}
                      aria-pressed={liveStreamEnabled}
                      style={!liveStreamEnabled && liveStreamStatus?.state === 'error' ? { borderColor: 'var(--loss)', color: 'var(--loss)' } : undefined}
                      title={
                        liveStreamEnabled
                          ? `${providerLabel} WebSocket ${liveStreamStatus?.state === 'connected' ? `connected (${mktTag} · ${liveStreamStatus.subscribedCount || 0} instruments)` : 'connecting...'} — click to stop`
                          : liveStreamStatus?.state === 'error'
                          ? `${liveStreamStatus.error || 'Live stream disconnected'} — click to reconnect`
                          : `Auto-connects when India (09:00 IST) or US market is open — click to stream ${mktTag} live now`
                      }
                    >
                      {liveStreamEnabled ? (
                        <span className={`ws-live-dot ${liveStreamStatus?.state === 'connected' ? 'on' : 'connecting'}`} aria-hidden="true" />
                      ) : (
                        <Radio size={12} aria-hidden="true" />
                      )}
                      <span>
                        {liveStreamEnabled
                          ? (liveStreamStatus?.state === 'connected' ? `WS: Live (${mktTag})` : 'WS: ...')
                          : liveStreamStatus?.state === 'error'
                          ? 'WS: Err'
                          : 'WS: Off'}
                      </span>
                    </button>
                  );
                })()}
              </div>
              {marketCounts.usCount > 0 && (
                <>
                  <button
                    type="button"
                    className="btn btn-ghost num"
                    disabled={Boolean(fxRefreshing)}
                    onClick={() => onRefreshFx?.()}
                    title={`1 USD = ₹${safeFx.toFixed(2)} · Auto-updates every morning at 08:00 IST${fxClock ? ` (last updated ${fxClock} IST${fxSource ? ` via ${fxSource}` : ''})` : ''} · Click to refresh now`}
                    style={{ padding: '4px 8px', fontSize: 'var(--text-xs)', color: 'var(--ink-muted)' }}
                  >
                    {fxRefreshing ? <Loader2 size={11} className="spin" /> : null}
                    1 USD = ₹{safeFx.toFixed(2)}
                  </button>
                  <div className="segmented" role="group" aria-label="US stock currency">
                    <button
                      type="button"
                      aria-pressed={usCurrency === 'USD'}
                      className={`seg-btn ${usCurrency === 'USD' ? 'active' : ''}`}
                      onClick={() => handleSetUsCurrency('USD')}
                      title="Show US stocks in US Dollars"
                    >
                      US: $ USD
                    </button>
                    <button
                      type="button"
                      aria-pressed={usCurrency === 'INR'}
                      className={`seg-btn ${usCurrency === 'INR' ? 'active' : ''}`}
                      onClick={() => handleSetUsCurrency('INR')}
                      title="Show US stocks in Indian Rupees"
                    >
                      US: ₹ INR
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        )}
        {tab === 'overview' && (
        <section className="kpi-strip" aria-label="Portfolio headline metrics">
          {(() => {
            const safeInv = optNum(summary?.invested) ?? 0;
            const safeCur = optNum(summary?.current) ?? 0;
            const safePnl = optNum(summary?.pnl);
            const safeDay = optNum(summary?.dayChg);
            const invUsd = summary?.investedUsd != null ? summary.investedUsd : safeInv / safeFx;
            const curUsd = summary?.currentUsd != null ? summary.currentUsd : safeCur / safeFx;
            const pnlUsd = summary?.pnlUsd != null ? summary.pnlUsd : (safePnl != null ? safePnl / safeFx : null);
            const pnlPctUsd = summary?.pnlPctUsd != null ? summary.pnlPctUsd : summary?.pnlPct;
            const dayUsd = summary?.dayChgUsd != null ? summary.dayChgUsd : (safeDay != null ? safeDay / safeFx : null);
            const activePnlVal = showKpiUsd ? pnlUsd : safePnl;
            const pnlTone = activePnlVal == null ? '' : activePnlVal >= 0 ? 'pos' : 'neg';
            const dayTone = safeDay == null ? '' : safeDay >= 0 ? 'pos' : 'neg';
            return (
              <>
          <div className="kpi-cell">
            <div className="kpi-label"><InfoTip id="invested">Invested value</InfoTip></div>
            <div className="kpi-value num">
              {showKpiUsd ? fmtUsd(invUsd) : fmtLakh(summary.invested)}
            </div>
            <div className="kpi-sub num privacy-sensitive">
              {isUsOnly
                ? showKpiUsd
                  ? fmtInr(summary.invested)
                  : fmtUsd(invUsd)
                : fmtInr(summary.invested)}
            </div>
          </div>
          <div className="kpi-cell">
            <div className="kpi-label"><InfoTip id="currentVal">Current value</InfoTip></div>
            <div className="kpi-value num">
              {showKpiUsd ? fmtUsd(curUsd) : fmtLakh(summary.current)}
            </div>
            <div className="kpi-sub num privacy-sensitive">
              {isUsOnly
                ? showKpiUsd
                  ? fmtInr(summary.current)
                  : fmtUsd(curUsd)
                : fmtInr(summary.current)}
            </div>
          </div>
          <div className="kpi-cell">
            <div className="kpi-label"><InfoTip id="unrealizedPnl">Net unrealized P&amp;L</InfoTip></div>
            <div className={`kpi-value num ${pnlTone}`}>
              {showKpiUsd ? fmtUsd(pnlUsd, true) : fmtLakh(summary.pnl, true)}
            </div>
            <div className={`kpi-sub num ${pnlTone}`}>
              {fmtPct(showKpiUsd ? pnlPctUsd : summary.pnlPct)} overall
              {isUsOnly ? (
                <>
                  {' · '}
                  <span className="privacy-sensitive">
                    {showKpiUsd ? fmtInr(summary.pnl, true) : fmtUsd(pnlUsd, true)}
                  </span>
                </>
              ) : ''}
            </div>
          </div>
          <div className="kpi-cell">
            <div className="kpi-label"><InfoTip id="dayChange">Day change</InfoTip></div>
            <div className={`kpi-value num ${dayTone}`}>
              {showKpiUsd ? fmtUsd(dayUsd, true) : fmtInr(summary.dayChg, true)}
            </div>
            <div className={`kpi-sub num ${dayTone}`}>
              {fmtPct(summary.dayPct, true, 2)} on{' '}
              <span style={{ whiteSpace: 'nowrap' }}>{activePortfolio.asOf}</span>
            </div>
          </div>
          <div className="kpi-cell">
            <div className="kpi-label"><InfoTip id="holdingsCash">{isUsOnly ? 'US holdings' : 'Holdings / Cash'}</InfoTip></div>
            <div className="kpi-value num">
              {isUsOnly ? summary.count : `${summary.count} · ${fmtInr(activePortfolio.cash)}`}
            </div>
            <div className="kpi-sub num">
              {showKpiUsd && summary.winnersCountUsd != null ? summary.winnersCountUsd : summary.winnersCount} up ·{' '}
              {showKpiUsd && summary.losersCountUsd != null ? summary.losersCountUsd : summary.losersCount} down
            </div>
          </div>
              </>
            );
          })()}
        </section>
        )}
    </>
  );
}

export default React.memo(MarketAndKpiBar);
