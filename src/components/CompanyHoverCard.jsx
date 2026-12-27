import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const HOVER_DELAY_MS = 160;

let profilesModPromise = null;
let cachedResolveProfile = null;
function loadProfileResolver() {
  if (cachedResolveProfile) return Promise.resolve(cachedResolveProfile);
  if (!profilesModPromise) {
    profilesModPromise = import('../utils/companyProfiles')
      .then((m) => {
        cachedResolveProfile = m.resolveCompanyProfile;
        return cachedResolveProfile;
      })
      .catch(() => {
        profilesModPromise = null;
        return null;
      });
  }
  return profilesModPromise;
}

/**
 * Hover card displaying what a company does (business profile, sector/industry,
 * market cap, and key snapshot) when hovering or focusing on a company name / symbol.
 * Non-intrusive: never intercepts desktop clicks on parent table rows or cards.
 * Defers loading the 35 KB business-profile catalog until first hover/focus.
 */
export default function CompanyHoverCard({ stock, children, className = '', style }) {
  const triggerRef = useRef(null);
  const timerRef = useRef(null);
  const hoveringRef = useRef(false);
  const [pos, setPos] = useState(null);
  const [profile, setProfile] = useState(null);

  const hasStock = Boolean(stock && (stock.sym || stock.name));

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const computeAndShow = useCallback(() => {
    const el = triggerRef.current;
    if (!el || !hasStock || typeof window === 'undefined') return;
    const showWith = (resolver) => {
      if (!hoveringRef.current || !triggerRef.current || !resolver) return;
      const resolved = resolver(stock);
      if (!resolved) return;
      const rect = triggerRef.current.getBoundingClientRect();
      const width = Math.min(336, Math.max(240, window.innerWidth - 20));
      let left = rect.left;
      if (left + width > window.innerWidth - 10) {
        left = window.innerWidth - width - 10;
      }
      left = Math.max(10, left);
      const spaceAbove = rect.top - 12;
      const spaceBelow = window.innerHeight - rect.bottom - 12;
      const placeBelow = spaceAbove < 210 && spaceBelow >= spaceAbove;
      const top = placeBelow ? rect.bottom + 8 : rect.top - 8;
      const maxHeight = Math.max(140, Math.floor(placeBelow ? spaceBelow - 8 : spaceAbove - 8));
      setProfile(resolved);
      setPos({ left, top, placeBelow, width, maxHeight });
    };
    if (cachedResolveProfile) {
      showWith(cachedResolveProfile);
    } else {
      loadProfileResolver().then(showWith);
    }
  }, [hasStock, stock]);

  const scheduleShow = useCallback(() => {
    hoveringRef.current = true;
    loadProfileResolver();
    clearTimer();
    timerRef.current = setTimeout(computeAndShow, HOVER_DELAY_MS);
  }, [clearTimer, computeAndShow]);

  const handleFocus = useCallback(() => {
    hoveringRef.current = true;
    computeAndShow();
  }, [computeAndShow]);

  const hide = useCallback(() => {
    hoveringRef.current = false;
    clearTimer();
    setPos(null);
  }, [clearTimer]);

  useEffect(() => () => {
    hoveringRef.current = false;
    clearTimer();
  }, [clearTimer]);

  useEffect(() => {
    if (!pos) return undefined;
    const onDismiss = () => {
      hoveringRef.current = false;
      setPos(null);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        hoveringRef.current = false;
        setPos(null);
      }
    };
    window.addEventListener('scroll', onDismiss, true);
    window.addEventListener('resize', onDismiss);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('scroll', onDismiss, true);
      window.removeEventListener('resize', onDismiss);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [pos]);

  if (!hasStock) {
    return (
      <span className={className} style={style}>
        {children}
      </span>
    );
  }

  return (
    <>
      <span
        ref={triggerRef}
        className={`co-hover-trigger ${className}`}
        style={style}
        onMouseEnter={scheduleShow}
        onMouseLeave={hide}
        onMouseDown={hide}
        onPointerDown={hide}
        onFocus={handleFocus}
        onBlur={hide}
      >
        {children}
      </span>
      {pos && profile &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="tooltip"
            className="co-hover-card"
            style={{
              left: pos.left,
              top: pos.top,
              width: pos.width,
              maxHeight: pos.maxHeight,
              overflowY: 'auto',
              pointerEvents: 'none',
              transform: pos.placeBelow ? 'translateY(0)' : 'translateY(-100%)',
            }}
          >
            <div className="co-hover-head">
              <div className="co-hover-name">{profile.name}</div>
              <div className="co-hover-tags">
                <span className="co-hover-sym">{profile.sym} · {profile.exch}</span>
                {profile.mcap && <span className="co-hover-mcap num">{profile.mcap}</span>}
              </div>
            </div>
            {(profile.sector || profile.industry) && (
              <div className="co-hover-sector">
                {profile.sector}
                {profile.industry ? (profile.sector ? ` · ${profile.industry}` : profile.industry) : ''}
              </div>
            )}
            <div className="co-hover-about">{profile.about}</div>
            {profile.extraSnapshot && (
              <div className="co-hover-meta">{profile.extraSnapshot}</div>
            )}
            {profile.strength && !profile.about.includes(profile.strength) && (
              <div className="co-hover-strength">
                <span>Highlight:</span> {profile.strength}
              </div>
            )}
            {profile.metricsLine && (
              <div className="co-hover-metrics num">{profile.metricsLine}</div>
            )}
          </div>,
          document.body
        )}
    </>
  );
}
