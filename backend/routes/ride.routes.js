const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth.middleware');
const { requireCompany } = require('../middleware/company.middleware');
const rideController = require('../controllers/ride.controller');

router.use(protect);
router.use(requireCompany);

router.get('/:id/ride', rideController.downloadRide);
router.get('/:id/xml', rideController.downloadXml);

module.exports = router;