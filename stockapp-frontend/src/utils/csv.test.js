import { TextDecoder, TextEncoder } from 'util';
import { decodeText, findDelimiter, parseCsv, toCsv } from './csv';
import { buildRows, csvTable, findHeaderRow, guessColumns, IMPORT_TYPES, missingFields, templateTable } from './importTypes';

global.TextDecoder = global.TextDecoder || TextDecoder;

test('reads quotes, commas inside cells, new lines inside cells and Windows line ends', () => {
  expect(parseCsv('Item,Price\r\n"Soap, 100g","1,250"\r\n"Say ""hi""",5\r\n"two\nlines",6')).toEqual([
    ['Item', 'Price'], ['Soap, 100g', '1,250'], ['Say "hi"', '5'], ['two\nlines', '6'],
  ]);
});

test('works out the separator by itself', () => {
  expect(findDelimiter('a;b;c\n1,5;2;3')).toBe(';');
  expect(findDelimiter('a\tb\n"1,000"\t2')).toBe('\t');
  expect(parseCsv('sep=;\na;b')).toEqual([['a', 'b']]);
  expect(parseCsv('\uFEFFItem,Price')).toEqual([['Item', 'Price']]);
  expect(parseCsv('')).toEqual([]);
});

test('opens the encodings Excel saves', () => {
  const utf16 = Uint8Array.from([0xff, 0xfe, 0x53, 0x00, 0x6f, 0x00]);
  expect(decodeText(utf16.buffer)).toMatch(/So$/);
  const sinhala = new TextEncoder().encode('සබන්');
  expect(decodeText(Uint8Array.from(sinhala).buffer)).toBe('සබන්');
  expect(decodeText(Uint8Array.from([0x43, 0x61, 0x66, 0xe9]).buffer)).toBe('Café');
});

test('written files read back the same, and formulas are made safe', () => {
  const rows = [['a,b', 'say "x"', 5, null], ['plain', 'line\nbreak', -3, 'end']];
  expect(parseCsv(toCsv(rows))).toEqual([['a,b', 'say "x"', '5', ''], ['plain', 'line\nbreak', '-3', 'end']]);
  expect(toCsv([['=1+1', '+94771234567']])).toBe("'=1+1,'+94771234567");
});

test('guesses columns from headings used by other systems', () => {
  expect(guessColumns('stock', ['Product Name', 'Qty', 'Price (Rs.)', 'MRP', 'Warehouse'])).toEqual({ name: 0, quantity: 1, price: 2, mrp: 3, location: 4 });
  expect(guessColumns('sales', ['Invoice No', 'Date', 'Shop Name', 'Description', 'CS', 'PCS', 'Rate'])).toEqual({ billNumber: 0, billDate: 1, customer: 2, item: 3, cases: 4, pieces: 5, rate: 6 });
});

test('every type understands its own template fully', () => {
  Object.keys(IMPORT_TYPES).forEach((type) => {
    const [headers] = templateTable(type);
    const mapping = guessColumns(type, headers);
    expect(Object.keys(mapping)).toHaveLength(headers.length);
    expect(missingFields(type, mapping)).toEqual([]);
    headers.forEach((heading, index) => {
      expect(mapping[IMPORT_TYPES[type].fields.find((field) => field.label === heading).key]).toBe(index);
    });
  });
});

test('skips title rows and blank rows, and keeps Excel row numbers', () => {
  const table = parseCsv('Stock report December\n\nItem,Location,Cases\nSoap,Store A,5\n\nTea,Store B,2');
  const header = findHeaderRow('stock', table);
  expect(header).toBe(2);
  expect(buildRows(table, header, guessColumns('stock', table[header]))).toEqual([
    { line: 4, name: 'Soap', location: 'Store A', cases: '5' },
    { line: 6, name: 'Tea', location: 'Store B', cases: '2' },
  ]);
});

test('says which columns are still missing', () => {
  expect(missingFields('sales', { billNumber: 0, item: 1 })).toEqual(['Bill date', 'Customer or Outlet ID', 'Cases or Pieces or Total pieces']);
});

test('a download has our headings in order', () => {
  expect(csvTable('stock', [{ name: 'Soap', cases: 2 }], ['name', 'cases'])).toEqual([['Item', 'Cases'], ['Soap', 2]]);
});
