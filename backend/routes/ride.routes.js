// routes/ride.routes.js
const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth.middleware');
const rideController = require('../controllers/ride.controller');

router.use(protect);
router.get('/:id/ride', rideController.generarRide);

module.exports = router;