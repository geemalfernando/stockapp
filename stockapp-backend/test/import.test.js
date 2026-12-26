// CSV imports and moving many items at once. Uses a throwaway in-memory MongoDB, never the real one.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const mongoose = require('mongoose');
const { MongoMemoryReplSet } = require('mongodb-memory-server');

const Customer = require('../models/Customer');
const Import = require('../models/Import');
const InventoryItem = require('../models/InventoryItem');
const Payment = require('../models/Payment');
const Restock = require('../models/Restock');
const Sale = require('../models/Sale');
const { today, addDays } = require('../utils/businessDate');
const { amount, day, phone, place } = require('../utils/importValues');

const MODELS = [Customer, Import, InventoryItem, Payment, Restock, Sale];
let mongod, server, base, soap;

const call = async (method, path, body) => {
  const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};
const rowsOf = (rows) => rows.map((row, index) => ({ line: index + 2, ...row }));
const preview = async (type, rows, options = {}) => (await call('POST', '/api/imports/preview', { type, rows: rowsOf(rows), options })).body.data;
const run = (type, rows, options = {}, extra = {}) => call('POST', '/api/imports', { type, rows: rowsOf(rows), options, fileName: 'test.csv', ...extra });
const stockAt = async (name, location) => InventoryItem.findOne({ name, location }).lean();
const dateText = (offset) => addDays(today(), offset).toISOString().slice(0, 10);

before(async () => {
  mongod = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongod.getUri());
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use('/api/imports', require('../routes/importRoutes'));
  app.use('/api/inventory', require('../routes/inventoryRoutes'));
  app.use('/api/payments', require('../routes/paymentRoutes'));
  app.use((err, req, res, next) => res.status(err.statusCode || 500).json({ success: false, message: err.message }));
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
  for (const model of MODELS) await model.createCollection();
  await Import.syncIndexes();
  await Payment.syncIndexes();
});

after(async () => {
  server?.close();
  await mongoose.disconnect();
  await mongod?.stop();
});

beforeEach(async () => {
  await Promise.all(MODELS.map((model) => model.deleteMany({})));
  soap = await InventoryItem.create({ name: 'Soap', price: 100, mrp: 120, costPrice: 80, cases: 100, pieces: 0, quantity: 1000, piecesPerCase: 10, location: 'storeA' });
});

// ---------- Moving stock ----------

test('a transfer takes the pieces off the first location', async () => {
  const { status } = await call('POST', '/api/inventory/transfer', { itemId: soap._id, fromLocation: 'storeA', toLocation: 'lorry1', quantity: 55 });
  assert.equal(status, 200);
  const [from, to] = [await stockAt('Soap', 'storeA'), await stockAt('Soap', 'lorry1')];
  assert.deepEqual([from.quantity, from.cases, from.pieces], [945, 94, 5]);
  assert.deepEqual([to.quantity, to.cases, to.pieces, to.mrp, to.costPrice], [55, 5, 5, 120, 80]);
});

test('loading a lorry moves every item, or none if one is short', async () => {
  const tea = await InventoryItem.create({ name: 'Tea', price: 50, cases: 1, pieces: 0, quantity: 12, piecesPerCase: 12, location: 'storeA' });
  const load = (teaQuantity) => call('POST', '/api/inventory/transfer-many', { fromLocation: 'storeA', toLocation: 'lorry1', lines: [{ itemId: soap._id, quantity: 100 }, { itemId: tea._id, quantity: teaQuantity }] });
  assert.equal((await load(13)).status, 400);
  assert.equal((await stockAt('Soap', 'storeA')).quantity, 1000);
  assert.equal((await load(12)).status, 200);
  assert.equal((await stockAt('Soap', 'storeA')).quantity, 900);
  assert.equal((await stockAt('Tea', 'storeA')).quantity, 0);
  assert.equal((await stockAt('Tea', 'lorry1')).quantity, 12);
});

test('odd quantities cannot be moved', async () => {
  for (const quantity of [0, -5, 1.5, '10']) {
    assert.equal((await call('POST', '/api/inventory/transfer', { itemId: soap._id, fromLocation: 'storeA', toLocation: 'lorry1', quantity })).status, 400);
  }
  assert.equal((await stockAt('Soap', 'storeA')).quantity, 1000);
});

// ---------- Reading cells ----------

test('amounts, dates, phones and locations are read the way people type them', () => {
  assert.equal(amount('Rs. 1,250.50', 'Price'), 1250.5);
  assert.equal(amount('1,00,000', 'Price'), 100000);
  assert.equal(amount('450/=', 'Price'), 450);
  assert.equal(amount('', 'Price'), undefined);
  assert.throws(() => amount('12abc', 'Price'), /not a number/);
  assert.throws(() => amount('1.2.3', 'Price'), /not a number/);
  assert.throws(() => amount('-5', 'Price'), /negative/);
  const iso = (value, order) => day(value, 'Date', order).toISOString().slice(0, 10);
  assert.equal(iso('05/12/2026'), '2026-12-05');
  assert.equal(iso('05/12/2026', 'mdy'), '2026-05-12');
  assert.equal(iso('5.12.26'), '2026-12-05');
  assert.equal(iso('5-Dec-26'), '2026-12-05');
  assert.equal(iso('2026-12-05 00:00:00'), '2026-12-05');
  assert.throws(() => iso('31/02/2026'), /not a date/);
  assert.throws(() => iso('12/25/2026'), /not a date/);
  assert.equal(phone('771234567'), '0771234567');
  assert.equal(phone("'+94771234567"), '+94771234567');
  assert.throws(() => phone('9.47762E+10'), /Excel changed/);
  assert.equal(place('Store A'), 'storeA');
  assert.equal(place('LORRY-2'), 'lorry2');
  assert.equal(place('', 'lorry1'), 'lorry1');
  assert.throws(() => place('Lorry 9'), /not one of your locations/);
});

// ---------- Stock ----------

test('a preview shows the plan and saves nothing', async () => {
  const rows = [{ name: 'soap', location: 'Store A', cases: '5', pieces: '3' }, { name: 'Tea', location: 'Store A', cases: '2', piecesPerCase: '12', price: '50' }];
  const plan = await preview('stock', rows);
  assert.deepEqual(plan.results.map((row) => row.status), ['update', 'new']);
  assert.equal(await InventoryItem.countDocuments(), 1);
  assert.equal((await stockAt('Soap', 'storeA')).quantity, 1000);
  assert.equal(await Import.countDocuments(), 0);
});

test('a stock count replaces the count, and extra stock is added on top', async () => {
  await run('stock', [{ name: 'soap', location: 'Store A', cases: '5', pieces: '3' }]);
  let record = await stockAt('Soap', 'storeA');
  assert.deepEqual([record.quantity, record.cases, record.pieces, record.price], [53, 5, 3, 100]);
  await run('stock', [{ name: 'Soap', location: 'Store A', quantity: '20' }], { stockMode: 'add' });
  record = await stockAt('Soap', 'storeA');
  assert.deepEqual([record.quantity, record.cases, record.pieces], [73, 7, 3]);
});

test('a new price applies wherever the item is, and leaves the count alone', async () => {
  await InventoryItem.create({ name: 'Soap', price: 100, cases: 1, pieces: 0, quantity: 10, piecesPerCase: 10, location: 'lorry1' });
  assert.equal((await run('stock', [{ name: 'Soap', location: 'storeA', price: '110', cases: '1' }], { stockMode: 'details' })).status, 201);
  assert.deepEqual((await InventoryItem.find().sort({ location: 1 }).lean()).map((row) => [row.location, row.price, row.quantity]), [['lorry1', 110, 10], ['storeA', 110, 1000]]);
});

test('stock mistakes are named by row', async () => {
  const plan = await preview('stock', [
    { name: 'Soap', location: 'storeA', cases: '1' },
    { name: 'SOAP', location: 'Store A', cases: '2' },
    { name: 'Soap', location: 'lorry1', piecesPerCase: '12', cases: '1' },
    { name: 'New thing', location: 'storeA', cases: '1' },
    { name: 'Soap', location: 'storeB', cases: '1', pieces: '2', quantity: '99' },
    { name: '', location: 'storeA' },
  ]);
  assert.deepEqual(plan.results.map((row) => row.status), ['update', 'error', 'error', 'error', 'error', 'error']);
  assert.match(plan.results[1].message, /Same item and location as row 2/);
  assert.match(plan.results[2].message, /10 pieces per case.*says 12/);
  assert.match(plan.results[3].message, /pieces per case/);
  assert.match(plan.results[4].message, /make 12, but total pieces says 99/);
});

test('one file cannot give an item two prices', async () => {
  const plan = await preview('stock', [{ name: 'Soap', location: 'storeA', price: '90' }, { name: 'Soap', location: 'storeB', price: '95' }]);
  assert.match(plan.results[1].message, /Row 2 gives a different selling price/);
});

test('a file with mistakes saves nothing, unless the bad rows are left out', async () => {
  const rows = [{ name: 'Soap', location: 'storeA', cases: '5' }, { name: 'Bad', location: 'nowhere' }];
  assert.equal((await run('stock', rows)).status, 422);
  assert.equal((await stockAt('Soap', 'storeA')).quantity, 1000);
  const { status, body } = await run('stock', rows, {}, { skipErrors: true });
  assert.equal(status, 201);
  assert.deepEqual([body.data.summary.updated, body.data.summary.failed], [1, 1]);
  assert.equal((await stockAt('Soap', 'storeA')).quantity, 50);
});

test('the same file is refused the second time, unless you say so', async () => {
  const rows = [{ name: 'Soap', location: 'storeA', cases: '1' }];
  assert.equal((await run('stock', rows, { stockMode: 'add' })).status, 201);
  assert.ok((await preview('stock', rows, { stockMode: 'add' })).importedBefore);
  assert.equal((await run('stock', rows, { stockMode: 'add' })).status, 409);
  assert.equal((await stockAt('Soap', 'storeA')).quantity, 1010);
  assert.equal((await run('stock', rows, { stockMode: 'add' }, { allowRepeat: true })).status, 201);
  assert.equal((await stockAt('Soap', 'storeA')).quantity, 1020);
});

test('two imports of the same file at the same moment only count once', async () => {
  const rows = [{ name: 'Soap', location: 'storeA', cases: '1' }];
  const results = await Promise.all([run('stock', rows, { stockMode: 'add' }), run('stock', rows, { stockMode: 'add' })]);
  assert.deepEqual(results.map((row) => row.status).sort(), [201, 409]);
  assert.equal((await stockAt('Soap', 'storeA')).quantity, 1010);
});

// ---------- Customers ----------

test('customers are added or updated, and blanks never wipe saved details', async () => {
  await Customer.create({ name: 'Nimal Stores', phone: '0711111111', outletId: 'OUT-1', customerType: 'credit', creditDays: 30 });
  const { body } = await run('customers', [
    { name: 'Nimal Stores', outletId: 'OUT-1', address: 'Galle Road', phone: '' },
    { name: 'Kamal Traders', phone: '771234567', customerType: 'Credit', creditDays: '14' },
    { name: 'Nimal Stores', outletId: 'OUT-2' },
  ]);
  assert.deepEqual([body.data.summary.added, body.data.summary.updated], [2, 1]);
  const nimal = await Customer.findOne({ outletId: 'OUT-1' }).lean();
  assert.deepEqual([nimal.phone, nimal.address, nimal.creditDays], ['0711111111', 'Galle Road', 30]);
  const kamal = await Customer.findOne({ name: 'Kamal Traders' }).lean();
  assert.deepEqual([kamal.phone, kamal.customerType, kamal.creditDays], ['0771234567', 'credit', 14]);
});

test('customer mistakes are caught before saving', async () => {
  await Customer.create({ name: 'A', email: 'a@shop.lk' });
  const plan = await preview('customers', [{ name: 'B', email: 'a@shop.lk' }, { name: 'C', customerType: 'maybe' }, { name: 'D' }, { name: 'd' }, { name: 'E', email: 'nope' }]);
  assert.deepEqual(plan.results.map((row) => row.status), ['error', 'error', 'new', 'error', 'error']);
});

// ---------- Sales ----------

const bill = (extra = {}) => ({ billNumber: 'B1', billDate: dateText(-1), customer: 'Nimal Stores', item: 'Soap', cases: '2', location: 'Store A', ...extra });

test('rows of one bill become one sale and take stock out', async () => {
  await Customer.create({ name: 'Nimal Stores', customerType: 'credit', creditDays: 10 });
  const { status } = await run('sales', [bill({ rate: '95', discount: '50' }), bill({ cases: '', pieces: '5', rate: '0' })], { takeStock: true });
  assert.equal(status, 201);
  const [sale] = await Sale.find().lean();
  assert.equal(sale.items.length, 2);
  assert.deepEqual([sale.totalAmount, sale.balanceDue, sale.paymentMethod, sale.paymentStatus], [1850, 1850, 'credit', 'unpaid']);
  assert.equal(sale.dueDate.toISOString().slice(0, 10), dateText(9));
  assert.equal((await stockAt('Soap', 'storeA')).quantity, 975);
});

test('old bills can come in without touching stock', async () => {
  await Customer.create({ name: 'Nimal Stores' });
  assert.equal((await run('sales', [bill({ cases: '500' })], { takeStock: false })).status, 201);
  assert.equal((await stockAt('Soap', 'storeA')).quantity, 1000);
  const [sale] = await Sale.find().lean();
  assert.deepEqual([sale.paymentMethod, sale.amountPaid, sale.paymentStatus], ['cash', 500000, 'paid']);
});

test('one bad row holds back the whole bill, and stock is shared across bills', async () => {
  await Customer.create({ name: 'Nimal Stores' });
  const plan = await preview('sales', [
    bill({ billNumber: 'B1', cases: '60' }),
    bill({ billNumber: 'B2', cases: '30' }),
    bill({ billNumber: 'B2', item: 'Missing', cases: '1' }),
    bill({ billNumber: 'B3', cases: '40' }),
    bill({ billNumber: 'B4', cases: '1' }),
  ], { takeStock: true });
  assert.deepEqual(plan.results.map((row) => row.status), ['new', 'error', 'error', 'new', 'error']);
  assert.match(plan.results[1].message, /Held back because of row 4/);
  assert.match(plan.results[2].message, /not in your stock list/);
  assert.match(plan.results[4].message, /0 pieces left, 10 sold/);
});

test('bills already in StockApp are skipped, and each agency has its own numbers', async () => {
  await Customer.create({ name: 'Nimal Stores' });
  await run('sales', [bill({ agency: 'Piliyandala' })], { takeStock: true });
  const plan = await preview('sales', [bill({ agency: 'piliyandala', cases: '9' }), bill({ agency: 'katubedda' })], { takeStock: true });
  assert.deepEqual(plan.results.map((row) => row.status), ['skip', 'new']);
});

test('a missing customer is added only when asked', async () => {
  assert.match((await preview('sales', [bill()], {})).results[0].message, /not in StockApp/);
  await run('sales', [bill({ paymentMethod: 'credit' }), bill({ billNumber: 'B2' })], { createCustomers: true });
  const customers = await Customer.find().lean();
  assert.deepEqual(customers.map((row) => [row.name, row.customerType]), [['Nimal Stores', 'credit']]);
  assert.equal(await Sale.countDocuments({ customer: customers[0]._id }), 2);
});

test('a cheque bill goes on the cheque tracker, and the same cheque is refused twice', async () => {
  await Customer.create({ name: 'Nimal Stores' });
  const cheque = { paymentMethod: 'cheque', chequeNumber: '000123', bankName: 'BOC', chequeDate: dateText(5) };
  assert.equal((await run('sales', [bill(cheque)])).status, 201);
  const { data } = (await call('GET', '/api/payments/cheques')).body;
  assert.deepEqual([data.upcoming.length, data.upcoming[0].chequeNumber, data.upcoming[0].amount], [1, '000123', 2000]);
  assert.match((await preview('sales', [bill({ billNumber: 'B2', ...cheque })])).results[0].message, /already recorded/);
  assert.match((await preview('sales', [bill({ billNumber: 'B3', paymentMethod: 'cheque' })])).results[0].message, /cheque number, bank/);
});

test('a bill dated in the future is refused', async () => {
  await Customer.create({ name: 'Nimal Stores' });
  assert.match((await preview('sales', [bill({ billDate: dateText(2) })])).results[0].message, /future/);
});

// ---------- Company orders ----------

test('a company order adds stock, makes new items, and is not entered twice', async () => {
  const order = { supplierName: 'CBL', billNumber: 'R1', billDate: dateText(-1), location: 'storeB' };
  const rows = [{ ...order, item: 'Soap', cases: '3', costPrice: '82' }, { ...order, item: 'Biscuit', cases: '2', piecesPerCase: '24', costPrice: '40', price: '55', mrp: '60' }, { ...order, item: 'Biscuit', pieces: '6', costPrice: '0' }];
  assert.equal((await run('restocks', rows)).status, 201);
  assert.equal((await stockAt('Soap', 'storeA')).quantity, 1000);
  assert.equal((await stockAt('Soap', 'storeB')).quantity, 30);
  const biscuit = await stockAt('Biscuit', 'storeB');
  assert.deepEqual([biscuit.quantity, biscuit.cases, biscuit.pieces, biscuit.price, biscuit.mrp, biscuit.costPrice], [54, 2, 6, 55, 60, 40]);
  const [restock] = await Restock.find().lean();
  assert.equal(restock.totalAmount, 30 * 82 + 48 * 40);
  assert.equal(restock.items[2].free, true);
  assert.deepEqual((await preview('restocks', [{ ...rows[0], cases: '99' }])).results.map((row) => row.status), ['skip']);
});

// ---------- Old unpaid bills ----------

test('old unpaid bills are owed and can be collected', async () => {
  const { body } = await run('openbills', [
    { customer: 'Nimal Stores', billNumber: 'OLD-1', billDate: dateText(-40), total: '10,000', paid: '4,000' },
    { customer: 'Nimal Stores', billNumber: 'OLD-2', billDate: dateText(-10), total: '500', paid: '500' },
  ], { createCustomers: true });
  assert.deepEqual([body.data.summary.added, body.data.summary.skipped], [1, 1]);
  const [sale] = await Sale.find().lean();
  assert.deepEqual([sale.balanceDue, sale.paymentStatus, sale.dueDate.toISOString().slice(0, 10)], [6000, 'partial', dateText(-19)]);
  assert.equal((await call('POST', '/api/payments', { customerId: sale.customer, method: 'cash', amount: 6000 })).status, 201);
  assert.equal((await Sale.findById(sale._id).lean()).paymentStatus, 'paid');
});

// ---------- Limits ----------

test('bad requests are refused, and a big file is quick', async () => {
  assert.equal((await run('nonsense', [{}])).status, 400);
  assert.equal((await run('stock', [])).status, 400);
  assert.equal((await run('stock', Array.from({ length: 5001 }, () => ({ name: 'x' })))).status, 413);
  const started = Date.now();
  const { status, body } = await run('stock', Array.from({ length: 5000 }, (_, i) => ({ name: `Item ${i}`, location: 'storeA', cases: '1', piecesPerCase: '12', price: '10' })));
  assert.equal(status, 201);
  assert.equal(body.data.summary.added, 5000);
  assert.ok(Date.now() - started < 20000);
});

test('past imports are listed, newest first', async () => {
  await run('customers', [{ name: 'One' }]);
  await run('customers', [{ name: 'Two' }]);
  const { data } = (await call('GET', '/api/imports')).body;
  assert.deepEqual(data.map((row) => [row.type, row.added, row.fileName]), [['customers', 1, 'test.csv'], ['customers', 1, 'test.csv']]);
  assert.equal(data[0].hash, undefined);
});
