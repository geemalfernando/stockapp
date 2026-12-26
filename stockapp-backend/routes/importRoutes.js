// routes/importRoutes.js
const express = require('express');
const { getImports, previewImport, runImport } = require('../controllers/importController');

const router = express.Router();

router.get('/', getImports);
router.post('/preview', previewImport);
router.post('/', runImport);

module.exports = router;
