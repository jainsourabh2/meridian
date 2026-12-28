import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import '../styles/features-learn-bot.css';
import { ArrowRight, BookOpen, CheckCircle2, Clock, GraduationCap, Image as ImageIcon, RotateCcw, Search } from 'lucide-react';
import { GLOSSARY_COUNT, LESSON_INDEX as LESSONS, LEVELS, TOPIC_GROUPS } from './learn/learnCatalogIndex';

const LazyLessonReader = lazy(() => import('./learn/LazyLessonReader'));
const LearnGlossaryPanel = lazy(() => import('./learn/LearnGlossaryPanel'));

const STORAGE_KEY = 'meridian_learn_done';
const VALID_LESSON_IDS = new Set(LESSONS.map((l) => l.id));

function learnStorageKey(userSub) {
  return userSub ? `${STORAGE_KEY}:${userSub}` : STORAGE_KEY;
}

function sanitizeDoneIds(raw) {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter((id) => typeof id === 'string' && VALID_LESSON_IDS.has(id)))];
}

function loadDoneIds(userSub) {
  try {
    // Purge legacy un-scoped localStorage key so progress never leaks across accounts.
    localStorage.removeItem(STORAGE_KEY);
  } catch {}
  try {
    const store = userSub ? localStorage : sessionStorage;
    const saved = JSON.parse(store.getItem(learnStorageKey(userSub)) || '[]');
    return sanitizeDoneIds(saved);
  } catch {
    return [];
  }
}

export default function LearnTab({ holdings = [], patternsMap = {}, usCurrency = 'USD', fxRate = 86, userSub = '', onGoTab, onSelectStock, onOpenChart }) {
  const [section, setSection] = useState('curriculum'); // 'curriculum' | 'glossary'
  const [levelFilter, setLevelFilter] = useState('all'); // 'all' | 'beginner' | 'intermediate' | 'advanced'
  const [topicFilter, setTopicFilter] = useState('all');
  const [lessonQuery, setLessonQuery] = useState('');
  const [glossaryQuery, setGlossaryQuery] = useState('');
  const [hideDone, setHideDone] = useState(false);
  const [activeId, setActiveId] = useState(null);
  const [quizPick, setQuizPick] = useState(null);
  const lastUserSubRef = useRef(userSub);
  const [doneIds, setDoneIds] = useState(() => loadDoneIds(userSub));

  useEffect(() => {
    if (lastUserSubRef.current !== userSub) {
      lastUserSubRef.current = userSub;
      setDoneIds(loadDoneIds(userSub));
      return;
    }
    try {
      const store = userSub ? localStorage : sessionStorage;
      store.setItem(learnStorageKey(userSub), JSON.stringify(sanitizeDoneIds(doneIds)));
    } catch {}
  }, [doneIds, userSub]);

  const doneSet = useMemo(() => new Set(doneIds), [doneIds]);

  const toggleDone = (id) => {
    setDoneIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const markDone = (id) => {
    setDoneIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
  };

  const openLesson = (id) => {
    setActiveId(id);
    setQuizPick(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const totalCount = LESSONS.length;
  const doneCount = LESSONS.filter((l) => doneSet.has(l.id)).length;
  const pctDone = totalCount ? Math.round((doneCount / totalCount) * 100) : 0;

  const levelStats = useMemo(() => {
    const out = {};
    for (const lv of LEVELS) {
      const items = LESSONS.filter((l) => l.level === lv.id);
      const done = items.filter((l) => doneSet.has(l.id)).length;
      out[lv.id] = { total: items.length, done, pct: items.length ? Math.round((done / items.length) * 100) : 0 };
    }
    return out;
  }, [doneSet]);

  const filteredLessons = useMemo(() => {
    const q = lessonQuery.trim().toLowerCase();
    const activeTopic = TOPIC_GROUPS.find((t) => t.id === topicFilter);
    return LESSONS.filter((l) => {
      if (levelFilter !== 'all' && l.level !== levelFilter) return false;
      if (activeTopic?.tags && !activeTopic.tags.includes(l.tag)) return false;
      if (hideDone && doneSet.has(l.id)) return false;
      if (!q) return true;
      const hay = `${l.title} ${l.summary} ${l.tag} ${l.level} ${l.keywords || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [levelFilter, topicFilter, hideDone, lessonQuery, doneSet]);

  const activeLesson = activeId ? LESSONS.find((l) => l.id === activeId) : null;
  const activeIdx = activeLesson ? LESSONS.findIndex((l) => l.id === activeLesson.id) : -1;
  const prevLesson = activeIdx > 0 ? LESSONS[activeIdx - 1] : null;
  const nextLesson = activeIdx >= 0 && activeIdx < LESSONS.length - 1 ? LESSONS[activeIdx + 1] : null;

  if (activeLesson) {
    return (
      <Suspense fallback={<section className="sheet"><div className="empty-state">Loading lesson…</div></section>}>
        <LazyLessonReader
          lessonMeta={activeLesson}
          lessonIndex={activeIdx}
          totalCount={totalCount}
          isDone={doneSet.has(activeLesson.id)}
          quizPick={quizPick}
          setQuizPick={setQuizPick}
          onToggleDone={toggleDone}
          onMarkDone={markDone}
          onBack={() => setActiveId(null)}
          onOpenLesson={openLesson}
          prevLesson={prevLesson}
          nextLesson={nextLesson}
          holdings={holdings}
          patternsMap={patternsMap}
          usCurrency={usCurrency}
          fxRate={fxRate}
          onGoTab={onGoTab}
          onSelectStock={onSelectStock}
          onOpenChart={onOpenChart}
        />
      </Suspense>
    );
  }

  return (
    <section className="sheet">
      <div className="sheet-head">
        <div>
          <h2 className="sheet-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <GraduationCap size={19} /> Market Academy
          </h2>
          <p className="sheet-desc">
            Structured stock market lessons from Beginner to Advanced, written for India &amp; US equity investors. Each lesson includes a visual snapshot, live portfolio examples, a quick check, and a direct link to the matching Meridian tool.
          </p>
        </div>
        <div className="segmented" role="tablist" aria-label="Learn section">
          <button
            type="button"
            role="tab"
            aria-selected={section === 'curriculum'}
            className={`seg-btn ${section === 'curriculum' ? 'active' : ''}`}
            title={`Browse ${totalCount} guided lessons across Beginner, Intermediate, and Advanced tracks`}
            onClick={() => setSection('curriculum')}
          >
            <BookOpen size={13} style={{ marginRight: 5 }} /> Curriculum ({totalCount})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={section === 'glossary'}
            className={`seg-btn ${section === 'glossary' ? 'active' : ''}`}
            title={`Search quick definitions of ${GLOSSARY_COUNT} essential stock market terms`}
            onClick={() => setSection('glossary')}
          >
            Glossary ({GLOSSARY_COUNT})
          </button>
        </div>
      </div>

      <div className="learn-progress-strip">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span className="num" style={{ fontSize: 'var(--text-xs)', fontWeight: 600 }}>
            Your progress: <strong>{doneCount} / {totalCount}</strong> lessons completed ({pctDone}%)
          </span>
          {doneCount > 0 && (
            <button
              type="button"
              className="btn btn-ghost"
              style={{ padding: '2px 8px', fontSize: '0.7rem' }}
              onClick={() => setDoneIds([])}
            >
              <RotateCcw size={12} /> Reset progress
            </button>
          )}
        </div>
        <div className="learn-bar-track">
          <div className="learn-bar-fill" style={{ width: `${pctDone}%` }} />
        </div>
      </div>

      {section === 'curriculum' ? (
        <>
          <div className="toolbar">
            <div className="segmented" role="tablist" aria-label="Filter by level">
              <button type="button" role="tab" aria-selected={levelFilter === 'all'} className={`seg-btn ${levelFilter === 'all' ? 'active' : ''}`} onClick={() => setLevelFilter('all')}>
                All ({totalCount})
              </button>
              {LEVELS.map((lv) => (
                <button
                  key={lv.id}
                  type="button"
                  role="tab"
                  aria-selected={levelFilter === lv.id}
                  className={`seg-btn ${levelFilter === lv.id ? 'active' : ''}`}
                  onClick={() => setLevelFilter(lv.id)}
                >
                  {lv.label} ({levelStats[lv.id].done}/{levelStats[lv.id].total})
                </button>
              ))}
            </div>
            <div className="toolbar-group">
              <div className="cmp-ac-box" style={{ minWidth: 'min(200px, 100%)' }}>
                <Search size={13} className="muted" />
                <input
                  type="text"
                  className="cmp-ac-input"
                  aria-label="Search lessons or topics"
                  placeholder="Search lessons or topics..."
                  value={lessonQuery}
                  onChange={(e) => setLessonQuery(e.target.value)}
                />
              </div>
              <label className="check-label" style={{ fontSize: 'var(--text-xs)' }}>
                <input type="checkbox" checked={hideDone} onChange={(e) => setHideDone(e.target.checked)} />
                Hide completed
              </label>
            </div>
          </div>

          <div className="learn-topic-bar" role="group" aria-label="Filter by topic">
            {TOPIC_GROUPS.map((tg) => {
              const count = tg.tags ? LESSONS.filter((l) => tg.tags.includes(l.tag)).length : LESSONS.length;
              return (
                <button
                  key={tg.id}
                  type="button"
                  aria-pressed={topicFilter === tg.id}
                  className={`learn-topic-chip ${topicFilter === tg.id ? 'active' : ''}`}
                  onClick={() => setTopicFilter(tg.id)}
                >
                  {tg.label} <span className="num">({count})</span>
                </button>
              );
            })}
          </div>

          {levelFilter === 'all' && topicFilter === 'all' && !lessonQuery.trim() && !hideDone && (
            <div className="learn-tracks">
              {LEVELS.map((lv) => {
                const st = levelStats[lv.id];
                return (
                  <button
                    key={lv.id}
                    type="button"
                    className="learn-track-card"
                    onClick={() => setLevelFilter(lv.id)}
                  >
                    <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <span className={`lvl-pill lvl-${lv.id}`}>{lv.label}</span>
                      <span className="muted num" style={{ fontSize: '0.72rem', fontWeight: 600 }}>
                        {st.done}/{st.total} done
                      </span>
                    </span>
                    <span className="muted btn-blk" style={{ fontSize: '0.76rem', margin: '8px 0 10px', lineHeight: 1.45 }}>
                      {lv.desc}
                    </span>
                    <span className="learn-bar-track btn-blk">
                      <span className={`learn-bar-fill lvl-fill-${lv.id} btn-blk`} style={{ width: `${st.pct}%` }}  />
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {filteredLessons.length === 0 ? (
            <div className="empty-state">
              No lessons match your current filter.{' '}
              {(levelFilter !== 'all' || topicFilter !== 'all' || lessonQuery.trim() || hideDone) && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ marginLeft: 8 }}
                  onClick={() => {
                    setLevelFilter('all');
                    setTopicFilter('all');
                    setLessonQuery('');
                    setHideDone(false);
                  }}
                >
                  Clear filters
                </button>
              )}
            </div>
          ) : (
            <div className="learn-groups">
              {LEVELS.filter((lv) => levelFilter === 'all' || levelFilter === lv.id).map((lv) => {
                const items = filteredLessons.filter((l) => l.level === lv.id);
                if (!items.length) return null;
                return (
                  <div key={lv.id} className="learn-group">
                    <div className="learn-group-head">
                      <span className={`lvl-pill lvl-${lv.id}`}>{lv.label}</span>
                      <span className="muted" style={{ fontSize: 'var(--text-xs)' }}>{lv.desc}</span>
                    </div>
                    <div className="learn-grid">
                      {items.map((l) => {
                        const isDone = doneSet.has(l.id);
                        return (
                          <article
                            key={l.id}
                            role="button"
                            tabIndex={0}
                            className={`learn-card ${isDone ? 'done' : ''}`}
                            onClick={() => openLesson(l.id)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                openLesson(l.id);
                              }
                            }}
                          >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                                <span className="pat-status">{l.tag}</span>
                                <span className="muted" style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: '0.64rem' }}>
                                  <ImageIcon size={10} /> Snapshot
                                </span>
                              </div>
                              <span className="muted" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: '0.7rem' }}>
                                {isDone ? (
                                  <span className="pos" style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontWeight: 600 }}>
                                    <CheckCircle2 size={13} /> Done
                                  </span>
                                ) : (
                                  <>
                                    <Clock size={11} /> {l.readMin} min
                                  </>
                                )}
                              </span>
                            </div>
                            <h3 className="learn-card-title">{l.title}</h3>
                            <p className="learn-card-desc">{l.summary}</p>
                            <div className="learn-card-foot">
                              <span>{isDone ? 'Review lesson' : 'Start lesson'}</span>
                              <ArrowRight size={13} />
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      ) : (
        <Suspense fallback={<div className="empty-state">Loading glossary…</div>}>
          <LearnGlossaryPanel
            glossaryQuery={glossaryQuery}
            onChangeGlossaryQuery={setGlossaryQuery}
          />
        </Suspense>
      )}
    </section>
  );
}
