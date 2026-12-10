const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth.middleware');
const { requireCompany } = require('../middleware/company.middleware');
const Invoice = require('../models/Invoice');
const Retention = require('../models/Retention');
const JournalEntry = require('../models/JournalEntry');

router.use(protect);
router.use(requireCompany);

// ── ATS (Anexo Transaccional Simplificado) ──
router.get('/ats', async (req, res, next) => {
  try {
    const { year, month } = req.query;
    if (!year || !month) return res.status(400).json({ message: 'Parámetros year y month requeridos' });

    const from = new Date(year, month - 1, 1);
    const to = new Date(year, month, 0, 23, 59, 59);

    const [sales, purchases, retentions] = await Promise.all([
      Invoice.find({ company: req.company._id, type: 'sale', date: { $gte: from, $lte: to } }).populate('contact'),
      Invoice.find({ company: req.company._id, type: 'purchase', date: { $gte: from, $lte: to } }).populate('contact'),
      Retention.find({ company: req.company._id, date: { $gte: from, $lte: to } }).populate('contact'),
    ]);

    const summary = {
      periodo: `${year}-${String(month).padStart(2, '0')}`,
      ventas: {
        count: sales.length,
        baseImponible: Number(sales.reduce((s, i) => s + (i.subtotal || 0), 0).toFixed(2)),
        iva: Number(sales.reduce((s, i) => s + (i.taxTotal || 0), 0).toFixed(2)),
        total: Number(sales.reduce((s, i) => s + (i.total || 0), 0).toFixed(2)),
      },
      compras: {
        count: purchases.length,
        baseImponible: Number(purchases.reduce((s, i) => s + (i.subtotal || 0), 0).toFixed(2)),
        iva: Number(purchases.reduce((s, i) => s + (i.taxTotal || 0), 0).toFixed(2)),
        total: Number(purchases.reduce((s, i) => s + (i.total || 0), 0).toFixed(2)),
      },
      retenciones: {
        count: retentions.length,
        totalRetenido: Number(retentions.reduce((s, r) => s + (r.totalRetenido || 0), 0).toFixed(2)),
      },
      detalle: {
        ventas: sales.map(i => ({
          fecha: i.date, comprobante: i.number, identificacion: i.contact?.taxId,
          razonSocial: i.contact?.name, base: i.subtotal, iva: i.taxTotal, total: i.total,
        })),
        compras: purchases.map(i => ({
          fecha: i.date, comprobante: i.number, identificacion: i.contact?.taxId,
          razonSocial: i.contact?.name, base: i.subtotal, iva: i.taxTotal, total: i.total,
        })),
      },
    };

    res.json(summary);
  } catch (error) { next(error); }
});

// ── Formulario 104 (Resumen IVA mensual) ──
router.get('/form-104', async (req, res, next) => {
  try {
    const { year, month } = req.query;
    if (!year || !month) return res.status(400).json({ message: 'Parámetros year y month requeridos' });

    const from = new Date(year, month - 1, 1);
    const to = new Date(year, month, 0, 23, 59, 59);

    const sales = await Invoice.find({ company: req.company._id, type: 'sale', date: { $gte: from, $lte: to } });
    const purchases = await Invoice.find({ company: req.company._id, type: 'purchase', date: { $gte: from, $lte: to } });

    const ivaGenerado = sales.reduce((s, i) => s + (i.taxTotal || 0), 0);
    const ivaCredito = purchases.reduce((s, i) => s + (i.taxTotal || 0), 0);
    const diferencia = ivaGenerado - ivaCredito;

    res.json({
      periodo: `${year}-${String(month).padStart(2, '0')}`,
      ventasBase: Number(sales.reduce((s, i) => s + (i.subtotal || 0), 0).toFixed(2)),
      ivaGenerado: Number(ivaGenerado.toFixed(2)),
      comprasBase: Number(purchases.reduce((s, i) => s + (i.subtotal || 0), 0).toFixed(2)),
      ivaCredito: Number(ivaCredito.toFixed(2)),
      diferencia: Number(diferencia.toFixed(2)),
      aPagar: diferencia > 0 ? Number(diferencia.toFixed(2)) : 0,
      aFavor: diferencia < 0 ? Number(Math.abs(diferencia).toFixed(2)) : 0,
    });
  } catch (error) { next(error); }
});

// ── Formulario 103 (Retenciones) ──
router.get('/form-103', async (req, res, next) => {
  try {
    const { year, month } = req.query;
    if (!year || !month) return res.status(400).json({ message: 'Parámetros requeridos' });

    const from = new Date(year, month - 1, 1);
    const to = new Date(year, month, 0, 23, 59, 59);

    const retentions = await Retention.find({
      company: req.company._id,
      date: { $gte: from, $lte: to },
    }).populate('contact');

    const totalRenta = retentions.reduce((s, r) =>
      s + (r.rentRetentions || []).reduce((ss, x) => ss + (x.valor || 0), 0), 0);
    const totalIva = retentions.reduce((s, r) =>
      s + (r.ivaRetentions || []).reduce((ss, x) => ss + (x.valor || 0), 0), 0);

    res.json({
      periodo: `${year}-${String(month).padStart(2, '0')}`,
      count: retentions.length,
      totalRenta: Number(totalRenta.toFixed(2)),
      totalIva: Number(totalIva.toFixed(2)),
      total: Number((totalRenta + totalIva).toFixed(2)),
      detalle: retentions.map(r => ({
        fecha: r.date,
        comprobante: r.number,
        sujeto: r.contact?.name,
        ruc: r.contact?.taxId,
        renta: (r.rentRetentions || []).reduce((s, x) => s + x.valor, 0),
        iva: (r.ivaRetentions || []).reduce((s, x) => s + x.valor, 0),
      })),
    });
  } catch (error) { next(error); }
});

// ── Estados financieros ──
router.get('/financial-statements', async (req, res, next) => {
  try {
    const { from, to } = req.query;
    const filter = { company: req.company._id };
    if (from || to) {
      filter.date = {};
      if (from) filter.date.$gte = new Date(from);
      if (to) filter.date.$lte = new Date(to);
    }

    const entries = await JournalEntry.find(filter);
    const balances = {}; // code -> { name, type, debit, credit }

    entries.forEach(e => {
      e.lines.forEach(l => {
        if (!balances[l.accountCode]) {
          balances[l.accountCode] = { code: l.accountCode, name: l.accountName, debit: 0, credit: 0 };
        }
        balances[l.accountCode].debit += l.debit;
        balances[l.accountCode].credit += l.credit;
      });
    });

    const classify = (code) => {
      if (code.startsWith('1')) return 'activo';
      if (code.startsWith('2')) return 'pasivo';
      if (code.startsWith('3')) return 'patrimonio';
      if (code.startsWith('4')) return 'ingreso';
      if (code.startsWith('5')) return 'costo';
      if (code.startsWith('6')) return 'gasto';
      return 'otro';
    };

    const byType = { activo: [], pasivo: [], patrimonio: [], ingreso: [], costo: [], gasto: [] };
    Object.values(balances).forEach(b => {
      const type = classify(b.code);
      if (byType[type]) {
        byType[type].push({
          code: b.code,
          name: b.name,
          balance: (type === 'activo' || type === 'gasto' || type === 'costo')
            ? b.debit - b.credit
            : b.credit - b.debit,
        });
      }
    });

    const total = (arr) => Number(arr.reduce((s, x) => s + x.balance, 0).toFixed(2));
    const totalActivo = total(byType.activo);
    const totalPasivo = total(byType.pasivo);
    const totalPatrimonio = total(byType.patrimonio);
    const totalIngresos = total(byType.ingreso);
    const totalCostos = total(byType.costo);
    const totalGastos = total(byType.gasto);
    const utilidad = totalIngresos - totalCostos - totalGastos;

    res.json({
      periodo: { from, to },
      estadoSituacion: {
        activo: { total: totalActivo, detalle: byType.activo },
        pasivo: { total: totalPasivo, detalle: byType.pasivo },
        patrimonio: { total: totalPatrimonio, detalle: byType.patrimonio },
      },
      estadoResultados: {
        ingresos: { total: totalIngresos, detalle: byType.ingreso },
        costos: { total: totalCostos, detalle: byType.costo },
        gastos: { total: totalGastos, detalle: byType.gasto },
        utilidad: Number(utilidad.toFixed(2)),
      },
    });
  } catch (error) { next(error); }
});

const { generateAtsXml } = require('../services/ats.service');
const Company = require('../models/Company');

router.get('/ats/xml', async (req, res, next) => {
  try {
    const { year, month } = req.query;
    if (!year || !month) return res.status(400).json({ message: 'Requeridos year y month' });

    // Reutilizamos la lógica de /ats
    const from = new Date(year, month - 1, 1);
    const to = new Date(year, month, 0, 23, 59, 59);

    const [sales, purchases, retentions] = await Promise.all([
      Invoice.find({ company: req.company._id, type: 'sale', date: { $gte: from, $lte: to } }).populate('contact'),
      Invoice.find({ company: req.company._id, type: 'purchase', date: { $gte: from, $lte: to } }).populate('contact'),
      Retention.find({ company: req.company._id, date: { $gte: from, $lte: to } }).populate('contact'),
    ]);

    const data = {
      ventas: {
        total: sales.reduce((s, i) => s + (i.total || 0), 0),
      },
      compras: {
        total: purchases.reduce((s, i) => s + (i.total || 0), 0),
      },
      detalle: {
        ventas: sales.map(i => ({
          fecha: i.date, comprobante: i.number, identificacion: i.contact?.taxId,
          razonSocial: i.contact?.name, base: i.subtotal, iva: i.taxTotal, total: i.total,
          autorizacion: i.numeroAutorizacion,
        })),
        compras: purchases.map(i => ({
          fecha: i.date, comprobante: i.number, identificacion: i.contact?.taxId,
          razonSocial: i.contact?.name, base: i.subtotal, iva: i.taxTotal, total: i.total,
          autorizacion: i.numeroAutorizacion,
        })),
      },
    };

    const company = await Company.findById(req.company._id);
    const xml = generateAtsXml(company, data, year, month);

    res.setHeader('Content-Type', 'application/xml');
    res.setHeader('Content-Disposition', `attachment; filename="ATS-${company.ruc}-${year}-${String(month).padStart(2, '0')}.xml"`);
    res.send(xml);
  } catch (error) { next(error); }
});
const { generateReportPdf } = require('../services/report.service');

router.get('/:type/pdf', async (req, res, next) => {
  try {
    const { type } = req.params;
    const { year, month, from, to } = req.query;

    let title = '';
    let subtitle = '';
    let sections = [];

    if (type === 'form-104') {
      // Reutilizar lógica
      const fromD = new Date(year, month - 1, 1);
      const toD = new Date(year, month, 0, 23, 59, 59);
      const sales = await Invoice.find({ company: req.company._id, type: 'sale', date: { $gte: fromD, $lte: toD } });
      const purchases = await Invoice.find({ company: req.company._id, type: 'purchase', date: { $gte: fromD, $lte: toD } });
      const ivaGen = sales.reduce((s, i) => s + (i.taxTotal || 0), 0);
      const ivaCred = purchases.reduce((s, i) => s + (i.taxTotal || 0), 0);

      title = 'Formulario 104 — IVA';
      subtitle = `Período: ${year}-${String(month).padStart(2, '0')}`;
      sections = [{
        title: 'Resumen',
        lines: [
          { type: 'row', left: 'Ventas (base)', right: `$${sales.reduce((s, i) => s + (i.subtotal || 0), 0).toFixed(2)}` },
          { type: 'row', left: 'IVA generado', right: `$${ivaGen.toFixed(2)}` },
          { type: 'row', left: 'Compras (base)', right: `$${purchases.reduce((s, i) => s + (i.subtotal || 0), 0).toFixed(2)}` },
          { type: 'row', left: 'IVA crédito', right: `$${ivaCred.toFixed(2)}` },
          { type: 'separator' },
          { type: 'row', left: 'Saldo', right: `$${(ivaGen - ivaCred).toFixed(2)}` },
        ],
      }];
    } else if (type === 'ats') {
      title = 'Anexo Transaccional Simplificado (ATS)';
      subtitle = `Período: ${year}-${String(month).padStart(2, '0')}`;
      sections = [{ title: 'Resumen', lines: [{ text: 'Ver XML adjunto para detalle completo.' }] }];
    } else {
      return res.status(400).json({ message: 'Tipo de reporte no soportado' });
    }

    const pdf = await generateReportPdf(title, subtitle, sections);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${type}-${year}-${month}.pdf"`);
    res.send(pdf);
  } catch (error) { next(error); }
});
module.exports = router;