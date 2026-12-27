import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, CheckCircle2, Circle, Clock, Lightbulb, LineChart } from 'lucide-react';
import { LEVEL_LABEL, LIVE_EXAMPLE_TONE_STYLES, getLiveExamples } from './learnLiveExamples';

const tierLessonsCache = new Map();
const tierVisualCache = new Map();

async function loadTierLessons(level) {
  if (tierLessonsCache.has(level)) return tierLessonsCache.get(level);
  let list = [];
  if (level === 'beginner') {
    const mod = await import('../../data/learn/beginnerLessons');
    list = mod.BEGINNER_LESSONS || [];
  } else if (level === 'intermediate') {
    const mod = await import('../../data/learn/intermediateLessons');
    list = mod.INTERMEDIATE_LESSONS || [];
  } else {
    const mod = await import('../../data/learn/advancedLessons');
    list = mod.ADVANCED_LESSONS || [];
  }
  tierLessonsCache.set(level, list);
  return list;
}

async function loadTierVisual(level) {
  if (tierVisualCache.has(level)) return tierVisualCache.get(level);
  let fn = null;
  if (level === 'beginner') {
    const mod = await import('./BeginnerVisuals');
    fn = mod.renderBeginnerVisual;
  } else if (level === 'intermediate') {
    const mod = await import('./IntermediateVisuals');
    fn = mod.renderIntermediateVisual;
  } else {
    const mod = await import('./AdvancedVisuals');
    fn = mod.renderAdvancedVisual;
  }
  tierVisualCache.set(level, fn);
  return fn;
}

function MiniSpark({ spark, color = '#0d9488' }) {
  if (!Array.isArray(spark)) return null;
  const pts = spark
    .filter((v) => v != null && v !== '' && typeof v !== 'boolean')
    .map(Number)
    .filter(Number.isFinite);
  if (pts.length < 3) return null;
  const W = 96, H = 28, pad = 2;
  const min = Math.min(...pts), max = Math.max(...pts);
  const span = max - min || 1;
  const d = pts.map((v, i) => `${i === 0 ? 'M' : 'L'}${(pad + (i / (pts.length - 1)) * (W - pad * 2)).toFixed(1)},${(pad + ((max - v) / span) * (H - pad * 2)).toFixed(1)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: 88, height: 26, flexShrink: 0 }} aria-hidden="true">
      <path d={d} fill="none" stroke={color} strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  );
}

export default function LazyLessonReader({
  lessonMeta,
  lessonIndex,
  totalCount,
  isDone,
  quizPick,
  setQuizPick,
  onToggleDone,
  onMarkDone,
  onBack,
  onOpenLesson,
  prevLesson,
  nextLesson,
  holdings,
  patternsMap,
  usCurrency,
  fxRate,
  onGoTab,
  onSelectStock,
  onOpenChart,
}) {
  const [loaded, setLoaded] = useState(() => {
    const cachedLessons = tierLessonsCache.get(lessonMeta.level);
    const cachedVisual = tierVisualCache.get(lessonMeta.level);
    const found = cachedLessons?.find((l) => l.id === lessonMeta.id) || null;
    return found && cachedVisual ? { lesson: found, renderVisual: cachedVisual } : null;
  });
  const [loadError, setLoadError] = useState('');
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoadError('');
    const cachedLessons = tierLessonsCache.get(lessonMeta.level);
    const cachedVisual = tierVisualCache.get(lessonMeta.level);
    const foundCached = cachedLessons?.find((l) => l.id === lessonMeta.id) || null;
    if (foundCached && cachedVisual) {
      setLoaded({ lesson: foundCached, renderVisual: cachedVisual });
      return () => { alive = false; };
    }
    setLoaded(null);
    Promise.all([loadTierLessons(lessonMeta.level), loadTierVisual(lessonMeta.level)])
      .then(([list, renderVisual]) => {
        if (!alive) return;
        const found = list.find((l) => l.id === lessonMeta.id) || null;
        setLoaded({ lesson: found, renderVisual });
      })
      .catch(() => {
        if (alive) setLoadError('Could not load lesson content. Please try again.');
      });
    return () => { alive = false; };
  }, [lessonMeta.id, lessonMeta.level, retryCount]);

  const live = useMemo(
    () => getLiveExamples(lessonMeta.id, holdings, patternsMap, usCurrency, fxRate),
    [lessonMeta.id, holdings, patternsMap, usCurrency, fxRate]
  );

  if (loadError) {
    return (
      <section className="sheet learn-reader">
        <div className="learn-reader-bar">
          <button type="button" className="btn btn-ghost" onClick={onBack}>
            <ArrowLeft size={14} /> Back to curriculum
          </button>
        </div>
        <div className="empty-state" role="alert" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
          <span>{loadError}</span>
          <button type="button" className="btn btn-primary" onClick={() => setRetryCount((n) => n + 1)}>
            Retry
          </button>
        </div>
      </section>
    );
  }

  if (!loaded || !loaded.lesson) {
    return (
      <section className="sheet learn-reader">
        <div className="learn-reader-bar">
          <button type="button" className="btn btn-ghost" onClick={onBack}>
            <ArrowLeft size={14} /> Back to curriculum
          </button>
        </div>
        <div className="empty-state">Loading lesson &ldquo;{lessonMeta.title}&rdquo;…</div>
      </section>
    );
  }

  const { lesson, renderVisual } = loaded;
  const quiz = lesson.quiz;
  const isCorrect = quiz && quizPick === quiz.answerIdx;

  return (
    <section className="sheet learn-reader">
      <div className="learn-reader-bar">
        <button type="button" className="btn btn-ghost" onClick={onBack}>
          <ArrowLeft size={14} /> Back to curriculum
        </button>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span className="muted num" style={{ fontSize: 'var(--text-xs)' }}>
            Lesson {lessonIndex + 1} of {totalCount}
          </span>
          <button
            type="button"
            className={`btn ${isDone ? 'btn-primary' : ''}`}
            aria-pressed={isDone}
            onClick={() => onToggleDone(lesson.id)}
          >
            {isDone ? <CheckCircle2 size={14} /> : <Circle size={14} />}
            {isDone ? 'Completed' : 'Mark complete'}
          </button>
        </div>
      </div>

      <article className="learn-article">
        <div className="learn-meta-row">
          <span className={`lvl-pill lvl-${lesson.level}`}>{LEVEL_LABEL[lesson.level]}</span>
          <span className="pat-status">{lesson.tag}</span>
          <span className="muted" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 'var(--text-xs)' }}>
            <Clock size={12} /> {lesson.readMin} min read
          </span>
        </div>

        <h1 className="learn-article-title">{lesson.title}</h1>
        <p className="learn-article-lead">{lesson.summary}</p>

        {renderVisual ? renderVisual(lesson.id) : null}

        <div className="learn-sections">
          {lesson.sections.map((sec) => (
            <section key={sec.heading} className="learn-sec">
              <h3>{sec.heading}</h3>
              {sec.body && <p>{sec.body}</p>}
              {sec.bullets && (
                <ul>
                  {sec.bullets.map((b, i) => (
                    <li key={i}>{b}</li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </div>

        {lesson.example && (
          <div className="learn-example">
            <div className="learn-example-head">
              <Lightbulb size={15} />
              <strong>{lesson.example.title}</strong>
            </div>
            <p>{lesson.example.text}</p>
          </div>
        )}

        {live.length > 0 && (
          <div className="learn-live-box">
            <div className="learn-live-head">
              <strong>Live examples from your portfolio right now</strong>
              <span className="muted" style={{ fontSize: '0.7rem' }}>Click any card to inspect the real stock or chart</span>
            </div>
            <div className="learn-live-grid">
              {live.map((ex) => (
                <button
                  key={`${ex.market || 'IN'}:${ex.sym}`}
                  type="button"
                  className="learn-live-card"
                  onClick={() => {
                    if (ex.openChart && onOpenChart) onOpenChart(ex.sym, ex.market || '');
                    else if (onSelectStock) onSelectStock(ex.sym, ex.market || '');
                  }}
                >
                  <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <strong style={{ fontSize: '0.84rem' }}>{ex.sym}</strong>
                    <span className="learn-live-badge" style={LIVE_EXAMPLE_TONE_STYLES[ex.tone] || LIVE_EXAMPLE_TONE_STYLES.accent}>
                      {ex.label}
                    </span>
                  </span>
                  {ex.spark && <MiniSpark spark={ex.spark} color={ex.color} />}
                  <span className="muted num" style={{ fontSize: '0.7rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                    <span>{ex.sub}</span>
                    {ex.openChart && <LineChart size={12} />}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {lesson.keyTakeaways?.length > 0 && (
          <div className="learn-takeaways">
            <h4>Key takeaways</h4>
            <ul>
              {lesson.keyTakeaways.map((t, i) => (
                <li key={i}>{t}</li>
              ))}
            </ul>
          </div>
        )}

        {quiz && (
          <div className="learn-quiz">
            <h4>Quick check</h4>
            <p className="learn-quiz-q">{quiz.question}</p>
            <div className="learn-quiz-opts">
              {quiz.options.map((opt, idx) => {
                let cls = 'learn-quiz-opt';
                if (quizPick !== null) {
                  if (idx === quiz.answerIdx) cls += ' correct';
                  else if (idx === quizPick) cls += ' wrong';
                }
                return (
                  <button
                    key={idx}
                    type="button"
                    className={cls}
                    onClick={() => {
                      setQuizPick(idx);
                      if (idx === quiz.answerIdx && !isDone) onMarkDone(lesson.id);
                    }}
                  >
                    <span className="learn-quiz-letter">{String.fromCharCode(65 + idx)}</span>
                    <span>{opt}</span>
                  </button>
                );
              })}
            </div>
            {quizPick !== null && (
              <div className={`learn-quiz-fb ${isCorrect ? 'pos' : 'neg'}`}>
                <strong>{isCorrect ? 'Correct.' : 'Not quite.'}</strong> {quiz.explanation}
              </div>
            )}
          </div>
        )}

        {lesson.inMeridian && onGoTab && (
          <div className="learn-try">
            <span>Apply this directly on your own portfolio:</span>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => onGoTab(lesson.inMeridian.tab)}
            >
              {lesson.inMeridian.label} <ArrowRight size={14} />
            </button>
          </div>
        )}

        <div className="learn-reader-foot">
          {prevLesson ? (
            <button type="button" className="btn" onClick={() => onOpenLesson(prevLesson.id)}>
              <ArrowLeft size={14} /> {prevLesson.title}
            </button>
          ) : <span />}
          {nextLesson ? (
            <button type="button" className="btn btn-primary" onClick={() => onOpenLesson(nextLesson.id)}>
              Next: {nextLesson.title} <ArrowRight size={14} />
            </button>
          ) : (
            <button type="button" className="btn btn-primary" onClick={onBack}>
              <CheckCircle2 size={14} /> Back to curriculum
            </button>
          )}
        </div>
      </article>
    </section>
  );
}
