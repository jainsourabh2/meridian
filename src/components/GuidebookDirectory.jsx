import React from 'react';
import { ArrowRight, Search, X } from 'lucide-react';

export default function GuidebookDirectory({
  search,
  onSearchChange,
  filteredDirectoryGroups,
  currentTab,
  onOpenGuidePreview,
  onNavigateToPage,
  onGoTab,
}) {
  return (
    <div className="guidebook-directory">
      <div className="guidebook-search-box">
        <Search size={15} />
        <input
          type="search"
          className="guidebook-search-input"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search any page, tool, or benefit (e.g., tax, screener, hedge, stop-loss)…"
          aria-label="Search all page guidebooks"
        />
        {search && (
          <button
            type="button"
            className="guidebook-search-clear"
            onClick={() => onSearchChange('')}
            aria-label="Clear search"
          >
            <X size={13} />
          </button>
        )}
      </div>

      {filteredDirectoryGroups.length === 0 ? (
        <div className="guidebook-empty">
          No page guides matched &ldquo;{search}&rdquo;. Try searching by feature name like
          &ldquo;Tax&rdquo;, &ldquo;Screener&rdquo;, &ldquo;Rebalancer&rdquo;, or
          &ldquo;Alerts&rdquo;.
        </div>
      ) : (
        filteredDirectoryGroups.map(([groupName, items]) => (
          <div key={groupName} className="guidebook-dir-group">
            <div className="guidebook-dir-group-title">{groupName}</div>
            <div className="guidebook-dir-list">
              {items.map((item) => {
                const subCount = item.subGuides ? Object.keys(item.subGuides).length : 0;
                const isCurrentPage = item.id === currentTab;
                return (
                  <div
                    key={item.id}
                    className={`guidebook-dir-card ${isCurrentPage ? 'current' : ''}`}
                  >
                    <div className="guidebook-dir-copy">
                      <div className="guidebook-dir-title-row">
                        <strong>{item.title}</strong>
                        {isCurrentPage && <span className="guidebook-current-pill">Current</span>}
                        {subCount > 0 && (
                          <span className="guidebook-count-pill">{subCount} tools</span>
                        )}
                      </div>
                      <p>{item.tagline}</p>
                    </div>
                    <div className="guidebook-dir-actions">
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => onOpenGuidePreview(item.id)}
                      >
                        Read guide
                      </button>
                      {onGoTab && !isCurrentPage && (
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          onClick={() => onNavigateToPage(item.id)}
                          title={`Go to ${item.title}`}
                        >
                          Open <ArrowRight size={12} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))
      )}
    </div>
  );
}
