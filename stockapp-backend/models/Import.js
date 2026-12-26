// models/Import.js
// One row for every CSV file that was imported, so you can see what came in and when.
const mongoose = require('mongoose');

const ImportSchema = new mongoose.Schema({
  type: { type: String, enum: ['stock', 'customers', 'sales', 'restocks', 'openbills'], required: true },
  fileName: { type: String, trim: true, maxlength: 200 },
  hash: { type: String, required: true }, // Fingerprint of the rows, to notice the same file twice
  repeat: { type: Boolean, default: false }, // Imported again on purpose
  rows: { type: Number, default: 0 },
  added: { type: Number, default: 0 },
  updated: { type: Number, default: 0 },
  skipped: { type: Number, default: 0 },
  failed: { type: Number, default: 0 },
}, {
  timestamps: true
});

// Stops a double click or a second tab from importing the same file twice.
ImportSchema.index({ hash: 1 }, { unique: true, partialFilterExpression: { repeat: false } });
ImportSchema.index({ createdAt: -1 });

module.exports = mongoose.model('Import', ImportSchema);
