const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth.middleware');
const { requireCompany } = require('../middleware/company.middleware');
const facturaController = require('../controllers/factura.controller');

router.use(protect);
router.use(requireCompany);

router.post('/emitir', facturaController.emitir);
router.post('/retencion/:id', facturaController.emitirRetencionSRI);

module.exports = router;