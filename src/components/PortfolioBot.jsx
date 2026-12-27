import React, { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Loader2, MessageSquare, Send, Sparkles, Trash2, X } from 'lucide-react';
import { hasActiveEscapeLayer, useEscapeKey } from '../hooks/useEscapeKey';
import { apiPost } from '../utils/api';

const MONEY_TOKEN_RE = /([+-−]?(?:₹|\$)\s?[\d,]+(?:\.\d+)?(?:\s?(?:Cr|L|k|K|M|B|T))?)/g;
const IS_MONEY_TOKEN_RE = /^[+-−]?(?:₹|\$)\s?[\d,]+(?:\.\d+)?(?:\s?(?:Cr|L|k|K|M|B|T))?$/;

const STARTERS = [
  'Portfolio summary & today',
  'Top 5 gainers and losers',
  'Nifty 50 stocks with ROE > 20 and P/E < 30',
  'Oversold Nifty 500 stocks',
  'Top 5 Nasdaq 100 gainers today',
  'Double Bottom or Rounding Bottom',
  'Upcoming dividends',
  'Tax-loss harvesting candidates',
];

function renderMoneyAwareText(text, maskSensitive, keyPrefix) {
  if (!maskSensitive) return text;
  const segments = String(text).split(MONEY_TOKEN_RE);
  if (segments.length === 1) return text;
  return segments.map((seg, idx) =>
    IS_MONEY_TOKEN_RE.test(seg)
      ? <span key={`${keyPrefix}-${idx}`} className="privacy-sensitive">{seg}</span>
      : <React.Fragment key={`${keyPrefix}-${idx}`}>{seg}</React.Fragment>
  );
}

function renderRichLine(line, maskSensitive = false) {
  // Lightweight bold (**text**) and italic (*text*) rendering
  const parts = String(line).split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g);
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={i}>{renderMoneyAwareText(part.slice(2, -2), maskSensitive, `b${i}`)}</strong>;
    }
    if (part.startsWith('*') && part.endsWith('*')) {
      return <em key={i}>{renderMoneyAwareText(part.slice(1, -1), maskSensitive, `i${i}`)}</em>;
    }
    return <React.Fragment key={i}>{renderMoneyAwareText(part, maskSensitive, `t${i}`)}</React.Fragment>;
  });
}

export default function PortfolioBot({
  usCurrency = 'USD',
  autoFetchEnabled = false,
  privacyMode,
  initialOpen = false,
  onSelectStock,
  onOpenChart,
  onGoTab,
  onOpenSector,
  onCompareSyms,
  onToast,
}) {
  const [domPrivacy, setDomPrivacy] = useState(
    () => typeof document !== 'undefined' && document.documentElement?.dataset?.privacy === 'true'
  );
  useEffect(() => {
    if (typeof privacyMode === 'boolean' || typeof document === 'undefined' || typeof MutationObserver === 'undefined') {
      return undefined;
    }
    const root = document.documentElement;
    const sync = () => setDomPrivacy(root?.dataset?.privacy === 'true');
    sync();
    const obs = new MutationObserver(sync);
    obs.observe(root, { attributes: true, attributeFilter: ['data-privacy'] });
    return () => obs.disconnect();
  }, [privacyMode]);
  const isPrivacyMode = typeof privacyMode === 'boolean' ? privacyMode : domPrivacy;
  const [open, setOpen] = useState(Boolean(initialOpen));
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const askBusyRef = useRef(false);
  const [deepBusy, setDeepBusy] = useState(false);
  const deepBusyRef = useRef(false);
  const [engine, setEngine] = useState('local');
  const [messages, setMessages] = useState([]);
  const lastSymsRef = useRef([]);
  const askSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const scrollRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      askBusyRef.current = false;
      askSeqRef.current += 1;
    };
  }, []);

  const openRef = useRef(open);
  openRef.current = open;

  useEscapeKey(() => setOpen(false), open);

  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j') {
        if (!openRef.current && hasActiveEscapeLayer()) return;
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    const t = setTimeout(() => inputRef.current?.focus(), 60);
    return () => clearTimeout(t);
  }, [open]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, busy, open]);

  const ask = async (text) => {
    const q = String(text ?? input).trim();
    if (!q || busy || askBusyRef.current) return;
    askBusyRef.current = true;
    setInput('');
    const userMsg = { id: `${Date.now()}-u`, role: 'user', text: q };
    const nextHist = [...messages, userMsg];
    setMessages(nextHist);
    setBusy(true);
    const seq = ++askSeqRef.current;
    try {
      const data = await apiPost('/api/assistant/ask', {
        question: q,
        usCurrency,
        privacyMode: isPrivacyMode,
        lastSyms: lastSymsRef.current,
        history: nextHist.slice(-6).map((m) => ({ role: m.role, text: m.text })),
      });
      if (!mountedRef.current || seq !== askSeqRef.current || data?.aborted || data?.httpStatus === 401) return;
      if (data?.syms?.length) lastSymsRef.current = data.syms;
      if (data?.engine) setEngine(data.engine);
      setMessages((prev) => [
        ...prev,
        {
          id: `${Date.now()}-a`,
          role: 'assistant',
          text: data?.text || data?.error || 'Could not answer right now.',
          table: data?.table,
          actions: data?.actions,
          matched: data?.matched !== false,
          engine: data?.engine || 'local',
          question: q,
        },
      ]);
    } catch {
      if (!mountedRef.current || seq !== askSeqRef.current) return;
      setMessages((prev) => [
        ...prev,
        { id: `${Date.now()}-e`, role: 'assistant', text: 'Network error while querying your portfolio.' },
      ]);
    } finally {
      if (seq === askSeqRef.current) {
        askBusyRef.current = false;
        if (mountedRef.current) setBusy(false);
      }
    }
  };

  const askDeep = async (question) => {
    if (deepBusyRef.current) return;
    deepBusyRef.current = true;
    setDeepBusy(true);
    try {
      const data = await apiPost('/api/assistant/deep', { question });
      if (!mountedRef.current || data?.aborted || data?.httpStatus === 401) return;
      if (data?.ok && onToast) {
        onToast('Sent to Antigravity for deep portfolio analysis.');
      } else if (onToast) {
        onToast(data?.error || 'Could not start deep analysis.');
      }
    } catch {
      if (mountedRef.current && onToast) onToast('Could not start deep analysis.');
    } finally {
      deepBusyRef.current = false;
      if (mountedRef.current) setDeepBusy(false);
    }
  };

  const runAction = (act) => {
    if (act.type === 'stock' && onSelectStock) onSelectStock(act.sym, act.market);
    else if (act.type === 'chart' && onOpenChart) onOpenChart(act.sym, act.market);
    else if (act.type === 'tab' && onGoTab) onGoTab(act.tab);
    else if (act.type === 'sector' && onOpenSector) onOpenSector(act.sector);
    else if (act.type === 'compare' && onCompareSyms) onCompareSyms(act.syms);
  };

  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || '');

  return (
    <>
      {!open && (
        <button
          type="button"
          className="bot-fab"
          onClick={() => setOpen(true)}
          aria-label="Open Meridian portfolio assistant"
          title={`Ask Meridian about your portfolio (${isMac ? '⌘J' : 'Ctrl+J'})`}
        >
          <Sparkles size={16} />
          <span>Ask Meridian</span>
        </button>
      )}

      {open && (
        <aside className="bot-panel" role="dialog" aria-label="Meridian portfolio assistant">
          <div className="bot-head">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className="bot-avatar"><Sparkles size={14} /></span>
              <div>
                <div className="bot-title">
                  Ask Meridian
                  <span className="bot-badge">{engine === 'gemini' ? 'Gemini AI' : 'Instant'}</span>
                </div>
                <div className="bot-sub">Ask anything about your holdings, patterns &amp; markets</div>
              </div>
            </div>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
              {messages.length > 0 && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ padding: 6 }}
                  title="Clear conversation"
                  aria-label="Clear conversation"
                  onClick={() => {
                    askSeqRef.current += 1;
                    askBusyRef.current = false;
                    setBusy(false);
                    setMessages([]);
                    lastSymsRef.current = [];
                  }}
                >
                  <Trash2 size={14} />
                </button>
              )}
              <button
                type="button"
                className="btn btn-ghost"
                style={{ padding: 6 }}
                aria-label="Close assistant"
                onClick={() => setOpen(false)}
              >
                <X size={16} />
              </button>
            </div>
          </div>

          <div className="bot-body" ref={scrollRef}>
            {messages.length === 0 ? (
              <div className="bot-welcome">
                <MessageSquare size={22} style={{ color: 'var(--accent)', opacity: 0.85 }} />
                <p>
                  Ask in plain English about your portfolio value, gainers, losers, single stocks, sectors, indicators, chart patterns, IPOs, or dividends.
                </p>
                <div className="bot-chips">
                  {STARTERS.map((s) => (
                    <button key={s} type="button" className="bot-chip" onClick={() => ask(s)}>
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((m) => (
                <div key={m.id} className={`bot-msg bot-msg-${m.role}`}>
                  <div className="bot-bubble">
                    {String(m.text || '').split('\n').map((line, i) => (
                      <div key={i} className={line.trim() === '' ? 'bot-gap' : 'bot-line'}>
                        {renderRichLine(line, m.role === 'assistant' && isPrivacyMode)}
                      </div>
                    ))}

                    {m.table && Array.isArray(m.table.headers) && Array.isArray(m.table.rows) && m.table.rows.length > 0 && (
                      <div className="bot-table-wrap">
                        <table className="bot-table">
                          <thead>
                            <tr>
                              {m.table.headers.map((h, i) => (
                                <th key={i}>{h}</th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {m.table.rows.map((row, ri) => (
                              <tr key={ri}>
                                {(Array.isArray(row) ? row : []).map((cell, ci) => {
                                  if (cell && typeof cell === 'object' && cell.sym) {
                                    return (
                                      <td key={ci}>
                                        <button
                                          type="button"
                                          className="bot-sym-btn"
                                          onClick={() => onSelectStock && onSelectStock(cell.sym, cell.market)}
                                        >
                                          {cell.sym}
                                        </button>
                                      </td>
                                    );
                                  }
                                  if (cell && typeof cell === 'object') {
                                    return (
                                      <td key={ci} className={`num ${cell.cls || ''}`}>
                                        {renderMoneyAwareText(cell.text, isPrivacyMode, `c${ri}-${ci}`)}
                                      </td>
                                    );
                                  }
                                  return (
                                    <td key={ci} className="num">
                                      {renderMoneyAwareText(cell, isPrivacyMode, `c${ri}-${ci}`)}
                                    </td>
                                  );
                                })}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {(m.actions?.length > 0 || (m.role === 'assistant' && m.matched === false && autoFetchEnabled)) && (
                      <div className="bot-actions">
                        {(m.actions || []).map((act, i) => (
                          <button key={i} type="button" className="bot-act-btn" onClick={() => runAction(act)}>
                            {act.label} <ArrowUpRight size={11} />
                          </button>
                        ))}
                        {m.matched === false && autoFetchEnabled && m.question && (
                          <button type="button" className="bot-act-btn" disabled={deepBusy} onClick={() => askDeep(m.question)}>
                            <Sparkles size={11} /> Deep analysis in Antigravity
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              ))
            )}
            {busy && (
              <div className="bot-msg bot-msg-assistant">
                <div className="bot-bubble" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <Loader2 size={13} className="spin" /> Thinking...
                </div>
              </div>
            )}
          </div>

          <form
            className="bot-form"
            onSubmit={(e) => {
              e.preventDefault();
              ask();
            }}
          >
            <input
              ref={inputRef}
              type="text"
              className="bot-input"
              aria-label="Ask Meridian about your portfolio"
              placeholder="e.g. Top 5 RSI < 35, tell me about NVDA..."
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={busy}
            />
            <button type="submit" className="btn btn-primary bot-send" disabled={busy || !input.trim()} aria-label="Send question">
              <Send size={14} />
            </button>
          </form>
          <div className="bot-foot">
            Grounded in your local SQLite portfolio · For analytics only, not investment advice
          </div>
        </aside>
      )}
    </>
  );
}
