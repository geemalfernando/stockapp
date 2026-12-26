// controllers/importController.js
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const Customer = require('../models/Customer');
const Import = require('../models/Import');
const InventoryItem = require('../models/InventoryItem');
const Payment = require('../models/Payment');
const Restock = require('../models/Restock');
const Sale = require('../models/Sale');
const { today } = require('../utils/businessDate');
const { makePlan, TYPES } = require('../utils/importPlan');

const MAX_ROWS = 5000;
const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });

const readRequest = ({ type, rows, options, fileName }) => {
  if (!TYPES.includes(type)) throw fail('Choose what kind of data this file has.');
  if (!Array.isArray(rows) || rows.length === 0) throw fail('This file has no rows to import.');
  if (rows.length > MAX_ROWS) throw fail(`This file has ${rows.length} rows. Split it into files of ${MAX_ROWS} rows or less.`, 413);
  if (rows.some((row) => !row || typeof row !== 'object')) throw fail('This file could not be read.');
  const given = options && typeof options === 'object' ? options : {};
  const clean = rows.map((row, index) => ({ ...row, line: Number(row.line) || index + 2 }));
  const hash = crypto.createHash('sha256').update(JSON.stringify([type, given.stockMode || '', given.location || '', clean])).digest('hex');
  return { type, rows: clean, options: given, hash, fileName: String(fileName || '').slice(0, 200) };
};

// Everything the plan needs, read once. Asking the database for each row would take minutes on Atlas.
const loadState = async ({ type, rows }, session) => {
  const numbers = [...new Set(rows.map((row) => String(row.billNumber ?? '').replace(/\s+/g, ' ').trim()).filter(Boolean))];
  const needs = {
    items: ['stock', 'sales', 'restocks'].includes(type),
    customers: ['customers', 'sales', 'openbills'].includes(type),
    bills: ['sales', 'openbills'].includes(type),
  };
  // One after another, because a transaction cannot run queries side by side.
  const items = needs.items ? await InventoryItem.find().session(session).lean() : [];
  const customers = needs.customers ? await Customer.find().session(session).lean() : [];
  const bills = needs.bills ? await Sale.find({ billNumber: { $in: numbers } }).select('billNumber agency').session(session).lean() : [];
  const orders = type === 'restocks' ? await Restock.find({ billNumber: { $in: numbers } }).select('billNumber supplierName').session(session).lean() : [];
  const cheques = type === 'sales'
    ? (await Payment.find({ method: 'cheque', chequeStatus: { $in: ['pending', 'deposited', 'cleared'] } }).select('bankName chequeNumber').session(session).lean()).map((row) => `${row.bankName}|${row.chequeNumber}`)
    : [];
  return { items, customers, bills, orders, cheques, today: today() };
};

const savePlan = async ({ stock, customers, sales, restocks, payments }, session) => {
  const insert = (Model, rows) => (rows?.length ? Model.insertMany(rows, { session }) : null);
  const update = (Model, rows) => (rows?.length ? Model.bulkWrite(rows.map(({ _id, set }) => ({ updateOne: { filter: { _id }, update: { $set: set } } })), { session }) : null);
  await insert(InventoryItem, stock?.create);
  await update(InventoryItem, stock?.update);
  await insert(Customer, customers?.create);
  await update(Customer, customers?.update);
  await insert(Sale, sales);
  await insert(Restock, restocks);
  await insert(Payment, payments);
};

const lastImport = (hash, session = null) => Import.findOne({ hash }).sort({ createdAt: -1 }).session(session).lean();

// Shows what would happen. Saves nothing.
exports.previewImport = async (req, res, next) => {
  try {
    const request = readRequest(req.body);
    const { results, summary, facts } = makePlan(request.type, request.rows, request.options, await loadState(request, null));
    const before = await lastImport(request.hash);
    res.status(200).json({ success: true, data: { results, summary, facts, importedBefore: before?.createdAt || null } });
  } catch (error) {
    next(error);
  }
};

const explainDuplicate = (error) => {
  if (error.code !== 11000) return error;
  if (error.keyPattern?.hash) return fail('This same file was already imported.', 409);
  if (error.keyPattern?.chequeNumber) return fail('A cheque in this file is already recorded for that bank.', 409);
  return fail('Something in this file is already in StockApp. Preview it again.', 409);
};

// Makes the plan again with fresh data, then saves all of it or none of it.
exports.runImport = async (req, res, next) => {
  const session = await mongoose.startSession();
  try {
    const request = readRequest(req.body);
    const { allowRepeat = false, skipErrors = false } = req.body;
    let outcome;
    await session.withTransaction(async () => {
      if (!allowRepeat && await lastImport(request.hash, session)) throw fail('This same file was already imported.', 409);
      const plan = makePlan(request.type, request.rows, request.options, await loadState(request, session));
      const { summary } = plan;
      if (summary.failed && !skipErrors) throw fail(`${summary.failed} rows have a problem. Fix them, or choose to leave them out.`, 422);
      if (summary.added + summary.updated === 0) throw fail('There is nothing new to import from this file.', 422);
      await savePlan(plan, session);
      const [record] = await Import.create([{ type: request.type, fileName: request.fileName, hash: request.hash, repeat: Boolean(allowRepeat), ...summary }], { session });
      outcome = { summary, facts: plan.facts, results: plan.results, import: record };
    });
    res.status(201).json({ success: true, data: outcome });
  } catch (error) {
    next(explainDuplicate(error));
  } finally {
    session.endSession();
  }
};

exports.getImports = async (req, res, next) => {
  try {
    res.status(200).json({ success: true, data: await Import.find().select('-hash').sort({ createdAt: -1 }).limit(20).lean() });
  } catch (error) {
    next(error);
  }
};
