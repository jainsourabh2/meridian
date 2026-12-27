import React from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Lightbulb,
  RotateCcw,
  Sparkles,
} from 'lucide-react';

export default function GuidebookWalkthrough({
  guide,
  subGuideEntries,
  resolvedSubGuide,
  activeScopeKey,
  activeSummary,
  activeBenefits,
  activeSteps,
  activeSubTab,
  previewTab,
  safeActiveIdx,
  setActiveStepIdx,
  completedSteps,
  stepKey,
  completedCount,
  progressPct,
  allStepsDone,
  onSelectSubGuide,
  onToggleStepComplete,
  onMarkStepDoneAndAdvance,
  onResetScopeProgress,
  onNavigateToPage,
  onOpenGuidePreview,
  onGoTab,
  relatedGuides,
}) {
  const activeStepDone = completedSteps.has(stepKey(safeActiveIdx));
  const hasNextStep = safeActiveIdx < activeSteps.length - 1;

  return (
    <>
      {subGuideEntries.length > 0 && (
        <div className="guidebook-subnav" role="region" aria-label="Sub-feature guides">
          <div className="guidebook-subnav-label">Tools on this page</div>
          <div className="guidebook-subnav-pills">
            <button
              type="button"
              className={`guidebook-sub-btn ${!resolvedSubGuide ? 'active' : ''}`}
              aria-pressed={!resolvedSubGuide}
              onClick={() => onSelectSubGuide(null)}
            >
              Page Overview
            </button>
            {subGuideEntries.map((sub) => {
              const isLiveSub = !previewTab && activeSubTab === sub.id;
              return (
                <button
                  key={sub.id}
                  type="button"
                  className={`guidebook-sub-btn ${resolvedSubGuide?.id === sub.id ? 'active' : ''}`}
                  aria-pressed={resolvedSubGuide?.id === sub.id}
                  onClick={() => onSelectSubGuide(sub.id)}
                >
                  <span>{sub.label}</span>
                  {isLiveSub && <span className="guidebook-live-dot" title="Active view" />}
                </button>
              );
            })}
          </div>
        </div>
      )}

      <section className="guidebook-hero">
        <div className="guidebook-hero-top">
          <div className="guidebook-hero-label">
            {resolvedSubGuide ? `About ${resolvedSubGuide.label}` : 'What this page does'}
          </div>
          {resolvedSubGuide &&
            onGoTab &&
            (previewTab || activeSubTab !== resolvedSubGuide.id) && (
              <button
                type="button"
                className="btn btn-sm guidebook-jump-btn"
                onClick={() => onNavigateToPage(guide.id, resolvedSubGuide.id)}
              >
                <span>Switch to {resolvedSubGuide.label}</span>
                <ArrowRight size={13} />
              </button>
            )}
        </div>
        <p className="guidebook-summary">{activeSummary}</p>
      </section>

      <section className="guidebook-section" aria-label="Step-by-step walkthrough">
        <div className="guidebook-section-head">
          <div>
            <h3>How to use it — Step by Step</h3>
            <div className="guidebook-section-sub">
              Click any step to focus or check it off as you follow along.
            </div>
          </div>
          <div className="guidebook-progress-meta">
            <span className="guidebook-progress-text num">
              {completedCount}/{activeSteps.length} done
            </span>
            {completedCount > 0 && (
              <button
                type="button"
                className="guidebook-reset-btn"
                onClick={onResetScopeProgress}
                title="Reset walkthrough checklist"
              >
                <RotateCcw size={12} />
                <span>Reset</span>
              </button>
            )}
          </div>
        </div>

        <div
          className="guidebook-progress-track"
          role="progressbar"
          aria-valuenow={progressPct}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Walkthrough completion progress"
        >
          <div className="guidebook-progress-fill" style={{ width: `${progressPct}%` }} />
        </div>

        <ol className="guidebook-steps">
          {activeSteps.map((step, idx) => {
            const isDone = completedSteps.has(stepKey(idx));
            const isActive = safeActiveIdx === idx;
            return (
              <li
                key={`${activeScopeKey}-step-${idx}`}
                className={`guidebook-step ${isActive ? 'active' : ''} ${isDone ? 'done' : ''}`}
              >
                <button
                  type="button"
                  className={`guidebook-step-check ${isDone ? 'done' : ''}`}
                  onClick={() => onToggleStepComplete(idx)}
                  aria-label={
                    isDone ? `Mark step ${idx + 1} incomplete` : `Mark step ${idx + 1} complete`
                  }
                  aria-pressed={isDone}
                >
                  {isDone ? <Check size={13} /> : <span className="num">{idx + 1}</span>}
                </button>
                <div
                  className="guidebook-step-content"
                  onClick={() => setActiveStepIdx(idx)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setActiveStepIdx(idx);
                    }
                  }}
                >
                  <div className="guidebook-step-title">
                    <span>{step.title}</span>
                    {isActive && !isDone && (
                      <span className="guidebook-step-badge">Current step</span>
                    )}
                  </div>
                  <p className="guidebook-step-detail">{step.detail}</p>
                  {step.hint && (
                    <div className="guidebook-step-hint">
                      <Lightbulb size={13} />
                      <span>{step.hint}</span>
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ol>

        <div className="guidebook-stepper-controls">
          <button
            type="button"
            className="btn btn-sm"
            disabled={safeActiveIdx === 0}
            onClick={() => setActiveStepIdx((i) => Math.max(0, i - 1))}
          >
            <ArrowLeft size={13} />
            <span>Previous</span>
          </button>
          <span className="guidebook-step-counter num">
            Step {safeActiveIdx + 1} of {activeSteps.length}
          </span>
          {allStepsDone ? (
            <button
              type="button"
              className="btn btn-sm guidebook-done-btn"
              onClick={onResetScopeProgress}
            >
              <CheckCircle2 size={14} />
              <span>Walkthrough Complete</span>
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={onMarkStepDoneAndAdvance}
            >
              <span>
                {activeStepDone && hasNextStep
                  ? 'Next Step'
                  : activeStepDone && !allStepsDone
                    ? 'Next Incomplete Step'
                    : hasNextStep
                      ? 'Mark Done & Next'
                      : 'Complete Walkthrough'}
              </span>
              <ArrowRight size={13} />
            </button>
          )}
        </div>
      </section>

      <section className="guidebook-section" aria-label="Benefits">
        <div className="guidebook-section-head">
          <div className="guidebook-section-title-row">
            <Sparkles size={15} className="guidebook-accent-icon" />
            <h3>Key Benefits & Why It Matters</h3>
          </div>
        </div>
        <div className="guidebook-benefits-grid">
          {activeBenefits.map((benefit, idx) => (
            <div key={`${activeScopeKey}-benefit-${idx}`} className="guidebook-benefit-card">
              <div className="guidebook-benefit-head">
                <CheckCircle2 size={15} className="guidebook-benefit-icon" />
                <strong>{benefit.title}</strong>
              </div>
              <p>{benefit.detail}</p>
            </div>
          ))}
        </div>
      </section>

      {!resolvedSubGuide && guide.proTips?.length > 0 && (
        <section className="guidebook-tips" aria-label="Pro tips">
          <div className="guidebook-tips-head">
            <Lightbulb size={15} />
            <strong>Pro Tips</strong>
          </div>
          <ul>
            {guide.proTips.map((tip, idx) => (
              <li key={`${guide.id}-tip-${idx}`}>{tip}</li>
            ))}
          </ul>
        </section>
      )}

      {relatedGuides.length > 0 && (
        <section className="guidebook-section" aria-label="Related workflows">
          <div className="guidebook-section-head">
            <h3>Next in Your Workflow</h3>
          </div>
          <div className="guidebook-related-list">
            {relatedGuides.map((rel) => (
              <button
                key={rel.id}
                type="button"
                className="guidebook-related-chip"
                onClick={() => (onGoTab ? onNavigateToPage(rel.id) : onOpenGuidePreview(rel.id))}
              >
                <span className="btn-blk">
                  <span className="guidebook-related-title btn-blk">{rel.title}</span>
                  <span className="guidebook-related-group btn-blk">{rel.group}</span>
                </span>
                <ArrowRight size={14} />
              </button>
            ))}
          </div>
        </section>
      )}
    </>
  );
}
