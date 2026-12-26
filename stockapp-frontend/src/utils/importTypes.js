// src/utils/importTypes.js
// What each kind of CSV file can hold. The same columns are used for downloads,
// so you can download a list, edit it in Excel and import it back.

const ITEM_COUNT = [
  { key: 'cases', label: 'Cases', also: ['case', 'cs', 'case qty', 'cases qty', 'ctn', 'cartons', 'carton'] },
  { key: 'pieces', label: 'Pieces', also: ['pcs', 'piece', 'loose', 'loose pieces', 'units', 'pcs qty'] },
  { key: 'quantity', label: 'Total pieces', also: ['quantity', 'qty', 'total qty', 'total quantity', 'stock', 'balance qty', 'closing stock'] },
];
const PACK = { key: 'piecesPerCase', label: 'Pieces per case', also: ['pack size', 'pack', 'per case', 'case size', 'units per case', 'pcs per case', 'upc'] };
const LOCATION = { key: 'location', label: 'Location', also: ['store', 'warehouse', 'lorry', 'vehicle', 'where'] };
const MRP = { key: 'mrp', label: 'MRP', also: ['max retail price', 'maximum retail price', 'retail price'] };
const COST = { key: 'costPrice', label: 'Cost', also: ['cost price', 'purchase price', 'buying price', 'cost per piece', 'unit cost'] };
const PRICE = { key: 'price', label: 'Selling price', also: ['price', 'sale price', 'unit price', 'wholesale price', 'selling rate'] };
const ITEM = { key: 'item', label: 'Item', also: ['item name', 'product', 'product name', 'description', 'item description', 'sku', 'sku name'] };
const CUSTOMER = { key: 'customer', label: 'Customer', also: ['customer name', 'shop', 'shop name', 'outlet', 'outlet name', 'dealer', 'party'] };
const OUTLET = { key: 'outletId', label: 'Outlet ID', also: ['outlet id', 'outlet code', 'customer code', 'customer id', 'shop code'] };
const BILL = { key: 'billNumber', label: 'Bill number', also: ['bill no', 'invoice', 'invoice no', 'invoice number', 'inv no', 'bill', 'order number', 'order no'] };
const BILL_DATE = { key: 'billDate', label: 'Bill date', also: ['date', 'invoice date', 'sale date', 'order date', 'inv date'], date: true };
const DUE = { key: 'dueDate', label: 'Due date', also: ['due', 'payment due'], date: true };

const need = (field) => ({ ...field, required: true });

export const IMPORT_TYPES = {
  stock: {
    title: 'Stock items',
    detail: 'Items, prices and how many cases are in each store or lorry',
    fields: [need({ ...ITEM, key: 'name' }), LOCATION, ...ITEM_COUNT, PACK, PRICE, MRP, COST],
    sample: [
      { name: 'Cream Soap 100g', location: 'Store A', cases: 40, pieces: 6, piecesPerCase: 72, price: 118, mrp: 140, costPrice: 104 },
      { name: 'Cream Soap 100g', location: 'Lorry 1', cases: 5, pieces: 0, piecesPerCase: 72, price: 118, mrp: 140, costPrice: 104 },
    ],
    open: { to: '/stock', label: 'Open stock' },
  },
  customers: {
    title: 'Customers',
    detail: 'Shops with phone, address and how they usually pay',
    fields: [
      need({ key: 'name', label: 'Customer', also: [...CUSTOMER.also, 'name'] }),
      { key: 'phone', label: 'Phone', also: ['telephone', 'mobile', 'contact', 'contact no', 'phone number', 'tel'] },
      { key: 'address', label: 'Address', also: ['location', 'town', 'street'] },
      OUTLET,
      { key: 'customerType', label: 'Usually pays by', also: ['type', 'customer type', 'payment type', 'pays by'] },
      { key: 'creditDays', label: 'Credit days', also: ['credit period', 'terms', 'days'] },
      { key: 'email', label: 'Email', also: ['email address', 'e mail'] },
    ],
    sample: [
      { name: 'Example Stores', phone: '077 000 0000', address: 'Galle Road', outletId: 'OUT-001', customerType: 'credit', creditDays: 21, email: '' },
      { name: 'Sample Traders', phone: '071 000 0000', address: 'Main Street', outletId: 'OUT-002', customerType: 'cash', creditDays: 21, email: '' },
    ],
    open: { to: '/customers', label: 'Open customers' },
  },
  sales: {
    title: 'Sales bills',
    detail: 'One row for each item on a bill. Rows with the same bill number become one bill',
    fields: [
      need(BILL), need(BILL_DATE), CUSTOMER, OUTLET, need(ITEM), ...ITEM_COUNT, PACK,
      { key: 'rate', label: 'Rate per piece', also: ['rate', 'price', 'unit price', 'selling price', 'unit rate'] },
      MRP,
      LOCATION,
      { key: 'discount', label: 'Bill discount', also: ['discount', 'discount amount', 'disc'] },
      { key: 'paymentMethod', label: 'Payment', also: ['payment method', 'pay type', 'paid by', 'payment type', 'method'] },
      DUE,
      { key: 'chequeNumber', label: 'Cheque number', also: ['cheque no', 'check number', 'chq no'] },
      { key: 'bankName', label: 'Bank', also: ['bank name'] },
      { key: 'chequeDate', label: 'Cheque date', also: ['chq date'], date: true },
      { key: 'agency', label: 'Agency', also: ['branch', 'route'] },
    ],
    oneOf: [['customer', 'outletId'], ['cases', 'pieces', 'quantity']],
    sample: [
      { billNumber: 'B-1001', billDate: '2026-12-01', customer: 'Example Stores', item: 'Cream Soap 100g', cases: 2, pieces: 0, rate: 118, location: 'Lorry 1', paymentMethod: 'credit' },
      { billNumber: 'B-1001', billDate: '2026-12-01', customer: 'Example Stores', item: 'Milk Biscuit 80g', cases: 1, pieces: 12, rate: 62, location: 'Lorry 1', paymentMethod: 'credit' },
    ],
    open: { to: '/sales', label: 'Open sales history' },
  },
  restocks: {
    title: 'Company orders',
    detail: 'Stock that came in from the company. One row for each item',
    fields: [
      need({ key: 'supplierName', label: 'Company', also: ['supplier', 'supplier name', 'company name', 'vendor'] }),
      { ...BILL, label: 'Order number' }, { ...BILL_DATE, label: 'Order date' }, need(ITEM), ...ITEM_COUNT, PACK, COST, PRICE, MRP, LOCATION,
    ],
    oneOf: [['cases', 'pieces', 'quantity']],
    sample: [
      { supplierName: 'Example Company', billNumber: 'ORD-55', billDate: '2026-12-01', item: 'Cream Soap 100g', cases: 20, pieces: 0, piecesPerCase: 72, costPrice: 104, price: 118, mrp: 140, location: 'Store A' },
      { supplierName: 'Example Company', billNumber: 'ORD-55', billDate: '2026-12-01', item: 'Milk Biscuit 80g', cases: 10, pieces: 0, piecesPerCase: 48, costPrice: 52, price: 62, mrp: 75, location: 'Store A' },
    ],
    open: { to: '/stock/receive', label: 'Open restocks' },
  },
  openbills: {
    title: 'Old unpaid bills',
    detail: 'What customers already owe you from before StockApp. Only totals, no items',
    fields: [
      CUSTOMER, OUTLET, need(BILL), need(BILL_DATE), DUE,
      need({ key: 'total', label: 'Bill total', also: ['total', 'amount', 'bill amount', 'invoice amount', 'total amount'] }),
      { key: 'paid', label: 'Paid so far', also: ['paid', 'paid amount', 'received'] },
    ],
    oneOf: [['customer', 'outletId']],
    sample: [
      { customer: 'Example Stores', billNumber: 'OLD-210', billDate: '2026-11-10', dueDate: '2026-12-01', total: 45000, paid: 15000 },
      { customer: 'Sample Traders', billNumber: 'OLD-214', billDate: '2026-11-14', dueDate: '', total: 12800, paid: '' },
    ],
    open: { to: '/credit', label: 'Open credit bills' },
  },
};

const plain = (text) => String(text || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const namesOf = (field) => [field.label, field.key, ...field.also].map(plain);

// Guesses which file column goes with which field, by its heading. Each column is used once.
export const guessColumns = (type, headers) => {
  const headings = headers.map(plain);
  const mapping = {};
  const used = new Set();
  const take = (field, test) => {
    if (mapping[field.key] !== undefined) return;
    const index = headings.findIndex((heading, i) => heading && !used.has(i) && test(heading, namesOf(field)));
    if (index >= 0) { mapping[field.key] = index; used.add(index); }
  };
  const { fields } = IMPORT_TYPES[type];
  // Our own headings first, then other names people use, then headings with extra words like "Cost (Rs.)".
  fields.forEach((field) => take(field, (heading, names) => heading === names[0]));
  fields.forEach((field) => take(field, (heading, names) => names.includes(heading)));
  fields.forEach((field) => take(field, (heading, names) => names.some((name) => name.length >= 3 && (heading === `${name}rs` || heading === `${name}lkr`))));
  return mapping;
};

// Reports often start with a title, so the headings may not be in the first row.
export const findHeaderRow = (type, table) => {
  let best = Math.max(0, table.findIndex((row) => row.some(Boolean)));
  let score = Object.keys(guessColumns(type, table[best] || [])).length;
  table.slice(0, 15).forEach((row, index) => {
    const found = Object.keys(guessColumns(type, row)).length;
    if (found > score) { best = index; score = found; }
  });
  return best;
};

export const missingFields = (type, mapping) => {
  const { fields, oneOf = [] } = IMPORT_TYPES[type];
  const labelOf = (key) => fields.find((field) => field.key === key).label;
  const has = (key) => mapping[key] !== undefined;
  return [
    ...fields.filter((field) => field.required && !has(field.key)).map((field) => field.label),
    ...oneOf.filter((keys) => !keys.some(has)).map((keys) => keys.map(labelOf).join(' or ')),
  ];
};

// Turns the file into rows the server understands. "line" is the row number you see in Excel.
export const buildRows = (table, headerRow, mapping) =>
  table
    .map((cells, index) => ({ cells, line: index + 1 }))
    .slice(headerRow + 1)
    .filter(({ cells }) => cells.some(Boolean))
    .map(({ cells, line }) => ({ line, ...Object.fromEntries(Object.entries(mapping).map(([key, column]) => [key, cells[column] ?? ''])) }));

// A table with our own headings, ready to download and import again later.
export const csvTable = (type, rows, keys) => {
  const fields = IMPORT_TYPES[type].fields.filter((field) => !keys || keys.includes(field.key));
  return [fields.map((field) => field.label), ...rows.map((row) => fields.map((field) => row[field.key] ?? ''))];
};

export const templateTable = (type) => {
  const { sample } = IMPORT_TYPES[type];
  return csvTable(type, sample, Object.keys(sample[0]));
};
