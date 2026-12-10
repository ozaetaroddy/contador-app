const express = require('express');
const router = express.Router();
const multer = require('multer');
const { protect } = require('../middleware/auth.middleware');
const { requireCompany } = require('../middleware/company.middleware');
const BankMovement = require('../models/BankMovement');
const Invoice = require('../models/Invoice');

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024 } });

router.use(protect);
router.use(requireCompany);

// ── Importar CSV ──
router.post('/import-csv', upload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ message: 'No se subió archivo' });
    const content = req.file.buffer.toString('utf-8');
    const lines = content.split(/\r?\n/).filter(Boolean);

    const movements = [];
    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split(/[,;]/);
      if (cols.length < 4) continue;
      const [date, description, amount, reference] = cols;
      const num = Number(amount.replace(/[^\d.-]/g, ''));
      if (isNaN(num)) continue;
      movements.push({
        company: req.company._id,
        date: new Date(date),
        description: (description || '').trim(),
        amount: Math.abs(num),
        type: num >= 0 ? 'credit' : 'debit',
        reference: (reference || '').trim(),
        source: 'csv',
      });
    }

    if (movements.length === 0) {
      return res.status(400).json({ message: 'No se encontraron movimientos válidos en el CSV' });
    }

    await BankMovement.insertMany(movements);
    res.status(201).json({ message: `${movements.length} movimientos importados`, count: movements.length });
  } catch (error) { next(error); }
});

// ── Listar ──
router.get('/', async (req, res, next) => {
  try {
    const { reconciled, page = 1, limit = 100 } = req.query;
    const filter = { company: req.company._id };
    if (reconciled !== undefined) filter.reconciled = reconciled === 'true';
    const data = await BankMovement.find(filter)
      .populate('matchedInvoice', 'number total')
      .sort({ date: -1 })
      .skip((page - 1) * limit)
      .limit(parseInt(limit));
    const total = await BankMovement.countDocuments(filter);
    res.json({ data, total });
  } catch (error) { next(error); }
});

// ── Conciliar con factura ──
router.post('/:id/match', async (req, res, next) => {
  try {
    const { invoiceId } = req.body;
    const mov = await BankMovement.findOne({ _id: req.params.id, company: req.company._id });
    if (!mov) return res.status(404).json({ message: 'Movimiento no encontrado' });
    const inv = await Invoice.findOne({ _id: invoiceId, company: req.company._id });
    if (!inv) return res.status(404).json({ message: 'Factura no encontrada' });
    mov.reconciled = true;
    mov.matchedInvoice = inv._id;
    await mov.save();
    res.json(mov);
  } catch (error) { next(error); }
});

// ── Desmarcar ──
router.post('/:id/unmatch', async (req, res, next) => {
  try {
    const mov = await BankMovement.findOne({ _id: req.params.id, company: req.company._id });
    if (!mov) return res.status(404).json({ message: 'Movimiento no encontrado' });
    mov.reconciled = false;
    mov.matchedInvoice = null;
    await mov.save();
    res.json(mov);
  } catch (error) { next(error); }
});

module.exports = router;