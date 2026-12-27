import React from 'react';
import { BookOpen, ShieldCheck } from 'lucide-react';
import { getPageGuideMeta } from '../data/pageGuideMeta';
import { prefetchTab } from '../utils/tabPreloader';

export default function PageGuideBanner({
  tab,
  activeSubTab = null,
  isOpen = false,
  onOpen,
  dataSourcesOpen = false,
  onOpenDataSources = null,
}) {
  const guide = getPageGuideMeta(tab, activeSubTab);
  const sub = guide.activeSubGuide;
  const stepCount = sub?.stepCount || guide.stepCount || 0;
  const benefitCount = sub?.benefitCount || guide.benefitCount || 0;
  const heading = sub ? `${guide.title} · ${sub.label}` : guide.title;

  return (
    <div className="guidebook-page-bar" role="region" aria-label={`${heading} guidebook shortcut`}>
      <div className="guidebook-page-bar-info">
        <span className="guidebook-page-bar-ico" aria-hidden="true">
          <BookOpen size={15} />
        </span>
        <div className="guidebook-page-bar-text">
          <strong>{heading}</strong>
          <span className="guidebook-page-bar-meta">
            {stepCount > 0 ? `${stepCount}-step walkthrough` : 'Step-by-step guide'}
            {benefitCount > 0 ? ` · ${benefitCount} key benefits` : ' & benefits'}
          </span>
        </div>
      </div>
      <div className="guidebook-page-bar-actions">
        {onOpenDataSources && (
          <button
            type="button"
            className={`guidebook-page-bar-btn guidebook-page-bar-btn-subtle ${dataSourcesOpen ? 'active' : ''}`}
            onMouseEnter={() => prefetchTab('dataSources')}
            onFocus={() => prefetchTab('dataSources')}
            onClick={onOpenDataSources}
            aria-expanded={dataSourcesOpen}
            aria-label="Open data sources and validation"
            title="View market data feeds, tie-breakers, formulas, and validation checks"
          >
            <ShieldCheck size={14} />
            <span>Data &amp; validation</span>
          </button>
        )}
        <button
          type="button"
          className={`guidebook-page-bar-btn ${isOpen ? 'active' : ''}`}
          onMouseEnter={() => prefetchTab('guidebook')}
          onFocus={() => prefetchTab('guidebook')}
          onClick={onOpen}
          aria-expanded={isOpen}
          aria-label={`Open ${heading} guidebook`}
          title={`Open step-by-step guidebook & benefits for ${heading} (shortcut: ?)`}
        >
          <BookOpen size={14} />
          <span>Guidebook</span>
          <kbd className="guidebook-page-bar-kbd" aria-hidden="true">?</kbd>
        </button>
      </div>
    </div>
  );
}
