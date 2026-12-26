// routes/inventoryRoutes.js
const express = require('express');
const {
  transferInventory,
  transferMany,
  getInventoryByLocation,
  getAllInventory,
  getLocations
} = require('../controllers/inventoryController');


const router = express.Router();

// Users need access to locations and viewing inventory for sales
router.get('/locations', getLocations);
router.get('/', getAllInventory);
router.get('/:location', getInventoryByLocation);

// Only admins can transfer inventory
router.post('/transfer', transferInventory);
router.post('/transfer-many', transferMany);

module.exports = router;