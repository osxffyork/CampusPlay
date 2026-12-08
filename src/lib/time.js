// Time helpers. The database stores every instant as epoch milliseconds (UTC);
// conversion to the campus time zone happens only here, at the edges.
const config = require('../config');

const TZ = config.timezone;

// Injectable clock: tests and the simulation move time forward without waiting.
let nowFn = () => Date.now();
const clock = {
  now: () => nowFn(),
  set: (fn) => { nowFn = typeof fn === 'function' ? fn : () => fn; },
  reset: () => { nowFn = () => Date.now(); },
};

const partsFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ, hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});

function localParts(ms) {
  const p = {};
  for (const { type, value } of partsFmt.formatToParts(new Date(ms))) p[type] = value;
  return { y: +p.year, mo: +p.month, d: +p.day, h: +p.hour, mi: +p.minute, s: +p.second };
}

// Offset (ms) between local wall-clock time and UTC at a given instant.
function tzOffset(ms) {
  const p = localParts(ms);
  return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - Math.floor(ms / 1000) * 1000;
}

// Local date "YYYY-MM-DD" + "HH:MM" -> epoch ms (handles daylight saving changes).
function fromLocal(dateStr, timeStr = '00:00') {
  const [y, mo, d] = dateStr.split('-').map(Number);
  const [h, mi] = timeStr.split(':').map(Number);
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  let ms = guess - tzOffset(guess);
  ms = guess - tzOffset(ms); // second pass fixes DST edges
  return ms;
}

const pad = (n) => String(n).padStart(2, '0');
function localDate(ms) { const p = localParts(ms); return `${p.y}-${pad(p.mo)}-${pad(p.d)}`; }
function localHour(ms) { return localParts(ms).h; }
function addDays(dateStr, n) {
  const [y, mo, d] = dateStr.split('-').map(Number);
  const t = new Date(Date.UTC(y, mo - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}
function dayRange(dateStr) { return [fromLocal(dateStr), fromLocal(addDays(dateStr, 1))]; }

const longFmt = new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const timeFmt = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' });
const weekdayFmt = new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'long' });
const formatLocal = (ms) => longFmt.format(new Date(ms));      // "Tue, Dec 8, 6:00 PM"
const formatTime = (ms) => timeFmt.format(new Date(ms));        // "6:00 PM"
const weekday = (ms) => weekdayFmt.format(new Date(ms));         // "Tuesday"

module.exports = { TZ, clock, fromLocal, localDate, localHour, addDays, dayRange, formatLocal, formatTime, weekday };
