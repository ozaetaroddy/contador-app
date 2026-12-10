const { createSriClient, emitirNotaCredito } = require('../services/sri.service');
const CreditNote = require('../models/CreditNote');
const Company = require('../models/Company');
const Invoice = require('../models/Invoice');

// ─── Crear nota de crédito ───────────────────────────
exports.create = async (req, res, next) => {
  try {
    const { invoice: invoiceId, reason, reasonDetail, items } = req.body;

    const invoice = await Invoice.findOne({ _id: invoiceId, company: req.company._id });
    if (!invoice) return res.status(404).json({ message: 'Factura no encontrada' });
    if (invoice.type !== 'sale') {
      return res.status(400).json({ message: 'Solo se pueden crear notas de crédito sobre facturas de venta' });
    }

    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ message: 'Debes incluir al menos un ítem' });
    }

    // Calcular totales
    let subtotal = 0, taxTotal = 0, discountTotal = 0;
    items.forEach((item) => {
      const line = Number(item.quantity) * Number(item.unitPrice);
      const disc = Number(item.discount || 0);
      subtotal += line;
      discountTotal += disc;
      taxTotal += (line - disc) * (Number(item.taxRate || 0) / 100);
    });
    subtotal = Number(subtotal.toFixed(2));
    discountTotal = Number(discountTotal.toFixed(2));
    taxTotal = Number(taxTotal.toFixed(2));
    const total = Number((subtotal - discountTotal + taxTotal).toFixed(2));

    // Número secuencial
    const Sequence = require('../models/Sequence');
    const seq = await Sequence.findOneAndUpdate(
      { company: req.company._id, documentType: 'NOTA_CREDITO' },
      { $inc: { value: 1 } },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    );
    const number = `${req.company.establecimiento || '001'}-${req.company.puntoEmision || '001'}-${seq.value.toString().padStart(9, '0')}`;

    const creditNote = await CreditNote.create({
      company: req.company._id,
      number,
      date: new Date(),
      invoice: invoice._id,
      invoiceNumber: invoice.number,
      invoiceDate: invoice.date,
      contact: invoice.contact,
      reason,
      reasonDetail,
      items,
      subtotal,
      discountTotal,
      taxTotal,
      total,
    });

    res.status(201).json(creditNote);
  } catch (error) { next(error); }
};

// ─── Listar ──────────────────────────────────────────
exports.list = async (req, res, next) => {
  try {
    const { page = 1, limit = 20 } = req.query;
    const filter = { company: req.company._id };
    const data = await CreditNote.find(filter)
      .populate('contact', 'name taxId')
      .populate('invoice', 'number total')
      .sort({ date: -1 })
      .skip((page - 1) * limit)
      .limit(parseInt(limit));
    const total = await CreditNote.countDocuments(filter);
    res.json({ data, total });
  } catch (error) { next(error); }
};

// ─── Obtener una ─────────────────────────────────────
exports.getOne = async (req, res, next) => {
  try {
    const cn = await CreditNote.findOne({ _id: req.params.id, company: req.company._id })
      .populate('contact')
      .populate('invoice');
    if (!cn) return res.status(404).json({ message: 'Nota de crédito no encontrada' });
    res.json(cn);
  } catch (error) { next(error); }
};

// ─── Emitir al SRI ───────────────────────────────────
exports.emitToSri = async (req, res, next) => {
  try {
    const cn = await CreditNote.findOne({ _id: req.params.id, company: req.company._id })
      .populate('contact');

    if (!cn) return res.status(404).json({ message: 'Nota de crédito no encontrada' });
    if (cn.sriStatus === 'authorized') {
      return res.status(400).json({ message: 'Esta nota ya fue autorizada por el SRI' });
    }

    const company = await Company.findById(req.company._id)
      .select('+certificado.p12Encrypted +certificado.p12PasswordEncrypted');

    if (!company?.certificado?.p12Encrypted) {
      return res.status(400).json({ message: 'La empresa no tiene certificado configurado' });
    }

    const sriClient = createSriClient(company);

    const motivoMap = {
      devolucion: 'Devolución de mercadería',
      descuento: 'Descuento posterior',
      anulacion: 'Anulación total',
      correccion: 'Corrección de datos',
      otros: cn.reasonDetail || 'Otros motivos',
    };

    const notaData = {
      fechaEmision: new Date(cn.date).toLocaleDateString('es-EC'),
      tipoIdentificacionComprador: cn.contact?.taxType || '05',
      razonSocialComprador: cn.contact?.name,
      identificacionComprador: cn.contact?.taxId,
      codDocModificado: '01',
      numDocModificado: cn.invoiceNumber,
      fechaEmisionDocSustento: new Date(cn.invoiceDate).toLocaleDateString('es-EC'),
      motivo: motivoMap[cn.reason] || 'Otros motivos',
      totalSinImpuestos: cn.subtotal,
      valorModificacion: cn.total,
      moneda: 'DOLAR',
      totalConImpuestos: [{
        codigo: '2',
        codigoPorcentaje: '4',
        baseImponible: cn.subtotal - cn.discountTotal,
        valor: cn.taxTotal,
      }],
      detalles: cn.items.map((it, i) => ({
        codigoInterno: it.productCode || `ITEM${i + 1}`,
        descripcion: it.description,
        cantidad: it.quantity,
        precioUnitario: it.unitPrice,
        descuento: it.discount || 0,
        precioTotalSinImpuesto: Number((it.quantity * it.unitPrice - (it.discount || 0)).toFixed(2)),
        impuestos: [{
          codigo: '2',
          codigoPorcentaje: '4',
          tarifa: it.taxRate,
          baseImponible: Number((it.quantity * it.unitPrice - (it.discount || 0)).toFixed(2)),
          valor: Number(((it.quantity * it.unitPrice - (it.discount || 0)) * (it.taxRate / 100)).toFixed(2)),
        }],
      })),
    };

    const result = await emitirNotaCredito(sriClient, notaData);

    cn.claveAcceso = result.claveAcceso;
    cn.numeroAutorizacion = result.numeroAutorizacion;
    cn.xmlFirmado = result.xmlFirmado;
    cn.sriStatus = result.estado === 'AUTORIZADO' ? 'authorized' : 'returned';
    cn.sriMessages = result.mensajes || [];
    await cn.save();

    res.json({
      estado: result.estado,
      claveAcceso: result.claveAcceso,
      numeroAutorizacion: result.numeroAutorizacion,
      mensajes: result.mensajes,
    });
  } catch (error) { next(error); }
};

// ─── Eliminar (solo si no está autorizada) ───────────
exports.remove = async (req, res, next) => {
  try {
    const cn = await CreditNote.findOne({ _id: req.params.id, company: req.company._id });
    if (!cn) return res.status(404).json({ message: 'Nota no encontrada' });
    if (cn.sriStatus === 'authorized') {
      return res.status(400).json({ message: 'No se puede eliminar una nota ya autorizada por el SRI' });
    }
    await cn.deleteOne();
    res.json({ message: 'Nota eliminada' });
  } catch (error) { next(error); }
};