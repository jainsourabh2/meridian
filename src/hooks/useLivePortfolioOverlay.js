import { useMemo } from 'react';
import { isUsHolding } from '../utils/format';
import { applyLiveTicksToPortfolio } from '../utils/portfolioLiveOverlay';
import { deriveLosersFromPortfolio } from './useWorkspaceData';

/**
 * Applies live Kite WebSocket ticks across portfolio, derived losers,
 * and symbol lookup maps so every downstream view (including StockDrawer & modals)
 * reads consistent live prices.
 */
export function useLivePortfolioOverlay({ portfolio, losers, liveStreamEnabled, liveStreamStatus, liveTicks }) {
  const hasLiveTicks = Boolean(liveTicks && Object.keys(liveTicks).length > 0);
  const wsConnected = Boolean(
    liveStreamEnabled &&
    (!liveStreamStatus || liveStreamStatus.state === 'connected' || (liveStreamStatus.state === 'connecting' && hasLiveTicks))
  );
  const livePortfolio = useMemo(
    () => (wsConnected ? applyLiveTicksToPortfolio(portfolio, liveTicks) : portfolio),
    [portfolio, wsConnected, liveTicks]
  );

  const liveLosers = useMemo(
    () => (wsConnected && livePortfolio && livePortfolio !== portfolio
      ? deriveLosersFromPortfolio(livePortfolio)
      : losers),
    [wsConnected, livePortfolio, portfolio, losers]
  );

  const holdingsMap = useMemo(() => {
    const out = {};
    for (const h of livePortfolio?.holdings || []) {
      if (!h?.sym) continue;
      const mkt = isUsHolding(h) ? 'US' : 'IN';
      const rawU = String(h.sym).trim().toUpperCase();
      const bare = mkt === 'US' ? rawU.replace(/\.US$/i, '') : rawU.replace(/\.(?:IN|NS|BO)$/i, '');
      out[`${mkt}:${h.sym}`] = h;
      out[`${mkt}:${rawU}`] = h;
      out[`${mkt}:${bare}`] = h;
      if (!Object.hasOwn(out, h.sym) || mkt === 'IN') out[h.sym] = h;
      if (!Object.hasOwn(out, bare) || mkt === 'IN') out[bare] = h;
    }
    return out;
  }, [livePortfolio]);

  return { livePortfolio, liveLosers, holdingsMap };
}
