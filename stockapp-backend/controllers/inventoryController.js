// controllers/inventoryController.js
const InventoryItem = require('../models/InventoryItem');
const mongoose = require('mongoose');


// Get list of valid locations from schema enum
exports.getLocations = async (req, res, next) => {
    try {
        const locations = InventoryItem.schema.path('location').enumValues;
        res.status(200).json({ success: true, data: locations });
    } catch (error) {
        next(error);
    }
};

// Get inventory for a specific location
exports.getInventoryByLocation = async (req, res, next) => {
  try {
    const { location } = req.params;
    if (!location) {
        const error = new Error('Location parameter is required.'); error.statusCode = 400; return next(error);
    }
    // Ensure location is valid using the enum values
    const validLocations = InventoryItem.schema.path('location').enumValues;
    if (!validLocations.includes(location)) {
        const error = new Error(`Invalid location provided. Valid locations are: ${validLocations.join(', ')}`);
        error.statusCode = 400;
        return next(error);
    }

    const items = await InventoryItem.find({ location: location });
    res.status(200).json({ success: true, count: items.length, data: items });
  } catch (error) {
    next(error);
  }
};

// Get all inventory items (across all locations)
exports.getAllInventory = async (req, res, next) => {
    try {
        const items = await InventoryItem.find();
        res.status(200).json({ success: true, count: items.length, data: items });
      } catch (error) {
        next(error);
      }
};

// Add item to stock (can specify location)
// NOTE: This logic is usually handled by adminController.addInventoryItem in the previous examples.
// If you intend to use this controller for adding items, ensure it's consistent.
// For now, assuming addInventoryItem in adminController handles it with location.
// If you want a separate "add item" flow for inventory management, this is where it belongs.
// Example:
/*
exports.addItemToStock = async (req, res, next) => {
  try {
    const { name, price, quantity, location } = req.body;
    // ... validation ...
    const newItem = await InventoryItem.create({ name, price, quantity, location });
    res.status(201).json({ success: true, data: newItem });
  } catch (error) { // ... error handling ... }
};
*/


const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });

// quantity, cases and pieces must always change together. The model works quantity out
// again from cases and pieces on save, so changing only quantity gets undone.
const setQuantity = (record, quantity) => {
  record.quantity = quantity;
  record.cases = Math.floor(quantity / record.piecesPerCase);
  record.pieces = quantity % record.piecesPerCase;
};

const checkLocations = (fromLocation, toLocation) => {
  const valid = InventoryItem.schema.path('location').enumValues;
  if (!valid.includes(fromLocation) || !valid.includes(toLocation)) {
    throw fail(`Invalid location provided. Valid locations are: ${valid.join(', ')}`);
  }
  if (fromLocation === toLocation) throw fail('Source and destination locations cannot be the same.');
};

// Takes pieces off one location and puts the same pieces on the other one.
const moveStock = async ({ itemId, fromLocation, toLocation, quantity }, session) => {
  if (!mongoose.isValidObjectId(itemId)) throw fail('Item not found.', 404);
  if (!Number.isInteger(quantity) || quantity < 1) throw fail('Enter a whole number of pieces, at least 1.');

  const source = await InventoryItem.findOne({ _id: itemId, location: fromLocation }).session(session);
  if (!source) throw fail(`Item not found at source location "${fromLocation}".`, 404);
  if (source.quantity < quantity) {
    throw fail(`Insufficient stock at "${fromLocation}" for item "${source.name}". Available: ${source.quantity}, Requested: ${quantity}`);
  }

  let destination = await InventoryItem.findOne({ name: source.name, location: toLocation }).session(session);
  if (destination && destination.piecesPerCase !== source.piecesPerCase) {
    throw fail(`Cannot transfer item "${source.name}" because pieces per case does not match at destination.`);
  }
  if (!destination) {
    destination = new InventoryItem({
      name: source.name,
      price: source.price,
      mrp: source.mrp,
      costPrice: source.costPrice,
      quantity: 0,
      cases: 0,
      pieces: 0,
      piecesPerCase: source.piecesPerCase,
      location: toLocation,
    });
  }

  setQuantity(source, source.quantity - quantity);
  setQuantity(destination, destination.quantity + quantity);
  await source.save({ session });
  await destination.save({ session });
  return { source, destination };
};

// Move one item between locations
exports.transferInventory = async (req, res, next) => {
  const session = await mongoose.startSession();
  try {
    const { itemId, fromLocation, toLocation, quantity } = req.body;
    if (!itemId || !fromLocation || !toLocation || quantity === undefined) {
      throw fail('Missing required fields: itemId, fromLocation, toLocation, quantity.');
    }
    checkLocations(fromLocation, toLocation);
    let moved;
    await session.withTransaction(async () => {
      moved = await moveStock({ itemId, fromLocation, toLocation, quantity }, session);
    });
    res.status(200).json({
      success: true,
      message: 'Inventory transferred successfully',
      data: {
        itemId,
        fromLocation: { location: fromLocation, quantity: moved.source.quantity },
        toLocation: { location: toLocation, quantity: moved.destination.quantity },
      },
    });
  } catch (error) {
    next(error);
  } finally {
    session.endSession();
  }
};

// Move many items in one go, like loading a lorry in the morning.
// If one line fails, nothing moves at all.
exports.transferMany = async (req, res, next) => {
  const session = await mongoose.startSession();
  try {
    const { fromLocation, toLocation, lines } = req.body;
    checkLocations(fromLocation, toLocation);
    if (!Array.isArray(lines) || lines.length === 0) throw fail('Add at least one item to move.');
    if (new Set(lines.map((line) => String(line.itemId))).size !== lines.length) throw fail('Each item can only be listed once.');
    let pieces = 0;
    await session.withTransaction(async () => {
      pieces = 0;
      for (const line of lines) {
        await moveStock({ itemId: line.itemId, fromLocation, toLocation, quantity: line.quantity }, session);
        pieces += line.quantity;
      }
    });
    res.status(200).json({ success: true, data: { items: lines.length, pieces } });
  } catch (error) {
    next(error);
  } finally {
    session.endSession();
  }
};
