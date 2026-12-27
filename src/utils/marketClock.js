// NSE / BSE Equity segment trading holidays (weekday closures, IST).
// 2026: Official NSE circular. 2027: Provisional until NSE circular is published.
export const NSE_HOLIDAYS = [
  // 2026 (Official)
  { date: '2026-01-26', name: 'Republic Day', official: true },
  { date: '2026-03-03', name: 'Holi', official: true },
  { date: '2026-03-26', name: 'Shri Ram Navami', official: true },
  { date: '2026-03-31', name: 'Shri Mahavir Jayanti', official: true },
  { date: '2026-04-03', name: 'Good Friday', official: true },
  { date: '2026-04-14', name: 'Dr. Baba Saheb Ambedkar Jayanti', official: true },
  { date: '2026-05-01', name: 'Maharashtra Day', official: true },
  { date: '2026-05-28', name: 'Bakri Id', official: true },
  { date: '2026-06-26', name: 'Muharram', official: true },
  { date: '2026-09-14', name: 'Ganesh Chaturthi', official: true },
  { date: '2026-10-02', name: 'Mahatma Gandhi Jayanti', official: true },
  { date: '2026-10-20', name: 'Dussehra', official: true },
  { date: '2026-11-10', name: 'Diwali-Balipratipada', official: true },
  { date: '2026-11-24', name: 'Prakash Gurpurb Sri Guru Nanak Dev', official: true },
  { date: '2026-12-25', name: 'Christmas', official: true },
  // 2027 (Provisional)
  { date: '2027-01-26', name: 'Republic Day', official: false },
  { date: '2027-03-10', name: 'Id-ul-Fitr (Ramzan Eid)', official: false },
  { date: '2027-03-22', name: 'Holi', official: false },
  { date: '2027-03-26', name: 'Good Friday', official: false },
  { date: '2027-04-14', name: 'Dr. Baba Saheb Ambedkar Jayanti', official: false },
  { date: '2027-04-15', name: 'Shri Ram Navami', official: false },
  { date: '2027-04-19', name: 'Shri Mahavir Jayanti', official: false },
  { date: '2027-05-17', name: 'Bakri Id (tentative)', official: false },
  { date: '2027-06-15', name: 'Muharram (tentative)', official: false },
  { date: '2027-10-29', name: 'Diwali Laxmi Pujan (Muhurat Trading evening)', official: false },
];

export const WEEKEND_HOLIDAYS_2027 = [
  { date: '2027-03-06', name: 'Maha Shivaratri', day: 'Saturday' },
  { date: '2027-05-01', name: 'Maharashtra Day', day: 'Saturday' },
  { date: '2027-08-15', name: 'Independence Day', day: 'Sunday' },
  { date: '2027-10-02', name: 'Mahatma Gandhi Jayanti', day: 'Saturday' },
  { date: '2027-10-09', name: 'Dussehra', day: 'Saturday' },
  { date: '2027-11-14', name: 'Guru Nanak Jayanti', day: 'Sunday' },
  { date: '2027-12-25', name: 'Christmas', day: 'Saturday' },
];

export const HOLIDAY_MAP = Object.fromEntries(NSE_HOLIDAYS.map((h) => [h.date, h]));

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const PREOPEN_MIN = 9 * 60;      // 09:00 IST
const OPEN_MIN = 9 * 60 + 15;    // 09:15 IST
const CLOSE_MIN = 15 * 60 + 30;  // 15:30 IST
const WS_CLOSE_BUFFER_MIN = 15 * 60 + 35; // 15:35 IST (5m post-close buffer for closing-bell ticks & final 5m bar flush)

export const NSE_PREOPEN_HHMM = '09:00';
export const NSE_WS_END_HHMM = '15:35';

const DAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function getIstParts(now = new Date()) {
  const safeNow = now instanceof Date && Number.isFinite(now.getTime()) ? now : new Date();
  const ist = new Date(safeNow.getTime() + IST_OFFSET_MS);
  const year = ist.getUTCFullYear();
  const month = ist.getUTCMonth();
  const day = ist.getUTCDate();
  const weekday = ist.getUTCDay();
  const hour = ist.getUTCHours();
  const minute = ist.getUTCMinutes();
  const isoDate = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const mins = hour * 60 + minute;
  const h12 = hour % 12 || 12;
  const ampm = hour >= 12 ? 'PM' : 'AM';
  const timeStr = `${h12}:${String(minute).padStart(2, '0')} ${ampm} IST`;
  return { ist, year, month, day, weekday, hour, minute, isoDate, mins, timeStr };
}

export function isTradingDayIso(isoDate, weekday) {
  if (weekday === 0 || weekday === 6) return { ok: false, reason: 'Weekend' };
  const h = Object.hasOwn(HOLIDAY_MAP, isoDate) ? HOLIDAY_MAP[isoDate] : null;
  if (h) return { ok: false, reason: h.name };
  return { ok: true, reason: '' };
}

/**
 * True when NSE pre-market or regular session is active for automatic live Kite WebSocket streaming:
 * 09:00 IST (pre-open call auction start) through 15:35 IST (5m closing-bell flush buffer) on NSE trading days.
 */
export function isNsePreMarketOrOpen(now = new Date()) {
  const p = getIstParts(now);
  if (!isTradingDayIso(p.isoDate, p.weekday).ok) return false;
  return p.mins >= PREOPEN_MIN && p.mins <= WS_CLOSE_BUFFER_MIN;
}

export function fmtCountdown(totalMins) {
  if (!Number.isFinite(totalMins)) return '1m';
  const m = Math.max(1, Math.round(totalMins));
  const days = Math.floor(m / 1440);
  const hrs = Math.floor((m % 1440) / 60);
  const rem = m % 60;
  if (days > 0) return hrs > 0 ? `${days}d ${hrs}h` : `${days}d`;
  if (hrs > 0) return rem > 0 ? `${hrs}h ${rem}m` : `${hrs}h`;
  return `${rem}m`;
}

export function formatIsoDate(iso) {
  if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    const clean = typeof iso === 'string' ? iso.trim() : '';
    const safe = clean && !/^(?:[+-]?(?:nan|infinity)|null|undefined)$/i.test(clean) ? clean : '-';
    return { short: safe, dayShort: '-', dayLong: '-' };
  }
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (Number.isNaN(dt.getTime()) || dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    return { short: iso, dayShort: '-', dayLong: '-' };
  }
  return {
    short: `${String(d).padStart(2, '0')} ${MONTHS_SHORT[m - 1]} ${y}`,
    dayShort: DAYS_SHORT[dt.getUTCDay()],
    dayLong: DAYS_LONG[dt.getUTCDay()],
  };
}

function parseStrictUtcIso(iso) {
  if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return NaN;
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (Number.isNaN(dt.getTime()) || dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    return NaN;
  }
  return dt.getTime();
}

export function daysBetweenIso(fromIso, toIso) {
  const t1 = parseStrictUtcIso(fromIso);
  const t2 = parseStrictUtcIso(toIso);
  if (!Number.isFinite(t1) || !Number.isFinite(t2)) return NaN;
  return Math.round((t2 - t1) / 86400000);
}

export function getMarketStatus(now = new Date()) {
  const p = getIstParts(now);
  const todayCheck = isTradingDayIso(p.isoDate, p.weekday);
  const wsAutoWindow = Boolean(todayCheck.ok && p.mins >= PREOPEN_MIN && p.mins <= WS_CLOSE_BUFFER_MIN);

  if (todayCheck.ok && p.mins >= OPEN_MIN && p.mins < CLOSE_MIN) {
    const minsLeft = CLOSE_MIN - p.mins;
    return {
      state: 'open',
      wsAutoWindow,
      label: 'Market open',
      shortLabel: 'IN open',
      shortDetail: `Closes 3:30 PM (${fmtCountdown(minsLeft)})`,
      hoursText: '09:15 AM – 03:30 PM IST',
      reason: 'Regular equity session',
      istTime: p.timeStr,
      istDate: p.isoDate,
      nextOpenText: 'Open now until 03:30 PM IST',
    };
  }

  if (todayCheck.ok && p.mins >= PREOPEN_MIN && p.mins < OPEN_MIN) {
    const minsLeft = OPEN_MIN - p.mins;
    return {
      state: 'preopen',
      wsAutoWindow,
      label: 'Pre-open',
      shortLabel: 'IN pre-open',
      shortDetail: `Opens 9:15 AM (${fmtCountdown(minsLeft)})`,
      hoursText: '09:15 AM – 03:30 PM IST',
      reason: 'Pre-open order matching (09:00–09:15 IST)',
      istTime: p.timeStr,
      istDate: p.isoDate,
      nextOpenText: `Today, 09:15 AM – 03:30 PM IST (in ${fmtCountdown(minsLeft)})`,
    };
  }

  // Closed — find next trading day open
  let addDays = 0;
  if (todayCheck.ok && p.mins < PREOPEN_MIN) {
    addDays = 0;
  } else {
    addDays = 1;
  }
  let targetIso = p.isoDate;
  let targetDayShort = DAYS_SHORT[p.weekday];
  let targetDateLabel = 'Today';
  for (let i = 0; i < 15; i += 1) {
    const candidate = new Date(Date.UTC(p.year, p.month, p.day + addDays + i));
    const cy = candidate.getUTCFullYear();
    const cm = candidate.getUTCMonth();
    const cd = candidate.getUTCDate();
    const cw = candidate.getUTCDay();
    const cIso = `${cy}-${String(cm + 1).padStart(2, '0')}-${String(cd).padStart(2, '0')}`;
    if (isTradingDayIso(cIso, cw).ok) {
      const offset = addDays + i;
      targetIso = cIso;
      targetDayShort = DAYS_SHORT[cw];
      if (offset === 0) targetDateLabel = 'Today';
      else if (offset === 1) targetDateLabel = 'Tomorrow';
      else targetDateLabel = `${targetDayShort}, ${cd} ${MONTHS_SHORT[cm]}`;
      const minsUntil = offset * 1440 + OPEN_MIN - p.mins;
      const reason = !todayCheck.ok
        ? `Closed (${todayCheck.reason})`
        : p.mins < PREOPEN_MIN
        ? 'Before market open'
        : 'After market close';
      return {
        state: 'closed',
        wsAutoWindow,
        label: 'Market closed',
        shortLabel: 'IN closed',
        shortDetail: `Opens ${targetDateLabel} 9:15 AM (${fmtCountdown(minsUntil)})`,
        hoursText: '09:15 AM – 03:30 PM IST',
        reason,
        istTime: p.timeStr,
        istDate: p.isoDate,
        nextOpenIso: targetIso,
        nextOpenText: `${targetDateLabel}, 09:15 AM – 03:30 PM IST (in ${fmtCountdown(minsUntil)})`,
      };
    }
  }

  return {
    state: 'closed',
    wsAutoWindow,
    label: 'Market closed',
    shortLabel: 'IN closed',
    shortDetail: '09:15 AM – 03:30 PM IST',
    hoursText: '09:15 AM – 03:30 PM IST',
    reason: 'Closed',
    istTime: p.timeStr,
    istDate: p.isoDate,
    nextOpenText: 'Next trading day 09:15 AM IST',
  };
}

// NYSE / NASDAQ Equity trading holidays (2026-2027).
export const US_HOLIDAYS = [
  // 2026
  { date: '2026-01-01', name: "New Year's Day", official: true },
  { date: '2026-01-19', name: 'Martin Luther King, Jr. Day', official: true },
  { date: '2026-02-16', name: "Washington's Birthday (Presidents' Day)", official: true },
  { date: '2026-04-03', name: 'Good Friday', official: true },
  { date: '2026-05-25', name: 'Memorial Day', official: true },
  { date: '2026-06-19', name: 'Juneteenth National Independence Day', official: true },
  { date: '2026-07-03', name: 'Independence Day (Observed)', official: true },
  { date: '2026-09-07', name: 'Labor Day', official: true },
  { date: '2026-11-26', name: 'Thanksgiving Day', official: true },
  { date: '2026-12-25', name: 'Christmas Day', official: true },
  // 2027
  { date: '2027-01-01', name: "New Year's Day", official: true },
  { date: '2027-01-18', name: 'Martin Luther King, Jr. Day', official: true },
  { date: '2027-02-15', name: "Washington's Birthday (Presidents' Day)", official: true },
  { date: '2027-03-26', name: 'Good Friday', official: true },
  { date: '2027-05-31', name: 'Memorial Day', official: true },
  { date: '2027-06-18', name: 'Juneteenth (Observed)', official: true },
  { date: '2027-07-05', name: 'Independence Day (Observed)', official: true },
  { date: '2027-09-06', name: 'Labor Day', official: true },
  { date: '2027-11-25', name: 'Thanksgiving Day', official: true },
  { date: '2027-12-24', name: 'Christmas Day (Observed)', official: true },
];

export const US_HOLIDAY_MAP = Object.fromEntries(US_HOLIDAYS.map((h) => [h.date, h]));

const US_PRE_MIN = 4 * 60;       // 04:00 ET
const US_OPEN_MIN = 9 * 60 + 30; // 09:30 ET
const US_CLOSE_MIN = 16 * 60;    // 16:00 ET
const US_AH_MIN = 20 * 60;       // 20:00 ET

export function getEtParts(now = new Date()) {
  const safeNow = now instanceof Date && Number.isFinite(now.getTime()) ? now : new Date();
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZoneName: 'short',
  }).formatToParts(safeNow);
  const m = {};
  for (const p of parts) m[p.type] = p.value;
  const year = Number(m.year);
  const month = Number(m.month) - 1;
  const day = Number(m.day);
  const weekday = DAYS_SHORT.indexOf(m.weekday);
  const hour = Number(m.hour) % 24;
  const minute = Number(m.minute);
  const tzAbbr = m.timeZoneName || 'ET';
  const isoDate = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const mins = hour * 60 + minute;
  const h12 = hour % 12 || 12;
  const ampm = hour >= 12 ? 'PM' : 'AM';
  const timeStr = `${h12}:${String(minute).padStart(2, '0')} ${ampm} ${tzAbbr}`;
  return { year, month, day, weekday, hour, minute, isoDate, mins, tzAbbr, timeStr };
}

export function isUsTradingDayIso(isoDate, weekday) {
  if (weekday === 0 || weekday === 6) return { ok: false, reason: 'Weekend' };
  const h = Object.hasOwn(US_HOLIDAY_MAP, isoDate) ? US_HOLIDAY_MAP[isoDate] : null;
  if (h) return { ok: false, reason: h.name };
  return { ok: true, reason: '' };
}

function fmtIstClockFromEt(isEdt, etHour, etMin) {
  // EDT (UTC-4) -> IST (UTC+5:30) = +9h30m; EST (UTC-5) -> IST = +10h30m
  const delta = isEdt ? 9 * 60 + 30 : 10 * 60 + 30;
  const total = (etHour * 60 + etMin + delta) % 1440;
  const h = Math.floor(total / 60);
  const mm = total % 60;
  const h12 = h % 12 || 12;
  const ampm = h >= 12 ? 'PM' : 'AM';
  return `${h12}:${String(mm).padStart(2, '0')} ${ampm} IST`;
}

function nyWallClockToUtcMs(year, month, day, hour, minute) {
  let guess = Date.UTC(year, month, day, hour + 5, minute);
  for (let iter = 0; iter < 2; iter += 1) {
    const ep = getEtParts(new Date(guess));
    const targetUtcLike = Date.UTC(year, month, day, hour, minute);
    const actualUtcLike = Date.UTC(ep.year, ep.month, ep.day, ep.hour, ep.minute);
    const diff = targetUtcLike - actualUtcLike;
    if (diff === 0) break;
    guess += diff;
  }
  return guess;
}

export function getUsMarketStatus(now = new Date()) {
  const safeNow = now instanceof Date && Number.isFinite(now.getTime()) ? now : new Date();
  const p = getEtParts(safeNow);
  const isEdt = p.tzAbbr === 'EDT' || p.tzAbbr === 'GMT-4';
  const openIst = fmtIstClockFromEt(isEdt, 9, 30);
  const closeIst = fmtIstClockFromEt(isEdt, 16, 0);
  const hoursText = `09:30 AM – 04:00 PM ${p.tzAbbr}`;
  const hoursIstText = `${openIst} – ${closeIst}`;
  const todayCheck = isUsTradingDayIso(p.isoDate, p.weekday);

  if (todayCheck.ok && p.mins >= US_OPEN_MIN && p.mins < US_CLOSE_MIN) {
    const minsLeft = US_CLOSE_MIN - p.mins;
    return {
      state: 'open',
      label: 'US open',
      shortDetail: `Closes ${closeIst} (${fmtCountdown(minsLeft)})`,
      hoursText,
      hoursIstText,
      reason: 'Regular equity session',
      etTime: p.timeStr,
      etDate: p.isoDate,
      tzAbbr: p.tzAbbr,
      nextOpenText: `Open now until ${closeIst} (4:00 PM ${p.tzAbbr})`,
    };
  }

  if (todayCheck.ok && p.mins >= US_PRE_MIN && p.mins < US_OPEN_MIN) {
    const minsLeft = US_OPEN_MIN - p.mins;
    return {
      state: 'preopen',
      label: 'US pre-mkt',
      shortDetail: `Opens ${openIst} (${fmtCountdown(minsLeft)})`,
      hoursText,
      hoursIstText,
      reason: `Pre-market session (04:00–09:30 AM ${p.tzAbbr})`,
      etTime: p.timeStr,
      etDate: p.isoDate,
      tzAbbr: p.tzAbbr,
      nextOpenText: `Today, ${openIst} (9:30 AM ${p.tzAbbr}, in ${fmtCountdown(minsLeft)})`,
    };
  }

  const addDays = todayCheck.ok && p.mins < US_PRE_MIN ? 0 : 1;
  for (let i = 0; i < 15; i += 1) {
    const candidate = new Date(Date.UTC(p.year, p.month, p.day + addDays + i));
    const cy = candidate.getUTCFullYear();
    const cm = candidate.getUTCMonth();
    const cd = candidate.getUTCDate();
    const cw = candidate.getUTCDay();
    const cIso = `${cy}-${String(cm + 1).padStart(2, '0')}-${String(cd).padStart(2, '0')}`;
    if (isUsTradingDayIso(cIso, cw).ok) {
      const offset = addDays + i;
      const dayShort = DAYS_SHORT[cw];
      const dateLabel = offset === 0 ? 'Today' : offset === 1 ? 'Tomorrow' : `${dayShort}, ${cd} ${MONTHS_SHORT[cm]}`;
      // Compute true UTC epoch of next NY 09:30 open so DST spring-forward/fall-back weekends
      // display the exact countdown, target tzAbbr (EST vs EDT), and target IST open clock.
      const nextOpenUtcMs = nyWallClockToUtcMs(cy, cm, cd, 9, 30);
      const minsUntil = Math.round((nextOpenUtcMs - safeNow.getTime()) / 60000);
      const nextOpenEt = getEtParts(new Date(nextOpenUtcMs));
      const nextOpenIst = getIstParts(new Date(nextOpenUtcMs)).timeStr;
      const nextTz = nextOpenEt.tzAbbr;
      const isAfterHours = todayCheck.ok && p.mins >= US_CLOSE_MIN && p.mins < US_AH_MIN;
      const reason = !todayCheck.ok
        ? `Closed (${todayCheck.reason})`
        : isAfterHours
        ? `After-hours trading (04:00–08:00 PM ${p.tzAbbr})`
        : p.mins < US_PRE_MIN
        ? 'Before pre-market'
        : 'After market close';
      return {
        state: 'closed',
        label: 'US closed',
        shortDetail: `Opens ${dateLabel} ${nextOpenIst} (${fmtCountdown(minsUntil)})`,
        hoursText,
        hoursIstText,
        reason,
        etTime: p.timeStr,
        etDate: p.isoDate,
        tzAbbr: p.tzAbbr,
        nextOpenIso: cIso,
        nextOpenText: `${dateLabel}, ${nextOpenIst} (9:30 AM ${nextTz}, in ${fmtCountdown(minsUntil)})`,
      };
    }
  }

  return {
    state: 'closed',
    label: 'US closed',
    shortDetail: hoursIstText,
    hoursText,
    hoursIstText,
    reason: 'Closed',
    etTime: p.timeStr,
    etDate: p.isoDate,
    tzAbbr: p.tzAbbr,
    nextOpenText: `Next trading day ${openIst}`,
  };
}
