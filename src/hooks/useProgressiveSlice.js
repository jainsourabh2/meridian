import { startTransition, useEffect, useRef, useState } from 'react';

/**
 * Progressively reveals large lists across animation frames so Frame 1 paints
 * immediately (~24 above-the-fold items) while the rest hydrates smoothly without
 * blocking user input or main-thread layout.
 */
export function useProgressiveSlice(items, initialCount = 24, batchSize = 36) {
  const total = Array.isArray(items) ? items.length : 0;
  const [limit, setLimit] = useState(() => Math.min(total, initialCount));
  const limitRef = useRef(limit);
  limitRef.current = limit;

  useEffect(() => {
    if (total <= initialCount) {
      setLimit(total);
      return undefined;
    }
    let shown = limitRef.current < initialCount ? initialCount : Math.min(limitRef.current, total);
    if (shown !== limitRef.current) {
      setLimit(shown);
    }
    if (shown >= total) return undefined;
    let rafId = 0;
    let cancelled = false;
    const step = () => {
      if (cancelled) return;
      shown = Math.min(total, shown + batchSize);
      const nextVal = shown;
      startTransition(() => {
        setLimit(nextVal);
      });
      if (nextVal < total && !cancelled) {
        rafId = requestAnimationFrame(step);
      }
    };
    rafId = requestAnimationFrame(step);
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
    };
  }, [items, total, initialCount, batchSize]);

  if (!Array.isArray(items)) return [];
  return limit >= total ? items : items.slice(0, limit);
}
