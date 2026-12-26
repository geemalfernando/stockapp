// utils/importValues.js
// CSV cells are always plain text and people type them in many ways.
// These turn a cell into a clean value, or throw an error that says what to fix.
const InventoryItem = require('../models/InventoryItem');

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const problem = (message) => Object.assign(new Error(message), { isRowProblem: true });

// Our own CSV downloads put a ' in front of text like +94..., so Excel does not treat it as a formula.
const text = (value) => String(value ?? '').replace(/\s+/g, ' ').trim().replace(/^'(?=[=+\-@])/, '');

const sameName = (value) => text(value).toLowerCase();

// Excel turns long numbers into things like 9.47762E+10 and the real digits are gone.
const code = (value, label) => {
  const cell = text(value);
  if (/^\d(\.\d+)?e\+?\d+$/i.test(cell)) throw problem(`Excel changed the ${label} to "${cell}". Format that column as Text and save again`);
  return cell;
};

// Excel also drops the first 0, so 0771234567 arrives as 771234567.
const phone = (value) => {
  const cell = code(value, 'phone number');
  return /^[1-9]\d{8}$/.test(cell) ? `0${cell}` : cell;
};

// Understands 1250, 1,250.00 and Rs. 1,250.00. Blank gives undefined.
const amount = (value, label) => {
  const cell = text(value);
  if (!cell) return undefined;
  const cleaned = cell.replace(/^(rs\.?|lkr)\s*/i, '').replace(/\s*\/=?-?$/, '').replace(/,(?=\d{2,3}(\D|$))/g, '').replace(/\s/g, '');
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(cleaned)) throw problem(`${label} "${cell}" is not a number`);
  const number = Number(cleaned);
  if (number < 0) throw problem(`${label} cannot be negative`);
  return Math.round((number + Number.EPSILON) * 100) / 100;
};

const whole = (value, label) => {
  const cell = text(value);
  if (!cell) return undefined;
  const cleaned = cell.replace(/,(?=\d{2,3}(\D|$))/g, '');
  if (!/^-?\d+(\.0*)?$/.test(cleaned)) throw problem(`${label} "${cell}" is not a whole number`);
  const number = Number(cleaned);
  if (number < 0) throw problem(`${label} cannot be negative`);
  if (number > 1e9) throw problem(`${label} "${cell}" is too big`);
  return number;
};

const makeDay = (year, month, day) => {
  const fullYear = year < 100 ? 2000 + year : year;
  const date = new Date(Date.UTC(fullYear, month - 1, day));
  // 31 February rolls over to March, so check it stayed the same day.
  const real = date.getUTCFullYear() === fullYear && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  return real && fullYear >= 2000 && fullYear <= 2100 ? date : null;
};

// 2026-12-05, 05/12/2026, 5.12.26 and 5 Dec 2026. Day comes first unless order is 'mdy'.
const day = (value, label, order = 'dmy') => {
  const cell = text(value).replace(/[ T]\d{1,2}:\d{2}.*$/, '');
  if (!cell) return undefined;
  let date = null;
  let match;
  if ((match = cell.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/))) {
    date = makeDay(Number(match[1]), Number(match[2]), Number(match[3]));
  } else if ((match = cell.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/))) {
    const [first, second, year] = match.slice(1).map(Number);
    date = order === 'mdy' ? makeDay(year, first, second) : makeDay(year, second, first);
  } else if ((match = cell.match(/^(\d{1,2})[ -]([a-z]{3})[a-z]*[ ,-]+(\d{2}|\d{4})$/i))) {
    date = makeDay(Number(match[3]), MONTHS.indexOf(match[2].toLowerCase()) + 1, Number(match[1]));
  }
  if (!date) throw problem(`${label} "${cell}" is not a date. Check the date style setting, or use 2026-12-31`);
  return date;
};

// "Store A", "storeA" and "STORE-A" are all the same place.
const LOCATIONS = InventoryItem.schema.path('location').enumValues;
const place = (value, fallback) => {
  const cell = text(value);
  if (!cell) {
    if (LOCATIONS.includes(fallback)) return fallback;
    throw problem('No location. Add a location column, or pick one location for the whole file');
  }
  const key = cell.toLowerCase().replace(/[^a-z0-9]/g, '');
  const found = LOCATIONS.find((location) => location.toLowerCase() === key);
  if (!found) throw problem(`"${cell}" is not one of your locations`);
  return found;
};

module.exports = { problem, text, sameName, code, phone, amount, whole, day, place };
