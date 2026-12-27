import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Info } from 'lucide-react';

let cachedIndicators = null;
let indicatorsPromise = null;

function loadIndicatorsMap() {
  if (cachedIndicators) return Promise.resolve(cachedIndicators);
  if (!indicatorsPromise) {
    indicatorsPromise = import('../utils/indicators')
      .then((m) => {
        cachedIndicators = m.INDICATORS || {};
        return cachedIndicators;
      })
      .catch(() => {
        indicatorsPromise = null;
        return {};
      });
  }
  return indicatorsPromise;
}

export default function InfoTip({ id, title, desc, guide, children, className = '' }) {
  const [indMap, setIndMap] = useState(() => cachedIndicators);
  const effectiveMap = indMap || cachedIndicators;
  const info = id
    ? (effectiveMap && Object.hasOwn(effectiveMap, id) ? effectiveMap[id] : null)
    : (title || desc ? { title, desc, guide } : null);
  const triggerRef = useRef(null);
  const [pos, setPos] = useState(null);
  const tipId = useId();

  const show = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    if (id && !cachedIndicators) {
      loadIndicatorsMap().then((map) => setIndMap(map));
    }
    const rect = el.getBoundingClientRect();
    const width = Math.min(268, Math.max(180, window.innerWidth - 20));
    let left = rect.left + rect.width / 2 - width / 2;
    left = Math.max(10, Math.min(window.innerWidth - width - 10, left));
    const placeBelow = rect.top < 180;
    const top = placeBelow ? rect.bottom + 8 : rect.top - 8;
    setPos({ left, top, placeBelow, width });
  }, [id]);

  const hide = useCallback(() => setPos(null), []);

  useEffect(() => {
    if (!pos) return undefined;
    const onScroll = () => setPos(null);
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setPos(null);
      }
    };
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onScroll);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [pos]);

  if (!id && !title && !desc) return <span className={className}>{children}</span>;
  if (id && effectiveMap && !Object.hasOwn(effectiveMap, id)) return <span className={className}>{children}</span>;

  const isIconOnly = children === undefined || children === null || children === '';
  return (
    <>
      <span
        ref={triggerRef}
        className={`info-tip-trigger ${className}`}
        role={isIconOnly ? 'button' : undefined}
        tabIndex={0}
        aria-label={isIconOnly ? (info?.title ? `About ${info.title}` : 'More info') : undefined}
        aria-describedby={pos && info ? tipId : undefined}
        onMouseEnter={show}
        onMouseLeave={hide}
        onFocus={show}
        onBlur={hide}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && pos) {
            e.stopPropagation();
            hide();
          } else if (isIconOnly && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            if (pos) hide();
            else show();
          }
        }}
        onClick={(e) => {
          // Don't block card clicks on desktop hover, but allow quick tap toggle on touch
          if ((e.pointerType || e.nativeEvent?.pointerType) === 'touch') {
            e.stopPropagation();
            if (pos) hide();
            else show();
          }
        }}
      >
        {isIconOnly ? <Info size={11} aria-hidden="true" /> : children}
      </span>
      {pos && info &&
        createPortal(
          <div
            id={tipId}
            role="tooltip"
            className="info-tip-popover"
            style={{
              left: pos.left,
              top: pos.top,
              width: pos.width,
              transform: pos.placeBelow ? 'translateY(0)' : 'translateY(-100%)',
              pointerEvents: 'none',
            }}
          >
            <div className="info-tip-title">{info.title}</div>
            <div className="info-tip-desc">{info.desc}</div>
            {info.guide && <div className="info-tip-guide">{info.guide}</div>}
          </div>,
          document.body
        )}
    </>
  );
}
