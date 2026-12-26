// src/utils/csv.js
// Reads and writes CSV files. Works with commas, semicolons and tabs, and with rows pasted from Excel.

// Splits text into rows of cells. A cell in "quotes" can hold commas and new lines.
export const parseCells = (text, delimiter) => {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"' && cell === '') quoted = true;
    else if (char === delimiter) { row.push(cell); cell = ''; }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += char;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.map((cells) => cells.map((value) => value.trim()));
};

// The right separator is the one that splits the first rows into the most columns.
export const findDelimiter = (text) => {
  const hint = text.match(/^sep=(.)\r?\n/i);
  if (hint) return hint[1];
  const sample = text.split(/\r\n|\n|\r/).slice(0, 20).join('\n');
  const score = (delimiter) => parseCells(sample, delimiter).reduce((sum, row) => sum + row.length - 1, 0);
  return [',', ';', '\t', '|'].reduce((best, delimiter) => (score(delimiter) > score(best) ? delimiter : best), ',');
};

export const parseCsv = (text) => {
  const clean = text.replace(/^\uFEFF/, '');
  return parseCells(clean.replace(/^sep=.\r?\n/i, ''), findDelimiter(clean));
};

// Excel saves CSV files in a few different encodings, so work out which one this is.
export const decodeText = (buffer) => {
  const bytes = new Uint8Array(buffer);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(buffer);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(buffer);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder('windows-1252').decode(buffer);
  }
};

// Text starting with = + - @ would run as a formula in Excel, so a ' goes in front. Imports take it off again.
const cell = (value) => {
  if (value === null || value === undefined) return '';
  const text = typeof value === 'string' && /^[=+\-@\t\r]/.test(value) ? `'${value}` : String(value);
  return /[",\n\r;\t]/.test(text) || text !== text.trim() ? `"${text.replace(/"/g, '""')}"` : text;
};

export const toCsv = (rows) => rows.map((row) => row.map(cell).join(',')).join('\r\n');

// The first character tells Excel the file is UTF-8, so Sinhala and Tamil names show properly.
export const downloadCsv = (fileName, rows) => {
  const url = URL.createObjectURL(new Blob([`\uFEFF${toCsv(rows)}`], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
};

export const datedName = (name) => `${name}-${new Date().toLocaleDateString('en-CA')}.csv`;
