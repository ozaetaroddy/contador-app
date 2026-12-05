const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth.middleware');
const facturaController = require('../controllers/factura.controller');

router.use(protect);
router.post('/emitir', facturaController.emitir);

module.exports = router;