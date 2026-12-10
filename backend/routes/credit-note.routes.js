const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth.middleware');
const { requireCompany } = require('../middleware/company.middleware');
const controller = require('../controllers/credit-note.controller');

router.use(protect);
router.use(requireCompany);

router.post('/', controller.create);
router.get('/', controller.list);
router.get('/:id', controller.getOne);
router.post('/:id/emit', controller.emitToSri);
router.delete('/:id', controller.remove);

module.exports = router;