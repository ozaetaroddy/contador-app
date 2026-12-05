const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth.middleware');
const Invoice = require('../models/Invoice');

router.use(protect);

router.get('/stats', async (req, res, next) => {
  try {
    const userId = req.user._id;
    const [purchases, sales] = await Promise.all([
      Invoice.aggregate([
        { $match: { user: userId, type: 'purchase' } },
        { $group: { _id: null, total: { $sum: '$total' } } }
      ]),
      Invoice.aggregate([
        { $match: { user: userId, type: 'sale' } },
        { $group: { _id: null, total: { $sum: '$total' } } }
      ])
    ]);

    const totalPurchases = purchases[0]?.total || 0;
    const totalSales = sales[0]?.total || 0;
    const balance = totalSales - totalPurchases;

    res.json({ totalPurchases, totalSales, balance });
  } catch (error) {
    next(error);
  }
});

module.exports = router;