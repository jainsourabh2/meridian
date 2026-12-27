import { useEffect, useRef, useState } from 'react';

/**
 * Shared sub-tab state hook that stays synchronized with menu/Spotlight deep-links
 * (`subTabJump`) and notifies the parent header whenever the active sub-tab changes.
 */
export function useSyncedSubTab(ownerTab, defaultSubTab, validSubTabs, subTabJump, onSubTabChange) {
  const isValid = (val) => (validSubTabs instanceof Set ? validSubTabs.has(val) : true);
  const [subTab, setSubTab] = useState(() =>
    subTabJump?.tab === ownerTab && isValid(subTabJump.subTab) ? subTabJump.subTab : defaultSubTab
  );
  const onChangeRef = useRef(onSubTabChange);
  onChangeRef.current = onSubTabChange;

  useEffect(() => {
    if (subTabJump?.tab === ownerTab && isValid(subTabJump.subTab)) {
      setSubTab(subTabJump.subTab);
    }
  }, [ownerTab, subTabJump]);

  useEffect(() => {
    onChangeRef.current?.(subTab);
  }, [subTab]);

  return [subTab, setSubTab];
}
