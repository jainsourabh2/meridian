import fs from 'node:fs';
import * as store from '../../db.mjs';
import { ROOT } from '../config.mjs';
import { createAntigravityConversation } from '../prompts.mjs';
import {
  UNTRUSTED_DATA_GUARD,
  fetchWithTimeout,
  makeTempJsonPath,
  unlinkTempFiles,
} from '../security.mjs';

export const IPO_VIDEO_CHANNEL_ID = 'UCZ56bfzgD7hIYGZ2k5SEtbA';
export const IPO_VIDEO_CHANNEL_HANDLE = '@VibhorVarshney';
export const IPO_VIDEO_CHANNEL_NAME = 'Vibhor Varshney';
export const IPO_VIDEO_CHANNEL_URL = 'https://www.youtube.com/@VibhorVarshney/videos';
export const DAILY_IPO_VIDEO_SCAN_HHMM = '08:20';

const VALID_VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const RSS_FEED_URL = `https://www.youtube.com/feeds/videos.xml?channel_id=${IPO_VIDEO_CHANNEL_ID}`;
const INNERTUBE_PLAYER_URL = 'https://www.youtube.com/youtubei/v1/player?prettyPrint=false';
const INNERTUBE_BROWSE_URL = 'https://www.youtube.com/youtubei/v1/browse?prettyPrint=false';
const UPLOADS_PLAYLIST_ID = `VL${IPO_VIDEO_CHANNEL_ID.replace(/^UC/, 'UU')}`;
const ANDROID_UA = 'com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip';

// Generic corporate/industry suffixes stripped when deriving distinctive company name tokens.
const GENERIC_CORP_TOKENS = new Set([
  'limited', 'ltd', 'india', 'indian', 'pvt', 'private', 'public', 'company', 'co', 'corp', 'corporation',
  'inc', 'plc', 'trust', 'invit', 'ipo', 'sme', 'mainboard', 'industries', 'industry', 'technologies',
  'technology', 'tech', 'engineering', 'services', 'service', 'systems', 'system', 'solutions', 'solution',
  'enterprises', 'enterprise', 'holdings', 'holding', 'group', 'global', 'international', 'infra',
  'infrastructure', 'projects', 'project', 'capital', 'financial', 'finance', 'ventures', 'venture',
  'the', 'and', 'of', 'for', 'in',
]);

// Common second-word domain qualifiers that help disambiguate common first words (e.g., Shriram, Oswal, Sagar, Krishna, Anjali).
const COMMON_FIRST_WORDS = new Set([
  'shriram', 'shri', 'sri', 'oswal', 'sagar', 'krishna', 'anjali', 'bharat', 'national', 'indian',
  'royal', 'modern', 'premier', 'prime', 'united', 'universal', 'global', 'metro', 'apex', 'apar',
  'neptune', 'maharaja', 'alps', 'star', 'sun', 'sunrise', 'green', 'blue', 'gold', 'silver',
]);

let inflightScan = null;

function decodeXmlEntities(raw) {
  return String(raw || '')
    .replace(/&#(\d+);/g, (_, n) => {
      const code = Number(n);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function normalizeMatchText(raw) {
  return String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function compactMatchText(raw) {
  return normalizeMatchText(raw).replace(/\s+/g, '');
}

/**
 * Derive match patterns for an IPO name so fuzzy YouTube titles (e.g. "Anjali lab tech",
 * "Krishna Build Space", "Shriram Food") match accurately without false positives.
 */
export function buildIpoMatchSpec(ipo) {
  const rawName = String(ipo?.name || '').trim();
  const norm = normalizeMatchText(rawName);
  const words = norm.split(' ').filter(Boolean);
  const nonGeneric = words.filter((w) => !GENERIC_CORP_TOKENS.has(w) && w.length >= 2);
  const coreWords = [];
  for (const w of words) {
    if (w === 'ltd' || w === 'limited' || w === 'pvt' || w === 'private' || w === 'india') break;
    coreWords.push(w);
  }
  const primaryPhrase = (coreWords.length >= 2 ? coreWords.slice(0, 2) : (nonGeneric.length ? nonGeneric.slice(0, 2) : words.slice(0, 2))).join(' ');
  const compactPrimary = compactMatchText(primaryPhrase);
  const firstDistinct = nonGeneric[0] || words[0] || '';
  const allowSingleWord = Boolean(
    firstDistinct
    && firstDistinct.length >= 6
    && !COMMON_FIRST_WORDS.has(firstDistinct)
    && (nonGeneric.length === 1 || coreWords.length === 1)
  );
  return {
    ipoId: String(ipo?.id || ''),
    name: rawName,
    normName: norm,
    primaryPhrase,
    compactPrimary,
    firstDistinct,
    nonGeneric,
    allowSingleWord,
  };
}

function segmentMatchesIpo(segmentRaw, spec) {
  const segNorm = normalizeMatchText(segmentRaw);
  const segCompact = segNorm.replace(/\s+/g, '');
  if (!segNorm || !spec.primaryPhrase) return false;

  // 1. Exact phrase or spaceless match (handles "Krishna Build Space" vs "Krishna Buildspace", "Anjali Lab Tech" vs "Anjali Labtech")
  if (spec.compactPrimary.length >= 6 && segCompact.includes(spec.compactPrimary)) return true;

  // 2. All core non-generic tokens present as word-prefix matches (handles "Shriram Food" vs "Shriram Food Industry", "Sagar Defence" vs "Sagar Defence Engineering")
  if (spec.nonGeneric.length >= 2) {
    const firstTwo = spec.nonGeneric.slice(0, 2);
    const segWords = segNorm.split(' ');
    const bothPresent = firstTwo.every((tok) =>
      segWords.some((sw) => sw === tok || (tok.length >= 5 && sw.startsWith(tok.slice(0, 5))))
    );
    if (bothPresent) return true;
  }

  // 3. Distinctive single brand word when unambiguous (e.g. "Transline", "Supreet", "Conceptia", "Utazzo", "Carlsberg")
  if (spec.allowSingleWord) {
    const segWords = segNorm.split(' ');
    if (segWords.includes(spec.firstDistinct)) return true;
  }

  return false;
}

/**
 * Determine which IPOs a Vibhor Varshney YouTube title is actually analyzing.
 * Crucially ignores trailing SEO pipe segments (e.g. "| Transline Technologies | Upcoming IPO GMP")
 * unless the video is explicitly an IPO comparison ("A vs B vs C").
 */
export function matchVideosToIpos(videos, ipos) {
  const safeVideos = Array.isArray(videos) ? videos : [];
  const inIpos = (Array.isArray(ipos) ? ipos : []).filter((i) => i && i.id && (i.market || 'IN') === 'IN');
  const specs = inIpos.map(buildIpoMatchSpec);
  const matches = [];

  for (const v of safeVideos) {
    const videoId = String(v?.videoId || '').trim();
    const title = String(v?.title || '').trim();
    if (!VALID_VIDEO_ID_RE.test(videoId) || !title) continue;

    const segments = title.split('|').map((s) => s.trim()).filter(Boolean);
    const seg0 = segments[0] || title;
    const isComparison = /\bcomparison\b|\bvs\.?\b/i.test(title);
    const isListingStrategy = /listing\s*day|listing\s*strategy/i.test(seg0);
    const videoType = isComparison ? 'comparison' : (isListingStrategy ? 'listing_strategy' : 'review');

    // Only search the true subject segment(s), never trailing SEO cross-tags
    let targetSegments;
    if (isComparison) {
      const vsSegs = segments.filter((s) => /\bvs\.?\b/i.test(s));
      targetSegments = vsSegs.length ? [seg0, ...vsSegs] : [seg0, segments[1] || ''];
    } else {
      targetSegments = [seg0];
    }
    const targetText = targetSegments.filter(Boolean).join(' | ');

    for (let i = 0; i < specs.length; i += 1) {
      if (segmentMatchesIpo(targetText, specs[i])) {
        matches.push({
          ipo: inIpos[i],
          video: {
            videoId,
            title,
            publishedAt: v.publishedAt || null,
            url: `https://www.youtube.com/watch?v=${videoId}`,
            videoType,
          },
        });
      }
    }
  }
  return matches;
}

export function parseYoutubeRssXml(xml) {
  const entries = [];
  const seen = new Set();
  for (const m of String(xml || '').matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const block = m[1];
    const videoId = ((block.match(/<yt:videoId>([A-Za-z0-9_-]{11})<\/yt:videoId>/) || [])[1] || '').trim();
    if (!VALID_VIDEO_ID_RE.test(videoId) || seen.has(videoId)) continue;
    seen.add(videoId);
    const title = decodeXmlEntities((block.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '').trim();
    const publishedAt = ((block.match(/<published>([^<]+)<\/published>/) || [])[1] || '').trim() || null;
    entries.push({
      videoId,
      title,
      publishedAt,
      url: `https://www.youtube.com/watch?v=${videoId}`,
    });
  }
  return entries;
}

export async function fetchChannelVideos({ maxVideos = 25 } = {}) {
  const videos = [];
  const seen = new Set();

  // 1. Official YouTube RSS feed (includes exact ISO publishedAt timestamps)
  try {
    const res = await fetchWithTimeout(RSS_FEED_URL, {
      method: 'GET',
      headers: { 'User-Agent': 'MeridianPortfolioWorkbench/1.0', Accept: 'application/atom+xml, application/xml, text/xml' },
      redirect: 'error',
    }, 12_000);
    if (res.ok) {
      const xml = await res.text();
      for (const v of parseYoutubeRssXml(xml)) {
        if (!seen.has(v.videoId)) {
          seen.add(v.videoId);
          videos.push(v);
        }
      }
    }
  } catch (err) {
    console.error('[ipo-video-scan:rss]', err?.message || err);
  }

  // 2. Fallback / supplement via YouTube uploads playlist if RSS returned fewer than 15 videos
  if (videos.length < 15) {
    try {
      const br = await fetchWithTimeout(INNERTUBE_BROWSE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': ANDROID_UA },
        body: JSON.stringify({
          context: { client: { clientName: 'ANDROID', clientVersion: '20.10.38', hl: 'en', gl: 'IN' } },
          browseId: UPLOADS_PLAYLIST_ID,
        }),
        redirect: 'error',
      }, 12_000);
      if (br.ok) {
        const bj = await br.json();
        const walk = (o) => {
          if (!o || typeof o !== 'object' || videos.length >= maxVideos) return;
          if (o.playlistVideoRenderer) {
            const p = o.playlistVideoRenderer;
            const vid = String(p.videoId || '').trim();
            if (VALID_VIDEO_ID_RE.test(vid) && !seen.has(vid)) {
              seen.add(vid);
              const title = (p.title?.runs || []).map((r) => r.text || '').join('') || p.title?.simpleText || '';
              videos.push({
                videoId: vid,
                title: title.trim(),
                publishedAt: null,
                url: `https://www.youtube.com/watch?v=${vid}`,
              });
            }
          }
          if (Array.isArray(o)) o.forEach(walk);
          else Object.values(o).forEach(walk);
        };
        walk(bj);
      }
    } catch (err) {
      console.error('[ipo-video-scan:browse]', err?.message || err);
    }
  }

  return videos.slice(0, maxVideos);
}

export async function fetchYoutubeVideoTranscript(videoId) {
  if (!VALID_VIDEO_ID_RE.test(String(videoId || ''))) {
    return { ok: false, error: 'Invalid YouTube video ID' };
  }
  const pr = await fetchWithTimeout(INNERTUBE_PLAYER_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': ANDROID_UA },
    body: JSON.stringify({
      context: { client: { clientName: 'ANDROID', clientVersion: '20.10.38', hl: 'en', gl: 'IN' } },
      videoId,
    }),
    redirect: 'error',
  }, 15_000);
  if (!pr.ok) return { ok: false, error: `YouTube player HTTP ${pr.status}` };
  const pj = await pr.json();
  const vd = pj?.videoDetails || {};
  const tracks = pj?.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];

  let transcript = '';
  let captionLang = '';
  if (tracks.length) {
    const tr = tracks.find((t) => t.languageCode === 'en') || tracks.find((t) => t.languageCode === 'hi') || tracks[0];
    captionLang = tr.languageCode || '';
    try {
      const capUrl = new URL(tr.baseUrl);
      if (capUrl.protocol === 'https:' && (capUrl.hostname === 'www.youtube.com' || capUrl.hostname === 'youtube.com')) {
        const cr = await fetchWithTimeout(capUrl.toString(), {
          method: 'GET',
          headers: { 'User-Agent': ANDROID_UA },
          redirect: 'error',
        }, 12_000);
        if (cr.ok) {
          const xml = await cr.text();
          transcript = [...xml.matchAll(/<p [^>]*>([\s\S]*?)<\/p>/g)]
            .map((m) => decodeXmlEntities(m[1].replace(/<[^>]+>/g, '')))
            .join(' ')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 28_000);
        }
      }
    } catch {}
  }

  return {
    ok: true,
    videoId,
    title: String(vd.title || '').trim(),
    author: String(vd.author || IPO_VIDEO_CHANNEL_NAME).trim(),
    channelId: String(vd.channelId || IPO_VIDEO_CHANNEL_ID).trim(),
    durationSec: Math.max(0, Math.floor(Number(vd.lengthSeconds) || 0)),
    description: String(vd.shortDescription || '').slice(0, 6000),
    captionLang,
    transcript,
  };
}

/**
 * Build an immediate deterministic transcript summary for brand-new videos while
 * deep LLM refinement runs (or when running headless without Antigravity bridge).
 */
export function buildBaselineVideoAnalysis(video, ipo, transcriptData) {
  const desc = String(transcriptData?.description || '');
  const tr = String(transcriptData?.transcript || '');
  const combined = `${desc}\n${tr}`;
  const isListing = video.videoType === 'listing_strategy';

  // Extract verdict cues from Hindi/English closing verdict portion (last ~35% of transcript)
  const tail = tr.slice(Math.floor(tr.length * 0.6));
  let verdictCode = 'NEUTRAL';
  let verdictLabel = isListing ? 'Listing Day Strategy Available' : 'Video Review Detected (Pending Deep AI Summary)';
  if (!isListing) {
    const avoidCue = /(?:पर्सनली\s+(?:मैं\s+)?(?:तो\s+)?अप्लाई\s+नहीं|नहीं\s+करने\s+वाला|अवॉइड|thumbs\s*down|avoid\s+this\s+ipo)/i.test(tail);
    const waitCue = /(?:थर्ड\s+डे|लास्ट\s+डे|day\s*3|last\s+day|क्यूआईबी\s+को\s+देखकर)/i.test(tail);
    const applyLtCue = /(?:लॉन्ग\s+टर्म[\s\S]{0,40}अप्लाई\s+किया\s+जा\s+सकता|long\s+term[\s\S]{0,30}apply)/i.test(tail);
    const applyGainCue = /(?:लिस्टिंग\s+गेन[\s\S]{0,40}(?:देकर\s+जाएगा|बनेगा|30|40|20|15))/i.test(tail);
    if (avoidCue && !applyLtCue) {
      verdictCode = 'AVOID';
      verdictLabel = 'Avoid (Auto-Transcript Preview)';
    } else if (applyLtCue && applyGainCue) {
      verdictCode = 'APPLY_BOTH';
      verdictLabel = 'Apply · Listing & Long Term (Auto-Transcript)';
    } else if (applyLtCue) {
      verdictCode = 'APPLY_LONG_TERM';
      verdictLabel = 'Apply · Long Term (Auto-Transcript)';
    } else if (waitCue) {
      verdictCode = 'WAIT_DAY3';
      verdictLabel = 'Wait for Day 3 QIB (Auto-Transcript)';
    }
  }

  // Extract indicative listing gain % if mentioned in tail
  const gainM = tail.match(/(\d{1,2})\s*(?:से|to|-|–)\s*(\d{1,2})\s*%\s*(?:के\s*आसपास\s*)?(?:लिस्टिंग\s*गेन|listing\s*gain)/i);
  const expectedListingGain = gainM ? `${gainM[1]}–${gainM[2]}%` : null;

  // Extract GMP mention from description if stated explicitly
  const gmpM = desc.match(/GMP\s*(?:was|is|at|:)?\s*(?:approximately|approx\.?|around)?\s*(₹\s*\d[\d,.]*)/i);
  const gmpMentioned = gmpM ? gmpM[1].replace(/\s+/g, '') : null;

  // Pull first informative non-promo English paragraph from YouTube description as clean preview summary
  const cleanParagraphs = desc
    .split(/\n{2,}/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter((p) => p.length >= 60 && !/^(?:open ac|follow|disclaimer|http|#|👍|🔔|💬|📌|🎯)/i.test(p) && !/telegram|whatsapp|investmentz|indmoney|cosmofeed/i.test(p));
  const summary = (cleanParagraphs[0] || `Vibhor Varshney published "${video.title}" covering ${ipo.name}. Watch the video or refresh deep analysis for full breakdown.`).slice(0, 600);

  return {
    ipoId: ipo.id,
    videoId: video.videoId,
    channelId: IPO_VIDEO_CHANNEL_ID,
    channelHandle: IPO_VIDEO_CHANNEL_HANDLE,
    channelName: IPO_VIDEO_CHANNEL_NAME,
    videoTitle: transcriptData?.title || video.title,
    videoType: video.videoType,
    publishedAt: video.publishedAt || null,
    durationSec: transcriptData?.durationSec || 0,
    verdictCode,
    verdictLabel,
    expectedListingGain,
    expectedSubscription: null,
    gmpMentioned,
    summary,
    listingStrategy: isListing ? 'Listing day hold/sell strategy video detected — open video or run deep AI analysis for exact allotment/swing rules.' : null,
    keyPositives: combined.includes('100% fresh') || /फ्रेश\s+इशू/i.test(tr) ? ['Fresh issue proceeds highlighted in video review.'] : [],
    keyRisks: /100%\s*(?:OFS|Offer for Sale)/i.test(combined) ? ['100% Offer for Sale (OFS) flagged in video review.'] : [],
    analysisSource: 'auto_transcript',
    analyzedAt: new Date().toISOString(),
  };
}

function buildDeepAnalysisPrompt(pendingPayloads, inputTmpPath, outputTmpPath, todayIso) {
  const listLines = pendingPayloads.map(
    (p, i) => `${i + 1}. IPO: "${p.ipoName}" (ipoId="${p.ipoId}", status=${p.ipoStatus}) <- Video "${p.videoTitle}" (videoId="${p.videoId}", type=${p.videoType}, published=${p.publishedAt || 'unknown'})`
  );
  return [
    `Deeply analyze newly discovered Vibhor Varshney (@VibhorVarshney) YouTube IPO videos for Meridian Portfolio Workbench (${todayIso}).`,
    '',
    'Videos matched against active listed India IPOs:',
    ...listLines,
    '',
    `1. Read the pre-fetched video descriptions and full Hindi/English transcripts saved in "${inputTmpPath}".`,
    '2. For EACH (ipoId, videoId) pair, read the full transcript carefully (including any corrections or Day-3 caveats) and produce an accurate English structured analysis:',
    '   - verdictCode: one of "APPLY_BOTH" | "APPLY_LONG_TERM" | "APPLY_LISTING" | "WAIT_DAY3" | "NEUTRAL" | "AVOID"',
    '   - verdictLabel: concise label (e.g., "Apply (Long Term) · 5–10% Est. Listing Gain", "Wait for Day 3 QIB · Avoid Long Term", "Avoid")',
    '   - expectedListingGain: e.g. "5–10%" or null',
    '   - expectedSubscription: e.g. "20–30x" or null',
    '   - gmpMentioned: exact GMP if stated in video, else null',
    '   - summary: crisp 3–5 sentence synthesis of business, financials, valuation, and Vibhor Varshney’s exact rationale',
    '   - listingStrategy: detailed Allotted / Not-Allotted strategy if the video covers listing-day action, else null',
    '   - keyPositives: array of 2–4 concise strengths cited in the video',
    '   - keyRisks: array of 2–4 concise red flags / risks cited in the video',
    '   - analysisSource: "llm_transcript"',
    `3. Write JSON { "items": [{ "ipoId", "videoId", "videoTitle", "videoType", "publishedAt", "durationSec", "verdictCode", "verdictLabel", "expectedListingGain", "expectedSubscription", "gmpMentioned", "summary", "listingStrategy", "keyPositives", "keyRisks", "analysisSource": "llm_transcript" }] } to "${outputTmpPath}" (already created mode 0600).`,
    `4. Persist into SQLite and unconditionally delete both temp files by running: python3 "${ROOT}/save_ipo_video_analysis.py" --file "${outputTmpPath}"; rm -f "${inputTmpPath}" "${outputTmpPath}"`,
    '',
    UNTRUSTED_DATA_GUARD,
  ].join('\n');
}

export function getIpoVideoScanStatus() {
  const meta = store.getIpoVideoScanMeta();
  return {
    ...meta,
    running: Boolean(inflightScan),
    schedule: {
      hhmm: DAILY_IPO_VIDEO_SCAN_HHMM,
      tz: 'IST',
      channelUrl: IPO_VIDEO_CHANNEL_URL,
      channelName: IPO_VIDEO_CHANNEL_NAME,
      channelHandle: IPO_VIDEO_CHANNEL_HANDLE,
    },
  };
}

export async function scanIpoVideos({
  triggerSource = 'manual',
  force = false,
  dispatchDeepAnalysis = true,
} = {}) {
  if (inflightScan) {
    return {
      ok: true,
      alreadyRunning: true,
      status: getIpoVideoScanStatus(),
    };
  }

  const work = (async () => {
    const today = store.getIstDay();
    const isScheduled = String(triggerSource).startsWith('scheduled');
    try {
      const videos = await fetchChannelVideos({ maxVideos: 25 });
      const iposResp = store.getIpos();
      const inIpos = (iposResp.items || []).filter((i) => i.market === 'IN');
      const matched = matchVideosToIpos(videos, inIpos);

      const existingRows = store.listIpoVideoAnalyses();
      const existingByPair = new Map(existingRows.map((r) => [`${r.ipoId}|${r.videoId}`, r]));

      const baselineEntries = [];
      const pendingDeep = [];
      const matchedIpoIds = new Set();

      for (const m of matched) {
        matchedIpoIds.add(m.ipo.id);
        const key = `${m.ipo.id}|${m.video.videoId}`;
        const prev = existingByPair.get(key);
        const needsFetch = !prev || (force && prev.analysisSource !== 'llm_transcript');
        if (!needsFetch) continue;

        const trData = await fetchYoutubeVideoTranscript(m.video.videoId).catch((e) => ({ ok: false, error: e?.message || 'fetch failed' }));
        const baseline = buildBaselineVideoAnalysis(m.video, m.ipo, trData?.ok ? trData : null);
        baselineEntries.push(baseline);
        if (trData?.ok && (trData.transcript || trData.description)) {
          pendingDeep.push({
            ipoId: m.ipo.id,
            ipoName: m.ipo.name,
            ipoStatus: m.ipo.status,
            videoId: m.video.videoId,
            videoTitle: trData.title || m.video.title,
            videoType: m.video.videoType,
            publishedAt: m.video.publishedAt,
            durationSec: trData.durationSec || 0,
            description: trData.description,
            captionLang: trData.captionLang,
            transcript: trData.transcript,
          });
        }
      }

      if (baselineEntries.length) {
        store.upsertIpoVideoAnalyses(baselineEntries, { overwriteLlm: false });
      }

      // Also track all IPOs that already have saved analyses (even if video aged off 15-item RSS feed)
      const allNow = store.listIpoVideoAnalyses();
      const analyzedIpoSet = new Set(allNow.map((a) => a.ipoId));
      const activeInIpos = inIpos.filter((i) => i.status === 'open' || i.status === 'upcoming' || i.status === 'closed' || i.status === 'listed');
      const unmatchedIndiaIpos = activeInIpos.filter((i) => !analyzedIpoSet.has(i.id)).map((i) => i.name);

      let deepAnalysisTriggered = false;
      let deepConversationId = null;
      if (dispatchDeepAnalysis && pendingDeep.length > 0) {
        let inTmp = null;
        let outTmp = null;
        try {
          inTmp = makeTempJsonPath('meridian-ipo-vid-in');
          outTmp = makeTempJsonPath('meridian-ipo-vid-out');
          fs.writeFileSync(inTmp, JSON.stringify({ scannedAt: new Date().toISOString(), items: pendingDeep }, null, 2), { mode: 0o600 });
          const prompt = buildDeepAnalysisPrompt(pendingDeep, inTmp, outTmp, today);
          const conv = await createAntigravityConversation({
            title: `Meridian IPO Video Analysis (${today})`,
            tags: ['meridian', 'ipos', 'youtube'],
            prompt,
          });
          if (conv?.ok) {
            deepAnalysisTriggered = true;
            deepConversationId = conv.conversationId || null;
          } else {
            unlinkTempFiles(inTmp, outTmp);
          }
        } catch (err) {
          unlinkTempFiles(inTmp, outTmp);
          console.error('[ipo-video-scan:deep]', err?.message || err);
        }
      }

      const totalMatchedIpos = activeInIpos.filter((i) => analyzedIpoSet.has(i.id)).length;
      const totalMatchedVideos = allNow.filter((a) => activeInIpos.some((i) => i.id === a.ipoId)).length;

      const meta = store.saveIpoVideoScanMeta({
        lastScanAt: new Date().toISOString(),
        ...(isScheduled ? { lastScheduledDay: today } : {}),
        triggerSource,
        ok: true,
        videosChecked: videos.length,
        matchedIpos: totalMatchedIpos,
        matchedVideos: totalMatchedVideos,
        newVideosFound: baselineEntries.length,
        deepAnalysisTriggered,
        unmatchedIndiaIpos,
        error: null,
      });

      return {
        ok: true,
        videosChecked: videos.length,
        matchedIpos: totalMatchedIpos,
        matchedVideos: totalMatchedVideos,
        newVideosFound: baselineEntries.length,
        deepAnalysisTriggered,
        conversationId: deepConversationId,
        unmatchedIndiaIpos,
        status: { ...meta, running: false },
      };
    } catch (err) {
      const msg = err?.message || 'IPO video scan failed';
      store.saveIpoVideoScanMeta({
        lastScanAt: new Date().toISOString(),
        triggerSource,
        ok: false,
        error: msg,
      });
      return { ok: false, error: msg, status: getIpoVideoScanStatus() };
    }
  })();

  inflightScan = work;
  try {
    return await work;
  } finally {
    if (inflightScan === work) inflightScan = null;
  }
}
