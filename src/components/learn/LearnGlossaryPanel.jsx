import React, { useMemo } from 'react';
import { Search } from 'lucide-react';
import { GLOSSARY } from '../../data/learn/glossary';

export default function LearnGlossaryPanel({ glossaryQuery, onChangeGlossaryQuery }) {
  const filteredGlossary = useMemo(() => {
    const q = glossaryQuery.trim().toLowerCase();
    if (!q) return GLOSSARY;
    return GLOSSARY.filter((g) => g.term.toLowerCase().includes(q) || g.def.toLowerCase().includes(q));
  }, [glossaryQuery]);

  return (
    <>
      <div className="toolbar">
        <div className="cmp-ac-box" style={{ minWidth: 'min(260px, 100%)' }}>
          <Search size={13} className="muted" />
          <input
            type="text"
            className="cmp-ac-input"
            aria-label="Search glossary terms"
            placeholder="Search glossary terms (e.g. ROCE, GTT, XIRR, Schedule FA)..."
            value={glossaryQuery}
            onChange={(e) => onChangeGlossaryQuery(e.target.value)}
          />
        </div>
        <span className="muted" style={{ fontSize: 'var(--text-xs)' }}>
          Showing {filteredGlossary.length} of {GLOSSARY.length} key terms
        </span>
      </div>
      {filteredGlossary.length === 0 ? (
        <div className="empty-state">
          No glossary terms match &ldquo;{glossaryQuery}&rdquo;.{' '}
          <button type="button" className="btn btn-ghost" style={{ marginLeft: 8 }} onClick={() => onChangeGlossaryQuery('')}>
            Clear search
          </button>
        </div>
      ) : (
        <div className="learn-glossary-grid">
          {filteredGlossary.map((g) => (
            <div key={g.term} className="learn-gloss-item">
              <strong>{g.term}</strong>
              <p>{g.def}</p>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
