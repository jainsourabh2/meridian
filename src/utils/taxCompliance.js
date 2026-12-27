// Barrel re-export preserving full backward compatibility for ITR 112A, US Schedule FA, and Dividend Calendar engines.

export { getFyBounds, computeSchedule112A } from './taxSchedule112A.js';
export { computeScheduleFAAndForm67 } from './taxScheduleFA.js';
export { computeDividendCalendar, buildCsvDownloadText } from './dividendCalendar.js';
