const express = require('express');
const router = express.Router();
const Joi = require('joi');
const { protect } = require('../middleware/auth.middleware');
const { requireCompany } = require('../middleware/company.middleware');
const JournalEntry = require('../models/JournalEntry');
const Account = require('../models/Account');
const Sequence = require('../models/Sequence');

router.use(protect);
router.use(requireCompany);

const entrySchema = Joi.object({
  date: Joi.date().required(),
  description: Joi.string().required(),
  reference: Joi.string().allow('').optional(),
  lines: Joi.array().items(Joi.object({
    account: Joi.string().required(),
    debit: Joi.number().min(0).default(0),
    credit: Joi.number().min(0).default(0),
  })).min(2).required(),
});

router.post('/', async (req, res, next) => {
  try {
    const { error } = entrySchema.validate(req.body);
    if (error) return res.status(400).json({ message: error.details[0].message });

    const totalDebit = req.body.lines.reduce((s, l) => s + (l.debit || 0), 0);
    const totalCredit = req.body.lines.reduce((s, l) => s + (l.credit || 0), 0);

    if (Math.abs(totalDebit - totalCredit) > 0.01) {
      return res.status(400).json({ message: 'El asiento no está balanceado (débito ≠ crédito)' });
    }

    // Obtener cuentas para denormalizar
    const accountIds = req.body.lines.map(l => l.account);
    const accounts = await Account.find({ _id: { $in: accountIds }, company: req.company._id });
    const accMap = Object.fromEntries(accounts.map(a => [a._id.toString(), a]));

    const lines = req.body.lines.map(l => ({
      ...l,
      accountCode: accMap[l.account]?.code,
      accountName: accMap[l.account]?.name,
    }));

    const seq = await Sequence.findOneAndUpdate(
      { company: req.company._id, documentType: 'ASIENTO' },
      { $inc: { value: 1 } },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    );
    const number = `AST-${seq.value.toString().padStart(6, '0')}`;

    const entry = await JournalEntry.create({
      ...req.body,
      company: req.company._id,
      number,
      lines,
      totalDebit, totalCredit,
    });
    res.status(201).json(entry);
  } catch (error) { next(error); }
});

router.get('/', async (req, res, next) => {
  try {
    const { from, to, page = 1, limit = 50 } = req.query;
    const filter = { company: req.company._id };
    if (from || to) {
      filter.date = {};
      if (from) filter.date.$gte = new Date(from);
      if (to) filter.date.$lte = new Date(to);
    }
    const data = await JournalEntry.find(filter).sort({ date: -1, createdAt: -1 }).skip((page - 1) * limit).limit(parseInt(limit));
    const total = await JournalEntry.countDocuments(filter);
    res.json({ data, total });
  } catch (error) { next(error); }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const e = await JournalEntry.findOneAndDelete({ _id: req.params.id, company: req.company._id });
    if (!e) return res.status(404).json({ message: 'Asiento no encontrado' });
    res.json({ message: 'Asiento eliminado' });
  } catch (error) { next(error); }
});

module.exports = router;