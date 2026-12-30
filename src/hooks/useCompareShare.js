import { useEffect, useMemo, useState } from 'react';
import { useMountedRef } from './useMountedRef';
import { useTransientFlag } from './useTransientFlag';

let compareExportModCache = null;
let compareExportModPromise = null;
function loadCompareExportMod() {
  if (compareExportModCache) return Promise.resolve(compareExportModCache);
  if (!compareExportModPromise) {
    compareExportModPromise = import('../utils/compareExport')
      .then((m) => {
        compareExportModCache = m;
        return m;
      })
      .catch((err) => {
        compareExportModPromise = null;
        throw err;
      });
  }
  return compareExportModPromise;
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function copyTextSafe(txt) {
  try {
    await navigator.clipboard.writeText(txt);
    return true;
  } catch {
    return false;
  }
}

export function useCompareShare({ selected, chartMap, range, usCurrency, fxRate, shareOpen, privacyMode = false, hiddenIndicators = [], onToast }) {
  const [shareMode, setShareMode] = useState('image');
  const [tableFmt, setTableFmt] = useState('aligned');
  const [includePosition, setIncludePosition] = useState(false);
  const [includeSummary, setIncludeSummary] = useState(false);
  const [pngPreview, setPngPreview] = useState({ url: null, blob: null, width: 1200, height: 0, loading: false });
  const [copiedText, flashCopiedText] = useTransientFlag(1800);
  const [copiedImg, flashCopiedImg] = useTransientFlag(1800);
  const [shareHint, setShareHint] = useState('');
  const [exportMod, setExportMod] = useState(() => compareExportModCache);
  const [exportLoadError, setExportLoadError] = useState(false);
  const mountedRef = useMountedRef();

  useEffect(() => {
    if (!shareOpen) {
      setExportLoadError(false);
      return undefined;
    }
    if (exportMod) {
      setExportLoadError(false);
      return undefined;
    }
    let alive = true;
    setExportLoadError(false);
    loadCompareExportMod()
      .then((m) => {
        if (alive) {
          setExportLoadError(false);
          setExportMod(m);
        }
      })
      .catch(() => {
        if (alive) {
          setExportLoadError(true);
          onToast?.('Could not load comparison export module. Please try again.');
        }
      });
    return () => { alive = false; };
  }, [shareOpen, exportMod, onToast]);

  const isPrivacyMode = Boolean(privacyMode) || (typeof document !== 'undefined' && document.documentElement?.dataset?.privacy === 'true');
  const effectiveIncludePosition = isPrivacyMode ? false : includePosition;

  useEffect(() => {
    if (isPrivacyMode && includePosition) {
      setIncludePosition(false);
    }
  }, [isPrivacyMode, includePosition]);

  const notify = (msg) => { if (onToast) onToast(msg); };
  const fileSlug = selected
    .map((s) => String(s.sym || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''))
    .filter(Boolean)
    .join('-vs-') || 'comparison';
  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || '');
  const pasteKey = isMac ? '⌘V' : 'Ctrl+V';

  const exportSections = useMemo(
    () => (shareOpen && selected.length && exportMod
      ? exportMod.buildExportSections(selected, usCurrency, fxRate, { includePosition: effectiveIncludePosition, includeSummary, hiddenIndicators })
      : []),
    [shareOpen, selected, exportMod, usCurrency, fxRate, effectiveIncludePosition, includeSummary, hiddenIndicators]
  );

  const exportRowCount = useMemo(
    () => exportSections.reduce((sum, sec) => sum + sec.rows.length, 0),
    [exportSections]
  );

  const tabularText = useMemo(() => {
    if (!shareOpen || !selected.length || !exportMod) return '';
    return tableFmt === 'markdown'
      ? exportMod.buildMarkdownTable(selected, exportSections, range, effectiveIncludePosition)
      : exportMod.buildAlignedTable(selected, exportSections, range, effectiveIncludePosition);
  }, [shareOpen, selected, exportMod, exportSections, range, tableFmt, effectiveIncludePosition]);

  useEffect(() => {
    if (!shareOpen || shareMode !== 'image' || !selected.length) {
      setPngPreview((p) => (p.url || p.loading ? { url: null, blob: null, width: 1200, height: 0, loading: false } : p));
      return undefined;
    }
    if (!exportMod) {
      const wantLoading = !exportLoadError;
      setPngPreview((p) => (p.loading === wantLoading ? p : { url: null, blob: null, width: 1200, height: 0, loading: wantLoading }));
      return undefined;
    }
    let active = true;
    let createdUrl = null;
    setPngPreview({ url: null, blob: null, width: 1200, height: 0, loading: true });
    // Yield one frame so modal open & Tabular tab clicks stay instantaneously responsive before canvas rendering.
    const timer = setTimeout(() => {
      if (!active) return;
      exportMod.renderComparisonPngBlob({
        stocks: selected,
        chartMap,
        range,
        usCurrency,
        fxRate,
        includePosition: effectiveIncludePosition,
        includeSummary,
        hiddenIndicators,
      }).then((res) => {
        if (!active) return;
        if (res?.blob) {
          createdUrl = URL.createObjectURL(res.blob);
          setPngPreview({ url: createdUrl, blob: res.blob, width: res.width, height: res.height, loading: false });
        } else {
          setPngPreview({ url: null, blob: null, width: 1200, height: 0, loading: false });
        }
      }).catch(() => {
        if (active) setPngPreview({ url: null, blob: null, width: 1200, height: 0, loading: false });
      });
    }, 16);
    return () => {
      active = false;
      clearTimeout(timer);
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [shareOpen, shareMode, selected, exportMod, exportLoadError, chartMap, range, usCurrency, fxRate, effectiveIncludePosition, includeSummary, hiddenIndicators]);

  const ensureExportMod = async () => {
    if (exportMod) return exportMod;
    const mod = await loadCompareExportMod();
    if (mountedRef.current) {
      setExportMod(mod);
      setExportLoadError(false);
    }
    return mod;
  };

  const getPngBlob = async () => {
    const mod = await ensureExportMod();
    return mod.renderComparisonPngBlob({
      stocks: selected,
      chartMap,
      range,
      usCurrency,
      fxRate,
      includePosition: effectiveIncludePosition,
      includeSummary,
      hiddenIndicators,
    });
  };

  const copyPngToClipboard = async () => {
    if (!navigator.clipboard || !window.ClipboardItem) return { copied: false, blob: pngPreview.blob };
    try {
      if (pngPreview.blob) {
        await navigator.clipboard.write([new window.ClipboardItem({ 'image/png': pngPreview.blob })]);
        return { copied: true, blob: pngPreview.blob };
      }
      let resolvedBlob = null;
      const blobPromise = getPngBlob().then((r) => {
        resolvedBlob = r?.blob || null;
        return resolvedBlob;
      });
      // Prevent unhandled rejection if clipboard.write rejects before blobPromise settles
      blobPromise.catch(() => null);
      await navigator.clipboard.write([new window.ClipboardItem({ 'image/png': blobPromise })]);
      return { copied: true, blob: resolvedBlob };
    } catch {
      return { copied: false, blob: pngPreview.blob };
    }
  };

  const handleDownloadPng = async (quiet = false) => {
    try {
      const blob = pngPreview.blob || (await getPngBlob())?.blob;
      if (!mountedRef.current) return null;
      if (!blob) {
        if (!quiet) notify('Could not generate image');
        return null;
      }
      triggerDownload(blob, `meridian-${fileSlug}.png`);
      if (!quiet) {
        const msg = `Downloaded meridian-${fileSlug}.png`;
        setShareHint(msg);
        notify(msg);
      }
      return blob;
    } catch {
      if (!quiet && mountedRef.current) notify('Could not generate image');
      return null;
    }
  };

  const handleCopyImage = async () => {
    try {
      const { copied } = await copyPngToClipboard();
      if (!mountedRef.current) return;
      if (copied) {
        flashCopiedImg();
        const msg = `PNG copied to clipboard. Press ${pasteKey} inside any post box to paste it.`;
        setShareHint(msg);
        notify(msg);
        return;
      }
      const blob = await handleDownloadPng(true);
      if (!mountedRef.current) return;
      if (blob) {
        const msg = `Browser blocked clipboard image copy. Downloaded meridian-${fileSlug}.png instead so you can attach it.`;
        setShareHint(msg);
        notify(msg);
      } else {
        notify('Could not copy or generate comparison image');
      }
    } catch {
      if (mountedRef.current) notify('Could not copy or generate comparison image');
    }
  };

  const handleCopyTable = async () => {
    if (!selected.length) return;
    try {
      let textToCopy = tabularText;
      if (!textToCopy) {
        const mod = await ensureExportMod();
        if (!mountedRef.current) return;
        const secs = exportSections.length
          ? exportSections
          : mod.buildExportSections(selected, usCurrency, fxRate, { includePosition: effectiveIncludePosition, includeSummary, hiddenIndicators });
        textToCopy = tableFmt === 'markdown'
          ? mod.buildMarkdownTable(selected, secs, range, effectiveIncludePosition)
          : mod.buildAlignedTable(selected, secs, range, effectiveIncludePosition);
      }
      if (!textToCopy) return;
      const ok = await copyTextSafe(textToCopy);
      if (!mountedRef.current) return;
      if (ok) {
        flashCopiedText();
        notify(`${tableFmt === 'markdown' ? 'Markdown' : 'Aligned'} table copied`);
      } else {
        notify('Could not copy table');
      }
    } catch {
      if (mountedRef.current) {
        setExportLoadError(true);
        notify('Could not copy table');
      }
    }
  };

  const handleDownloadCsv = async () => {
    if (!selected.length) return;
    try {
      const mod = await ensureExportMod();
      if (!mountedRef.current) return;
      const secs = exportSections.length
        ? exportSections
        : mod.buildExportSections(selected, usCurrency, fxRate, { includePosition: effectiveIncludePosition, includeSummary, hiddenIndicators });
      const csv = mod.buildCsv(selected, secs);
      triggerDownload(new Blob([csv], { type: 'text/csv;charset=utf-8;' }), `meridian-${fileSlug}.csv`);
      notify('Comparison CSV downloaded');
    } catch {
      if (mountedRef.current) notify('Could not export comparison CSV');
    }
  };

  const handleSocial = async (channel) => {
    try {
      const mod = await ensureExportMod();
      if (!mountedRef.current) return;
      const title = `Stock Comparison: ${selected.map((s) => s.sym).join(' vs ')}`;
      const caption = mod.buildCompactCaption(selected, range, usCurrency, fxRate);

      if (shareMode === 'image') {
        if (channel === 'native' && navigator.share) {
          try {
            const blob = pngPreview.blob || (await getPngBlob())?.blob;
            if (!mountedRef.current) return;
            const file = blob ? new File([blob], `meridian-${fileSlug}.png`, { type: 'image/png' }) : null;
            if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
              await navigator.share({ title, text: caption, files: [file] });
              return;
            }
            await navigator.share({ title, text: caption });
          } catch {}
          return;
        }

        const { copied, blob: cachedOrCopied } = await copyPngToClipboard();
        if (!mountedRef.current) return;
        const blob = cachedOrCopied || pngPreview.blob || (await getPngBlob())?.blob;
        if (!mountedRef.current) return;
        const filename = `meridian-${fileSlug}.png`;
        if (blob) triggerDownload(blob, filename);

        const channelNames = { x: 'X', linkedin: 'LinkedIn', whatsapp: 'WhatsApp', telegram: 'Telegram', reddit: 'Reddit' };
        const chName = channelNames[channel] || channel;
        const hint = copied
          ? `PNG copied & downloaded (${filename}). Press ${pasteKey} inside the ${chName} post box to paste the image (or attach the file).`
          : blob
          ? `Downloaded ${filename} (clipboard copy was blocked by the browser). Click the photo icon in ${chName} to attach it.`
          : `Opened ${chName} share with text summary (could not generate PNG image).`;

        const urls = {
          x: `https://x.com/intent/post?text=${encodeURIComponent(caption)}`,
          linkedin: `https://www.linkedin.com/feed/?shareActive=true&mini=true&text=${encodeURIComponent(caption)}`,
          whatsapp: `https://wa.me/?text=${encodeURIComponent(caption)}`,
          telegram: `https://t.me/share/url?url=${encodeURIComponent(' ')}&text=${encodeURIComponent(caption)}`,
          reddit: `https://www.reddit.com/submit?type=IMAGE&title=${encodeURIComponent(title)}`,
        };
        if (urls[channel]) window.open(urls[channel], '_blank', 'noopener,noreferrer');
        setShareHint(hint);
        notify(hint);
        return;
      }

      let fullTable = tabularText;
      if (!fullTable && selected.length) {
        const secs = exportSections.length
          ? exportSections
          : mod.buildExportSections(selected, usCurrency, fxRate, { includePosition: effectiveIncludePosition, includeSummary, hiddenIndicators });
        fullTable = tableFmt === 'markdown'
          ? mod.buildMarkdownTable(selected, secs, range, effectiveIncludePosition)
          : mod.buildAlignedTable(selected, secs, range, effectiveIncludePosition);
      }
      if (channel === 'native' && navigator.share) {
        try {
          await navigator.share({ title, text: fullTable });
        } catch {}
        return;
      }

      const copied = await copyTextSafe(fullTable);
      if (!mountedRef.current) return;
      const MAX_URL = 3800;
      // Never transmit personal position balances/quantities in third-party GET query strings (CWE-598).
      const allowFullInUrl = !effectiveIncludePosition;

      if (channel === 'x') {
        window.open(`https://x.com/intent/post?text=${encodeURIComponent(caption)}`, '_blank', 'noopener,noreferrer');
        notify(
          copied
            ? 'Full table copied to clipboard. X limits tweets to 280 chars, so paste as a reply or switch to Image.'
            : 'Opened X with a short caption (clipboard copy was blocked — use Copy table to copy manually).'
        );
      } else if (channel === 'whatsapp') {
        const url = allowFullInUrl ? `https://wa.me/?text=${encodeURIComponent(fullTable)}` : '';
        const useFull = allowFullInUrl && url.length <= MAX_URL;
        window.open(useFull ? url : `https://wa.me/?text=${encodeURIComponent(caption)}`, '_blank', 'noopener,noreferrer');
        notify(
          !allowFullInUrl
            ? copied
              ? `Position table copied to clipboard (omitted from link URL for privacy). Press ${pasteKey} in WhatsApp to paste.`
              : 'Opened WhatsApp without position details for privacy (clipboard copy was blocked — use Copy table to paste manually).'
            : useFull
            ? copied
              ? 'Opened WhatsApp with the full table (also copied to clipboard).'
              : 'Opened WhatsApp with the full table.'
            : copied
            ? 'Full table is too long for a link, so it was copied. Paste it into WhatsApp.'
            : 'Full table is too long for a link and clipboard copy was blocked — use Copy table to paste into WhatsApp.'
        );
      } else if (channel === 'telegram') {
        const url = allowFullInUrl ? `https://t.me/share/url?url=${encodeURIComponent(' ')}&text=${encodeURIComponent(fullTable)}` : '';
        const useFull = allowFullInUrl && url.length <= MAX_URL;
        window.open(useFull ? url : `https://t.me/share/url?url=${encodeURIComponent(' ')}&text=${encodeURIComponent(caption)}`, '_blank', 'noopener,noreferrer');
        notify(
          !allowFullInUrl
            ? copied
              ? `Position table copied to clipboard (omitted from link URL for privacy). Press ${pasteKey} in Telegram to paste.`
              : 'Opened Telegram without position details for privacy (clipboard copy was blocked — use Copy table to paste manually).'
            : useFull
            ? copied
              ? 'Opened Telegram with the full table (also copied to clipboard).'
              : 'Opened Telegram with the full table.'
            : copied
            ? 'Full table copied to clipboard. Paste it into Telegram.'
            : 'Full table is too long for a link and clipboard copy was blocked — use Copy table to paste into Telegram.'
        );
      } else if (channel === 'linkedin') {
        const url = allowFullInUrl ? `https://www.linkedin.com/feed/?shareActive=true&mini=true&text=${encodeURIComponent(fullTable)}` : '';
        const useFull = allowFullInUrl && url.length <= MAX_URL;
        window.open(useFull ? url : `https://www.linkedin.com/feed/?shareActive=true&mini=true&text=${encodeURIComponent(caption)}`, '_blank', 'noopener,noreferrer');
        notify(
          !allowFullInUrl
            ? copied
              ? `Position table copied to clipboard (omitted from link URL for privacy). Press ${pasteKey} in LinkedIn to paste.`
              : 'Opened LinkedIn without position details for privacy (clipboard copy was blocked — use Copy table to paste manually).'
            : useFull
            ? copied
              ? 'Full table copied and prefilled for LinkedIn.'
              : 'Opened LinkedIn with the full table.'
            : copied
            ? 'Full table copied to clipboard. Paste it into LinkedIn.'
            : 'Full table is too long for a link and clipboard copy was blocked — use Copy table to paste into LinkedIn.'
        );
      } else if (channel === 'reddit') {
        const url = allowFullInUrl ? `https://www.reddit.com/submit?title=${encodeURIComponent(title)}&text=${encodeURIComponent(fullTable)}` : '';
        const useFull = allowFullInUrl && url.length <= MAX_URL;
        window.open(useFull ? url : `https://www.reddit.com/submit?title=${encodeURIComponent(title)}&text=${encodeURIComponent(caption)}`, '_blank', 'noopener,noreferrer');
        notify(
          !allowFullInUrl
            ? copied
              ? `Position table copied to clipboard (omitted from link URL for privacy). Press ${pasteKey} in Reddit to paste.`
              : 'Opened Reddit without position details for privacy (clipboard copy was blocked — use Copy table to paste manually).'
            : useFull
            ? copied
              ? 'Opened Reddit with the full table (also copied to clipboard).'
              : 'Opened Reddit with the full table.'
            : copied
            ? 'Full table copied to clipboard. Paste it into the Reddit post body.'
            : 'Full table is too long for a link and clipboard copy was blocked — use Copy table to paste into the Reddit post body.'
        );
      }
    } catch {
      if (mountedRef.current) notify('Could not prepare comparison share');
    }
  };

  return {
    shareMode,
    setShareMode,
    tableFmt,
    setTableFmt,
    includePosition: effectiveIncludePosition,
    setIncludePosition,
    privacyMode: isPrivacyMode,
    includeSummary,
    setIncludeSummary,
    pngPreview,
    copiedText,
    copiedImg,
    shareHint,
    setShareHint,
    fileSlug,
    pasteKey,
    exportSections,
    exportRowCount,
    tabularText,
    handleDownloadPng,
    handleCopyImage,
    handleCopyTable,
    handleDownloadCsv,
    handleSocial,
  };
}
