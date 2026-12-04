// The date and time fields: a four-digit year from 2000 to 2099, so a slip of the keyboard cannot
// make a six-digit year (the browser's own limit is 275760).
export const DATE_INPUT_MIN = '2000-01-01T00:00';
export const DATE_INPUT_MAX = '2099-12-31T23:59';
export const dateInputLimits = { min: DATE_INPUT_MIN, max: DATE_INPUT_MAX };
export const DATE_RANGE_MESSAGE = '연도는 2000~2099년 사이로 입력해 주세요.';

// A datetime-local value ("2026-12-04T09:30") inside those limits.
export const inDateRange = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(value)
  && value.slice(0, 16) >= DATE_INPUT_MIN && value.slice(0, 16) <= DATE_INPUT_MAX;

// A time sent as ISO text ("2026-12-04T09:30+09:00") whose year, as written, is inside those years.
export function yearInRange(text) {
  const year = /^(\d{4})-/.exec(text)?.[1];
  return Boolean(year) && year >= '2000' && year <= '2099';
}
