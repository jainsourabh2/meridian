import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, Compass, ShieldCheck, X } from 'lucide-react';
import '../styles/guidebook.css';
import { PAGE_GUIDE_META, getPageGuideMeta } from '../data/pageGuideMeta';
import {
  GUIDE_ORDER,
  areAllChaptersLoaded,
  getLoadedGuide,
  listLoadedPageGuides,
  loadAllPageGuides,
  loadPageGuideChapter,
} from '../data/pageGuidesLoader';
import GuidebookDirectory from './GuidebookDirectory';
import GuidebookWalkthrough from './GuidebookWalkthrough';
import { useEscapeKey } from '../hooks/useEscapeKey';

const PROGRESS_STORAGE_PREFIX = 'meridian_guidebook_progress_v1';

function progressStorageKey(userSub) {
  return userSub ? `${PROGRESS_STORAGE_PREFIX}:${userSub}` : PROGRESS_STORAGE_PREFIX;
}

function loadCompletedSteps(userSub) {
  try {
    if (userSub) {
      // Purge legacy un-scoped guidebook progress key so progress never leaks across accounts.
      window.localStorage.removeItem(PROGRESS_STORAGE_PREFIX);
    }
    const raw = window.localStorage.getItem(progressStorageKey(userSub));
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((item) => typeof item === 'string').slice(0, 500));
  } catch {
    return new Set();
  }
}

function saveCompletedSteps(set, userSub) {
  try {
    window.localStorage.setItem(progressStorageKey(userSub), JSON.stringify([...set].slice(0, 500)));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

function findFirstIncompleteIdx(scopeKey, stepsLen, completedSet) {
  for (let i = 0; i < stepsLen; i += 1) {
    if (!completedSet.has(`${scopeKey}:${i}`)) return i;
  }
  return 0;
}

export default function PageGuidebookDrawer({
  open,
  onClose,
  tab = 'overview',
  activeSubTab = null,
  isAdmin = false,
  userSub = '',
  onGoTab = null,
  onOpenDataSources = null,
  publicOnly = false,
}) {
  const [mode, setMode] = useState('current');
  const [previewTab, setPreviewTab] = useState(null);
  const [selectedSubTab, setSelectedSubTab] = useState(activeSubTab || null);
  const [activeStepIdx, setActiveStepIdx] = useState(0);
  const [completedSteps, setCompletedSteps] = useState(() => loadCompletedSteps(userSub));
  const [search, setSearch] = useState('');
  const [chapterEpoch, setChapterEpoch] = useState(0);
  const [chapterError, setChapterError] = useState('');
  const [allError, setAllError] = useState('');
  const [retrySeq, setRetrySeq] = useState(0);
  const [allLoading, setAllLoading] = useState(false);
  const backdropMouseDownRef = useRef(false);

  useEscapeKey(() => onClose?.(), open);

  useEffect(() => {
    setCompletedSteps(loadCompletedSteps(userSub));
  }, [userSub]);

  useEffect(() => {
    if (!open) {
      setChapterError('');
      setAllError('');
      setAllLoading(false);
      return;
    }
    setMode('current');
    setPreviewTab(null);
    setSelectedSubTab(activeSubTab || null);
  }, [open, tab, activeSubTab]);

  const effectiveTab = previewTab || tab;

  // Dynamically import ONLY the chapter chunk needed for the active tab (cuts initial drawer chunk by ~65-75%)
  useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    setChapterError('');
    loadPageGuideChapter(effectiveTab)
      .then(() => { if (alive) setChapterEpoch((n) => n + 1); })
      .catch(() => { if (alive) setChapterError('Could not load this guidebook chapter. Check your connection and try again.'); });
    return () => { alive = false; };
  }, [open, effectiveTab, retrySeq]);

  // Dynamically load remaining chapter chunks ONLY when the user switches to "All Guides"
  useEffect(() => {
    if (!open || publicOnly || mode !== 'all' || areAllChaptersLoaded()) {
      setAllLoading(false);
      if (areAllChaptersLoaded()) setAllError('');
      return undefined;
    }
    let alive = true;
    setAllLoading(true);
    setAllError('');
    loadAllPageGuides()
      .then(() => { if (alive) setChapterEpoch((n) => n + 1); })
      .catch(() => { if (alive) setAllError('Could not load all guidebook chapters. Check your connection and try again.'); })
      .finally(() => { if (alive) setAllLoading(false); });
    return () => { alive = false; setAllLoading(false); };
  }, [open, publicOnly, mode, retrySeq]);

  const guideMeta = useMemo(
    () => getPageGuideMeta(effectiveTab, selectedSubTab),
    [effectiveTab, selectedSubTab]
  );

  const loadedGuide = useMemo(
    () => getLoadedGuide(effectiveTab, selectedSubTab),
    [effectiveTab, selectedSubTab, chapterEpoch]
  );

  const activeError = mode === 'all' ? allError : (!loadedGuide ? chapterError : '');

  const guide = loadedGuide || {
    id: guideMeta.id,
    title: guideMeta.title,
    group: guideMeta.group,
    tagline: activeError ? 'Guidebook chapter unavailable' : 'Loading step-by-step walkthrough...',
    summary: '',
    benefits: [],
    steps: [],
    relatedTabs: [],
    subGuides: null,
  };

  const subGuideEntries = useMemo(
    () => (guide.subGuides ? Object.values(guide.subGuides) : []),
    [guide]
  );

  const resolvedSubGuide =
    selectedSubTab && guide.subGuides && Object.hasOwn(guide.subGuides, selectedSubTab)
      ? guide.subGuides[selectedSubTab]
      : null;

  const activeScopeKey = `${guide.id}:${resolvedSubGuide ? resolvedSubGuide.id : 'main'}`;
  const activeSummary = resolvedSubGuide ? resolvedSubGuide.summary : guide.summary;
  const activeBenefits = (resolvedSubGuide ? resolvedSubGuide.benefits : guide.benefits) || [];
  const activeSteps = (resolvedSubGuide ? resolvedSubGuide.steps : guide.steps) || [];

  // Smart resume: focus the first incomplete step whenever scope changes or drawer reopens
  useEffect(() => {
    if (!open) return;
    setActiveStepIdx(findFirstIncompleteIdx(activeScopeKey, activeSteps.length, completedSteps));
  }, [open, activeScopeKey, activeSteps.length]);

  const totalGuidesCount = useMemo(
    () => GUIDE_ORDER.filter((id) => (isAdmin || id !== 'admin') && Object.hasOwn(PAGE_GUIDE_META, id)).length,
    [isAdmin]
  );

  const allGuides = useMemo(
    () => (publicOnly ? [] : listLoadedPageGuides({ includeAdmin: isAdmin })),
    [publicOnly, isAdmin, chapterEpoch]
  );

  const filteredDirectoryGroups = useMemo(() => {
    if (publicOnly) return [];
    const q = search.trim().toLowerCase();
    const groups = new Map();
    for (const item of allGuides) {
      if (q) {
        const subText = item.subGuides
          ? Object.values(item.subGuides)
              .map((s) => `${s.label} ${s.summary}`)
              .join(' ')
          : '';
        const benefitText = (item.benefits || []).map((b) => `${b.title} ${b.detail}`).join(' ');
        const hay = `${item.title} ${item.group} ${item.tagline} ${item.summary} ${subText} ${benefitText}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      if (!groups.has(item.group)) groups.set(item.group, []);
      groups.get(item.group).push(item);
    }
    return [...groups.entries()];
  }, [allGuides, search, publicOnly]);

  if (!open) return null;

  const stepKey = (idx) => `${activeScopeKey}:${idx}`;
  const completedCount = activeSteps.reduce(
    (acc, _, idx) => acc + (completedSteps.has(stepKey(idx)) ? 1 : 0),
    0
  );
  const progressPct =
    activeSteps.length > 0 ? Math.round((completedCount / activeSteps.length) * 100) : 0;
  const safeActiveIdx = Math.min(activeStepIdx, Math.max(0, activeSteps.length - 1));
  const allStepsDone = activeSteps.length > 0 && completedCount === activeSteps.length;

  const toggleStepComplete = (idx) => {
    const k = stepKey(idx);
    setCompletedSteps((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      saveCompletedSteps(next, userSub);
      return next;
    });
  };

  const markStepDoneAndAdvance = () => {
    const k = stepKey(safeActiveIdx);
    const nextCompleted = new Set(completedSteps);
    nextCompleted.add(k);
    saveCompletedSteps(nextCompleted, userSub);
    setCompletedSteps(nextCompleted);
    if (safeActiveIdx < activeSteps.length - 1) {
      setActiveStepIdx(safeActiveIdx + 1);
    } else {
      const remaining = findFirstIncompleteIdx(activeScopeKey, activeSteps.length, nextCompleted);
      if (!nextCompleted.has(stepKey(remaining))) setActiveStepIdx(remaining);
    }
  };

  const resetScopeProgress = () => {
    setCompletedSteps((prev) => {
      const next = new Set(prev);
      for (let i = 0; i < activeSteps.length; i += 1) next.delete(stepKey(i));
      saveCompletedSteps(next, userSub);
      return next;
    });
    setActiveStepIdx(0);
  };

  const openGuidePreview = (guideId) => {
    setPreviewTab(guideId === tab ? null : guideId);
    setSelectedSubTab(null);
    setMode('current');
  };

  const navigateToPage = (targetTab, targetSubTab = null) => {
    if (!onGoTab) return;
    onGoTab(targetTab, targetSubTab);
    setPreviewTab(null);
    setSelectedSubTab(targetSubTab || null);
    setMode('current');
  };

  const relatedGuides = !publicOnly
    ? (guide.relatedTabs || [])
        .filter((id) => Object.hasOwn(PAGE_GUIDE_META, id) && (isAdmin || id !== 'admin'))
        .map((id) => PAGE_GUIDE_META[id])
    : [];

  return (
    <div
      className="drawer-backdrop guidebook-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="guidebook-drawer-title"
      onMouseDown={(e) => {
        backdropMouseDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (backdropMouseDownRef.current && e.target === e.currentTarget) onClose?.();
        backdropMouseDownRef.current = false;
      }}
    >
      <div className="drawer guidebook-drawer">
        <div className="drawer-head guidebook-head">
          <div className="guidebook-head-main">
            <div className="guidebook-icon-badge" aria-hidden="true">
              <BookOpen size={18} />
            </div>
            <div className="guidebook-head-copy">
              <div className="guidebook-eyebrow-row">
                <span className="guidebook-group-pill">{guide.group}</span>
                {resolvedSubGuide && (
                  <span className="guidebook-sub-pill">{resolvedSubGuide.label}</span>
                )}
                {!publicOnly && (
                  <span className="guidebook-shortcut-hint">
                    Press <kbd className="guidebook-kbd">?</kbd> anytime
                  </span>
                )}
              </div>
              <h2 id="guidebook-drawer-title">{guide.title} Guidebook</h2>
              <div className="drawer-sub">{guide.tagline}</div>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-sm btn-ghost guidebook-close-btn"
            onClick={onClose}
            aria-label="Close guidebook"
          >
            <X size={16} />
          </button>
        </div>

        {!publicOnly && (
          <div className="guidebook-mode-bar">
            <div className="segmented" role="tablist" aria-label="Guidebook view">
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'current'}
                className={`seg-btn ${mode === 'current' ? 'active' : ''}`}
                onClick={() => setMode('current')}
              >
                <Compass size={13} />
                <span>{previewTab && previewTab !== tab ? 'Selected Guide' : 'This Page'}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'all'}
                className={`seg-btn ${mode === 'all' ? 'active' : ''}`}
                onClick={() => setMode('all')}
              >
                <BookOpen size={13} />
                <span>All Guides ({totalGuidesCount})</span>
              </button>
            </div>
            {!previewTab && onOpenDataSources && (
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={onOpenDataSources}
                title="View market data feeds, tie-breakers, and validation safeguards"
              >
                <ShieldCheck size={13} />
                <span>Data &amp; validation</span>
              </button>
            )}
            {previewTab && previewTab !== tab && mode === 'current' && (
              <div className="guidebook-preview-actions">
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => {
                    setPreviewTab(null);
                    setSelectedSubTab(activeSubTab || null);
                  }}
                >
                  <ArrowLeft size={13} />
                  <span>Current page</span>
                </button>
                {onGoTab && (
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => navigateToPage(guide.id, resolvedSubGuide?.id || null)}
                  >
                    <span>Open page</span>
                    <ArrowRight size={13} />
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        <div className="drawer-body guidebook-body">
          {activeError && (
            <div className="empty-state neg" role="alert" style={{ padding: 20 }}>
              <div style={{ marginBottom: 10 }}>{activeError}</div>
              <button type="button" className="btn btn-sm" onClick={() => setRetrySeq((n) => n + 1)}>Retry</button>
            </div>
          )}
          {mode === 'current' ? (
            !loadedGuide ? (
              activeError ? null : <div className="empty-state" style={{ padding: 32 }}>Loading guidebook chapter…</div>
            ) : (
            <GuidebookWalkthrough
              guide={guide}
              subGuideEntries={subGuideEntries}
              resolvedSubGuide={resolvedSubGuide}
              activeScopeKey={activeScopeKey}
              activeSummary={activeSummary}
              activeBenefits={activeBenefits}
              activeSteps={activeSteps}
              activeSubTab={activeSubTab}
              previewTab={previewTab}
              safeActiveIdx={safeActiveIdx}
              setActiveStepIdx={setActiveStepIdx}
              completedSteps={completedSteps}
              stepKey={stepKey}
              completedCount={completedCount}
              progressPct={progressPct}
              allStepsDone={allStepsDone}
              onSelectSubGuide={setSelectedSubTab}
              onToggleStepComplete={toggleStepComplete}
              onMarkStepDoneAndAdvance={markStepDoneAndAdvance}
              onResetScopeProgress={resetScopeProgress}
              onNavigateToPage={navigateToPage}
              onOpenGuidePreview={openGuidePreview}
              onGoTab={onGoTab}
              relatedGuides={relatedGuides}
            />
            )
          ) : allLoading && !allGuides.length ? (
            <div className="empty-state" style={{ padding: 32 }}>Loading all page guides…</div>
          ) : allError && !allGuides.length ? null : (
            <GuidebookDirectory
              search={search}
              onSearchChange={setSearch}
              filteredDirectoryGroups={filteredDirectoryGroups}
              currentTab={tab}
              onOpenGuidePreview={openGuidePreview}
              onNavigateToPage={navigateToPage}
              onGoTab={onGoTab}
            />
          )}
        </div>
      </div>
    </div>
  );
}
