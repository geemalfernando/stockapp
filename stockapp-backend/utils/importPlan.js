// utils/importPlan.js
// Works out what a CSV file would change, without touching the database.
// The preview shows this plan, and the real import saves this same plan,
// so what you see in the preview is what you get.
const mongoose = require('mongoose');
const Customer = require('../models/Customer');
const InventoryItem = require('../models/InventoryItem');
const { addDays } = require('./businessDate');
const { round2, refreshStatus } = require('./billing');
const { problem, text, sameName, code, phone, amount, whole, day, place } = require('./importValues');

const newId = () => new mongoose.Types.ObjectId();
const rowsText = (rows) => (rows.length === 1 ? `row ${rows[0].line}` : `rows ${rows.map((row) => row.line).join(', ')}`);

// Uses the same rules as the normal forms, so an import cannot save something a form would refuse.
const checkModel = (Model, values) => {
  const error = new Model(values).validateSync();
  if (error) throw problem(Object.values(error.errors)[0].message);
};

// Runs work and turns a row problem into a message. Real bugs still crash loudly.
const attempt = (work) => {
  try {
    return { value: work() };
  } catch (error) {
    if (!error.isRowProblem) throw error;
    return { message: error.message };
  }
};

const oneValue = (rows, read, label) => {
  const values = rows.map(read).filter((value) => value !== undefined && value !== '');
  const different = new Set(values.map((value) => (value instanceof Date ? value.getTime() : value)));
  if (different.size > 1) throw problem(`This bill has more than one ${label} (${rowsText(rows)})`);
  return values[0];
};

// ---------- Stock kept in memory while the plan is made ----------

const stockBook = (records) => {
  const book = new Map();
  const keyOf = (name, location) => `${sameName(name)}|${location}`;
  const add = (record) => {
    const key = keyOf(record.name, record.location);
    book.set(key, [...(book.get(key) || []), record]);
    const nameKey = sameName(record.name);
    byName.set(nameKey, [...(byName.get(nameKey) || []), record]);
  };
  const byName = new Map();
  records.forEach((record) => add({ ...record, was: { ...record } }));
  return {
    at: (name, location) => book.get(keyOf(name, location)) || [],
    named: (name) => byName.get(sameName(name)) || [],
    add,
    changes: () => {
      const create = [];
      const update = [];
      const FIELDS = ['price', 'mrp', 'costPrice', 'quantity'];
      [...byName.values()].flat().forEach((record) => {
        const counts = { cases: Math.floor(record.quantity / record.piecesPerCase), pieces: record.quantity % record.piecesPerCase };
        const { was, ...rest } = record;
        if (!was) { create.push({ ...rest, ...counts }); return; }
        const changed = Object.fromEntries(FIELDS.filter((field) => record[field] !== was[field]).map((field) => [field, record[field]]));
        if (Object.keys(changed).length === 0) return;
        update.push({ _id: record._id, set: { ...changed, ...('quantity' in changed && counts) } });
      });
      return { create, update };
    },
  };
};

// Pieces from either "cases + pieces" or one "total pieces" column.
const readPieces = (row, piecesPerCase) => {
  const cases = whole(row.cases, 'Cases');
  const pieces = whole(row.pieces, 'Pieces');
  const total = whole(row.quantity, 'Total pieces');
  if (cases === undefined && pieces === undefined) return total;
  const counted = (cases || 0) * piecesPerCase + (pieces || 0);
  if (total !== undefined && total !== counted) throw problem(`Cases and pieces make ${counted}, but total pieces says ${total}`);
  return counted;
};

const checkPack = (given, record) => {
  if (given !== undefined && given !== record.piecesPerCase) {
    throw problem(`StockApp has ${record.piecesPerCase} pieces per case for ${record.name}, but the file says ${given}`);
  }
};

// ---------- Stock items ----------
// mode "set": the file is a stock count, so it replaces the count.
// mode "add": the file is extra stock, so it is added on top.
// mode "details": only prices change, counts stay the same.
const planStock = (rows, options, state) => {
  const book = stockBook(state.items);
  const mode = ['set', 'add', 'details'].includes(options.stockMode) ? options.stockMode : 'set';
  const countedAt = new Map();
  const pricedAt = new Map();
  let piecesIn = 0;

  const results = rows.map((row) => {
    const { value, message } = attempt(() => {
      const name = text(row.name);
      if (!name) throw problem('No item name');
      const location = place(row.location, options.location);
      const piecesPerCase = whole(row.piecesPerCase, 'Pieces per case');
      const details = { price: amount(row.price, 'Selling price'), mrp: amount(row.mrp, 'MRP'), costPrice: amount(row.costPrice, 'Cost') };

      const here = book.at(name, location);
      const everywhere = book.named(name);
      const known = here[0] || everywhere[0];
      if (known) checkPack(piecesPerCase, known);
      if (!known && !piecesPerCase) throw problem('New item: enter pieces per case');
      if (!known && details.price === undefined) throw problem('New item: enter the selling price');
      if (here.length > 1 && mode === 'set') throw problem(`${name} is listed twice at this location in StockApp. Correct the count on its item page`);

      const spot = `${sameName(name)}|${location}`;
      if (mode === 'set' && countedAt.has(spot)) throw problem(`Same item and location as row ${countedAt.get(spot)}`);

      // A price belongs to the item, not the shelf, so one file cannot give it two prices.
      const priceKey = sameName(name);
      const earlier = pricedAt.get(priceKey) || {};
      Object.entries(details).forEach(([field, price]) => {
        if (price !== undefined && earlier[field] && earlier[field].price !== price) {
          throw problem(`Row ${earlier[field].line} gives a different ${{ price: 'selling price', mrp: 'MRP', costPrice: 'cost' }[field]} for ${name}`);
        }
      });

      const pieces = readPieces(row, known?.piecesPerCase || piecesPerCase);
      const before = here[0]?.quantity || 0;
      const quantity = mode === 'details' || pieces === undefined ? before : mode === 'add' ? before + pieces : pieces;
      const base = known || {};
      const record = here[0] || {
        _id: newId(), name: known?.name || name, location, piecesPerCase: known?.piecesPerCase || piecesPerCase,
        price: details.price ?? base.price, mrp: details.mrp ?? base.mrp, costPrice: details.costPrice ?? base.costPrice, quantity: 0,
      };
      if (!here[0]) checkModel(InventoryItem, { ...record, quantity });
      if (mode === 'details' && !here[0]) throw problem(`${name} is not in stock at this location, so there is no price to update`);

      // Everything is fine from here on, so now it is safe to change things.
      countedAt.set(spot, row.line);
      pricedAt.set(priceKey, { ...earlier, ...Object.fromEntries(Object.entries(details).filter(([, price]) => price !== undefined).map(([field, price]) => [field, { price, line: row.line }])) });
      if (!here[0]) book.add(record);
      let changed = !here[0] || quantity !== before;
      book.named(name).forEach((other) => {
        Object.entries(details).forEach(([field, price]) => {
          if (price !== undefined && other[field] !== price) { other[field] = price; changed = true; }
        });
      });
      record.quantity = quantity;
      piecesIn += quantity - before;
      return { status: !here[0] ? 'new' : changed ? 'update' : 'same', message: here[0] && quantity !== before ? `Count ${before} to ${quantity}` : '' };
    });
    return message ? { line: row.line, status: 'error', message } : { line: row.line, ...value };
  });
  return { results, stock: book.changes(), facts: [{ label: 'Change in pieces', value: piecesIn, signed: true }] };
};

// ---------- Customers ----------

const customerBook = (records) => {
  const byName = new Map();
  const byOutlet = new Map();
  const add = (customer) => {
    const name = sameName(customer.name);
    byName.set(name, [...(byName.get(name) || []), customer]);
    if (customer.outletId) byOutlet.set(sameName(customer.outletId), customer);
  };
  records.forEach((customer) => add({ ...customer }));
  return {
    add,
    // The outlet ID wins, because two shops can share a name.
    find: (name, outletId) => {
      if (outletId && byOutlet.has(sameName(outletId))) return byOutlet.get(sameName(outletId));
      const matches = (byName.get(sameName(name)) || []).filter((customer) => !outletId || !customer.outletId);
      if (matches.length > 1) throw problem(`You have ${matches.length} customers called ${text(name)}. Add the outlet ID so the right one is used`);
      return matches[0];
    },
  };
};

const readType = (value, label = 'Usually pays by') => {
  const cell = sameName(value);
  if (!cell) return undefined;
  if (['cash', 'credit'].includes(cell)) return cell;
  throw problem(`${label} must be cash or credit, not "${text(value)}"`);
};

const planCustomers = (rows, options, state) => {
  const book = customerBook(state.customers);
  const emails = new Map(state.customers.filter((c) => c.email).map((c) => [c.email, String(c._id)]));
  const seen = new Map();
  const create = [];
  const update = [];

  const results = rows.map((row) => {
    const { value, message } = attempt(() => {
      const name = text(row.name);
      if (!name) throw problem('No customer name');
      const given = {
        name,
        phone: phone(row.phone),
        email: text(row.email).toLowerCase(),
        address: text(row.address),
        outletId: code(row.outletId, 'outlet ID'),
        customerType: readType(row.customerType),
        creditDays: whole(row.creditDays, 'Credit days'),
      };
      // An empty cell means "not given". It never wipes out what is already saved.
      Object.keys(given).forEach((field) => { if (given[field] === undefined || given[field] === '') delete given[field]; });

      const found = book.find(name, given.outletId);
      if (found && seen.has(String(found._id))) throw problem(`Same customer as row ${seen.get(String(found._id))}`);
      if (given.email && emails.has(given.email) && emails.get(given.email) !== String(found?._id)) throw problem(`Another customer already has the email ${given.email}`);
      const customer = found ? { ...found, ...given } : { _id: newId(), customerType: 'cash', creditDays: 21, ...given };
      checkModel(Customer, customer);

      seen.set(String(customer._id), row.line);
      if (given.email) emails.set(given.email, String(customer._id));
      if (!found) {
        create.push(customer);
        book.add(customer);
        return { status: 'new', message: '' };
      }
      const changed = Object.keys(given).filter((field) => given[field] !== found[field]);
      if (changed.length === 0) return { status: 'same', message: '' };
      update.push({ _id: found._id, set: Object.fromEntries(changed.map((field) => [field, given[field]])) });
      return { status: 'update', message: '' };
    });
    return message ? { line: row.line, status: 'error', message } : { line: row.line, ...value };
  });
  return { results, customers: { create, update }, facts: [] };
};

// ---------- Things that span many rows: bills and company orders ----------

const groupRows = (rows, keyOf) => {
  const groups = new Map();
  rows.forEach((row) => {
    const key = keyOf(row);
    groups.set(key, [...(groups.get(key) || []), row]);
  });
  return [...groups.values()];
};

// A bill is saved whole or not at all, so one bad row holds back every row of that bill.
const planGroups = (groups, handle) => {
  const results = [];
  groups.forEach((group) => {
    let badLine = null;
    const forRow = (row, work) => {
      try {
        return work();
      } catch (error) {
        badLine = badLine ?? row.line;
        throw error;
      }
    };
    const { value, message } = attempt(() => handle(group, forRow));
    group.forEach((row) => {
      if (!message) results.push({ line: row.line, ...value });
      else if (badLine === null || badLine === row.line) results.push({ line: row.line, status: 'error', message });
      else results.push({ line: row.line, status: 'error', message: `Held back because of row ${badLine} on the same bill` });
    });
  });
  return results.sort((a, b) => a.line - b.line);
};

const billCustomer = (book, rows, options, customerType) => {
  const name = oneValue(rows, (row) => text(row.customer), 'customer');
  const outletId = oneValue(rows, (row) => code(row.outletId, 'outlet ID'), 'outlet ID');
  if (!name && !outletId) throw problem('No customer');
  const found = book.find(name, outletId);
  if (found) return { customer: found, isNew: false };
  if (!options.createCustomers || !name) throw problem(`Customer "${name || outletId}" is not in StockApp`);
  const customer = { _id: newId(), name, customerType, creditDays: 21, ...(outletId && { outletId }) };
  checkModel(Customer, customer);
  return { customer, isNew: true };
};

const alreadyEntered = (state, billNumber, agency) =>
  state.bills.some((bill) => bill.billNumber === billNumber && (!agency || bill.agency === agency));

const pastDay = (value, label, options, state) => {
  const date = day(value, label, options.dateOrder);
  if (date && date > state.today) throw problem(`${label} ${date.toISOString().slice(0, 10)} is in the future`);
  return date;
};

const planSales = (rows, options, state) => {
  const stock = stockBook(state.items);
  const customers = customerBook(state.customers);
  const cheques = new Set(state.cheques);
  const createCustomers = [];
  const sales = [];
  const payments = [];
  let total = 0;
  let piecesOut = 0;

  const agencyOf = (row) => sameName(row.agency);
  const groups = groupRows(rows, (row) => (text(row.billNumber) ? `${agencyOf(row)}|${text(row.billNumber)}` : `row ${row.line}`));
  const results = planGroups(groups, (group, forRow) => {
    const billNumber = code(group[0].billNumber, 'bill number');
    if (!billNumber) throw problem('No bill number');
    const agency = agencyOf(group[0]);
    if (alreadyEntered(state, billNumber, agency)) return { status: 'skip', message: `Bill ${billNumber} is already in StockApp` };

    const billDate = oneValue(group, (row) => forRow(row, () => pastDay(row.billDate, 'Bill date', options, state)), 'date');
    if (!billDate) throw problem('No bill date');
    const givenMethod = oneValue(group, (row) => sameName(row.paymentMethod), 'payment method');
    if (givenMethod && !['cash', 'credit', 'cheque'].includes(givenMethod)) throw problem(`Payment must be cash, credit or cheque, not "${givenMethod}"`);
    const { customer, isNew } = billCustomer(customers, group, options, givenMethod === 'credit' ? 'credit' : 'cash');
    const paymentMethod = givenMethod || (customer.customerType === 'credit' ? 'credit' : 'cash');

    const taken = new Map(); // Pieces this bill takes from each stock record
    const items = group.map((row) => forRow(row, () => {
      const name = text(row.item);
      if (!name) throw problem('No item name');
      const known = stock.named(name)[0];
      if (!known) throw problem(`"${name}" is not in your stock list. Import it as a stock item first`);
      checkPack(whole(row.piecesPerCase, 'Pieces per case'), known);
      const quantity = readPieces(row, known.piecesPerCase);
      if (!quantity) throw problem(`${known.name}: enter how many were sold`);
      const location = place(row.location, options.location);
      const left = (record) => record.quantity - (taken.get(record) || 0);
      const here = stock.at(name, location);
      const record = here.find((candidate) => left(candidate) >= quantity) || here[0];
      if (options.takeStock) {
        const have = record ? left(record) : 0;
        if (have < quantity) throw problem(`Not enough ${known.name} at this location: ${have} pieces left, ${quantity} sold`);
        taken.set(record, (taken.get(record) || 0) + quantity);
      }
      const source = record || known;
      return {
        itemId: source._id,
        name: source.name,
        quantity,
        cases: Math.floor(quantity / source.piecesPerCase),
        pieces: quantity % source.piecesPerCase,
        piecesPerCase: source.piecesPerCase,
        mrp: amount(row.mrp, 'MRP') ?? source.mrp,
        priceAtSale: amount(row.rate, 'Rate') ?? source.price,
        locationTakenFrom: location,
      };
    }));

    const subtotal = round2(items.reduce((sum, item) => sum + item.priceAtSale * item.quantity, 0));
    const discountAmount = oneValue(group, (row) => forRow(row, () => amount(row.discount, 'Discount')), 'discount') || 0;
    if (discountAmount > subtotal) throw problem(`Discount ${discountAmount} is more than the bill total ${subtotal}`);
    const totalAmount = round2(subtotal - discountAmount);

    const sale = {
      _id: newId(), customer: customer._id, items, totalAmount, discountAmount, discountPercentage: 0, paymentMethod,
      billNumber, billDate, ...(agency && { agency }),
      amountPaid: paymentMethod === 'cash' ? totalAmount : 0,
      pendingChequeAmount: paymentMethod === 'cheque' ? totalAmount : 0,
      balanceDue: paymentMethod === 'credit' ? totalAmount : 0,
    };
    if (paymentMethod === 'credit') {
      sale.dueDate = oneValue(group, (row) => forRow(row, () => day(row.dueDate, 'Due date', options.dateOrder)), 'due date') || addDays(billDate, customer.creditDays ?? 21);
    }
    if (paymentMethod === 'cheque') {
      const chequeNumber = oneValue(group, (row) => forRow(row, () => code(row.chequeNumber, 'cheque number')), 'cheque number');
      const bankName = oneValue(group, (row) => text(row.bankName), 'bank');
      const chequeDate = oneValue(group, (row) => forRow(row, () => day(row.chequeDate, 'Cheque date', options.dateOrder)), 'cheque date');
      if (!chequeNumber || !bankName || !chequeDate) throw problem('A cheque bill needs the cheque number, bank and cheque date');
      if (totalAmount <= 0) throw problem('A cheque bill must be more than zero');
      if (cheques.has(`${bankName}|${chequeNumber}`)) throw problem(`Cheque ${chequeNumber} from ${bankName} is already recorded`);
      cheques.add(`${bankName}|${chequeNumber}`);
      sale.dueDate = chequeDate;
      payments.push({
        customer: customer._id, method: 'cheque', amount: totalAmount, allocations: [{ sale: sale._id, amount: totalAmount }],
        chequeNumber, bankName, chequeDate, chequeStatus: 'pending',
      });
    }
    refreshStatus(sale);

    taken.forEach((quantity, record) => { record.quantity -= quantity; piecesOut += quantity; });
    if (isNew) { customers.add(customer); createCustomers.push(customer); }
    sales.push(sale);
    total += totalAmount;
    return { status: 'new', message: isNew ? `Adds customer ${customer.name}` : '' };
  });

  return {
    results, stock: stock.changes(), customers: { create: createCustomers, update: [] }, sales, payments,
    facts: [
      { label: 'Bills', value: sales.length },
      { label: 'Total value', value: round2(total), money: true },
      { label: 'Pieces taken out of stock', value: piecesOut },
      ...(createCustomers.length ? [{ label: 'New customers', value: createCustomers.length }] : []),
    ],
  };
};

// ---------- Company orders (stock coming in) ----------

const planRestocks = (rows, options, state) => {
  const stock = stockBook(state.items);
  const restocks = [];
  let total = 0;
  let piecesIn = 0;

  // One order can fill two stores, so each location becomes its own restock.
  const placeKey = (row) => attempt(() => place(row.location, options.location)).value || '';
  const groups = groupRows(rows, (row) => [sameName(row.supplierName), text(row.billNumber) || text(row.billDate), placeKey(row)].join('|'));
  const results = planGroups(groups, (group, forRow) => {
    const supplierName = text(group[0].supplierName);
    if (!supplierName) throw problem('No company name');
    const billNumber = code(group[0].billNumber, 'order number');
    if (billNumber && state.orders.some((order) => order.billNumber === billNumber && sameName(order.supplierName) === sameName(supplierName))) {
      return { status: 'skip', message: `Order ${billNumber} from ${supplierName} is already in StockApp` };
    }
    const billDate = oneValue(group, (row) => forRow(row, () => pastDay(row.billDate, 'Date', options, state)), 'date');
    const location = forRow(group[0], () => place(group[0].location, options.location));

    // Read every row first. Nothing changes until the whole order is good.
    const fresh = new Map();
    const lines = group.map((row) => forRow(row, () => {
      const name = text(row.item);
      if (!name) throw problem('No item name');
      const piecesPerCase = whole(row.piecesPerCase, 'Pieces per case');
      const costPrice = amount(row.costPrice, 'Cost') || 0;
      const mrp = amount(row.mrp, 'MRP');
      const sellingPrice = amount(row.price, 'Selling price');
      let record = stock.at(name, location)[0] || fresh.get(sameName(name));
      const known = record || stock.named(name)[0];
      if (known) checkPack(piecesPerCase, known);
      if (!known && !piecesPerCase) throw problem(`${name} is new: enter pieces per case`);
      if (!record) {
        record = {
          _id: newId(), name: known?.name || name, location, piecesPerCase: known?.piecesPerCase || piecesPerCase,
          price: known?.price ?? sellingPrice ?? costPrice, mrp: known?.mrp, costPrice: known?.costPrice, quantity: 0,
        };
        checkModel(InventoryItem, record);
        fresh.set(sameName(name), record);
      }
      const quantity = readPieces(row, record.piecesPerCase);
      if (!quantity) throw problem(`${record.name}: enter how many came in`);
      return { record, quantity, costPrice, mrp };
    }));

    fresh.forEach((record) => stock.add(record));
    const items = lines.map(({ record, quantity, costPrice, mrp }) => {
      record.quantity += quantity;
      if (mrp !== undefined) record.mrp = mrp;
      if (costPrice > 0) record.costPrice = costPrice;
      piecesIn += quantity;
      return {
        itemId: record._id, name: record.name, mrp: record.mrp, costPrice, quantity,
        cases: Math.floor(quantity / record.piecesPerCase), pieces: quantity % record.piecesPerCase, piecesPerCase: record.piecesPerCase, free: costPrice === 0,
      };
    });
    const totalAmount = round2(items.reduce((sum, item) => sum + item.quantity * item.costPrice, 0));
    restocks.push({ _id: newId(), supplierName, ...(billNumber && { billNumber }), ...(billDate && { billDate }), location, items, totalAmount });
    total += totalAmount;
    return { status: 'new', message: '' };
  });

  return {
    results, stock: stock.changes(), restocks,
    facts: [
      { label: 'Orders', value: restocks.length },
      { label: 'Total cost', value: round2(total), money: true },
      { label: 'Pieces added to stock', value: piecesIn },
    ],
  };
};

// ---------- Old unpaid bills, for when you first move to StockApp ----------

const planOpenBills = (rows, options, state) => {
  const customers = customerBook(state.customers);
  const createCustomers = [];
  const sales = [];
  const seen = new Map();
  let owed = 0;

  const results = planGroups(rows.map((row) => [row]), (group) => {
    const [row] = group;
    const billNumber = code(row.billNumber, 'bill number');
    if (!billNumber) throw problem('No bill number');
    if (alreadyEntered(state, billNumber)) return { status: 'skip', message: `Bill ${billNumber} is already in StockApp` };
    if (seen.has(billNumber)) throw problem(`Same bill number as row ${seen.get(billNumber)}`);
    const billDate = pastDay(row.billDate, 'Bill date', options, state);
    if (!billDate) throw problem('No bill date');
    const totalAmount = amount(row.total, 'Bill total');
    if (!totalAmount) throw problem('No bill total');
    const paid = amount(row.paid, 'Paid so far') || 0;
    if (paid > totalAmount) throw problem(`Paid ${paid} is more than the bill total ${totalAmount}`);
    if (paid === totalAmount) return { status: 'skip', message: 'Already fully paid' };
    const { customer, isNew } = billCustomer(customers, group, options, 'credit');
    const sale = {
      _id: newId(), customer: customer._id, items: [], totalAmount, discountAmount: 0, discountPercentage: 0, paymentMethod: 'credit',
      billNumber, billDate, dueDate: day(row.dueDate, 'Due date', options.dateOrder) || addDays(billDate, customer.creditDays ?? 21),
      amountPaid: paid, pendingChequeAmount: 0, balanceDue: totalAmount - paid,
    };
    refreshStatus(sale);
    seen.set(billNumber, row.line);
    if (isNew) { customers.add(customer); createCustomers.push(customer); }
    sales.push(sale);
    owed += sale.balanceDue;
    return { status: 'new', message: isNew ? `Adds customer ${customer.name}` : '' };
  });

  return {
    results, customers: { create: createCustomers, update: [] }, sales,
    facts: [
      { label: 'Bills', value: sales.length },
      { label: 'Still to collect', value: round2(owed), money: true },
      ...(createCustomers.length ? [{ label: 'New customers', value: createCustomers.length }] : []),
    ],
  };
};

const PLANS = { stock: planStock, customers: planCustomers, sales: planSales, restocks: planRestocks, openbills: planOpenBills };

const makePlan = (type, rows, options, state) => {
  const plan = PLANS[type](rows, options, state);
  const count = (...statuses) => plan.results.filter((row) => statuses.includes(row.status)).length;
  return { ...plan, summary: { rows: rows.length, added: count('new'), updated: count('update'), skipped: count('same', 'skip'), failed: count('error') } };
};

module.exports = { makePlan, TYPES: Object.keys(PLANS) };
