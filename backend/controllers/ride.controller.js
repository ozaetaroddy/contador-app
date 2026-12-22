const mongoose = require('mongoose');
const { generateRide } = require('../services/ride.service');
const Invoice = require('../models/Invoice');
const Company = require('../models/Company');

// ─── Helpers ────────────────────────────────────────
const log = (level, msg) => {
  const prefix = { info: '📘', warn: '⚠️', error: '❌' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](`${prefix} [ride] ${msg}`);
};

const shortId = (id) => String(id || '').slice(-6);

// 🔧 MEJORA 10: preservar tildes/ñ normalizando Unicode (RFC 5987)
const safeFilename = (name) => {
  return String(name || 'documento')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // quitar diacríticos
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 100) || 'documento';
};

const setContentDisposition = (res, filename, inline = false) => {
  const type = inline ? 'inline' : 'attachment';
  const asciiFallback = safeFilename(filename);
  const utf8 = encodeURIComponent(filename);
  res.setHeader(
    'Content-Disposition',
    `${type}; filename="${asciiFallback}"; filename*=UTF-8''${utf8}`
  );
};

// 🔧 MEJORA: parsear booleans de query de forma robusta
const parseBool = (val) => {
  if (val === true || val === 'true' || val === '1' || val === 'yes') return true;
  return false;
};

const ensureValidId = (res, id, label = 'factura') => {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    res.status(400).json({ message: `ID de ${label} inválido` });
    return false;
  }
  return true;
};

// 🔧 MEJORA 11: ETag ligero a partir de claveAcceso + fecha
const buildEtag = (invoice) =>
  `"${String(invoice.claveAcceso || invoice._id).slice(-12)}-${new Date(invoice.updatedAt || invoice.date).getTime()}"`;

// ─── GET /api/invoices/:id/ride — RIDE (PDF) ─────────
exports.downloadRide = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!ensureValidId(res, id)) return;

    const inline = parseBool(req.query.inline);
    const preview = parseBool(req.query.preview); // 🔧 MEJORA 14

    const [invoice, company] = await Promise.all([
      Invoice.findOne({ _id: id, company: req.company._id }).populate(
        'contact',
        'name tradeName taxId taxType email address phone'
      ),
      Company.findById(req.company._id),
    ]);

    if (!invoice) return res.status(404).json({ message: 'Factura no encontrada' });
    if (!company) return res.status(404).json({ message: 'Empresa no encontrada' });

    // 🔧 MEJORA 12: rechazar facturas canceladas o sin ítems
    if (invoice.status === 'cancelled') {
      return res.status(400).json({ message: 'No se puede generar el RIDE de una factura cancelada' });
    }
    if (!Array.isArray(invoice.items) || invoice.items.length === 0) {
      return res.status(412).json({
        message: 'La factura no tiene ítems. Agrega al menos uno antes de generar el RIDE.',
      });
    }

    if (!invoice.claveAcceso) {
      log(
        'warn',
        `[${shortId(invoice._id)}] RIDE sin clave de acceso: ${invoice.number} (sriStatus: ${invoice.sriStatus || 'pending'})`
      );
    }

    // 🔧 MEJORA 14: modo preview → devolver metadata sin PDF
    if (preview) {
      return res.json({
        invoice: {
          _id: invoice._id,
          number: invoice.number,
          date: invoice.date,
          total: invoice.total,
          sriStatus: invoice.sriStatus,
          hasClaveAcceso: !!invoice.claveAcceso,
          hasXml: !!invoice.xmlFirmado,
        },
        contact: {
          name: invoice.contact?.name || null,
          taxId: invoice.contact?.taxId || null,
        },
        company: {
          razonSocial: company.razonSocial,
          ruc: company.ruc,
        },
        canGenerateRide: true,
      });
    }

    // 🔧 MEJORA 11: soportar If-None-Match (304)
    const etag = buildEtag(invoice);
    if (req.headers['if-none-match'] === etag) {
      return res.status(304).end();
    }

    let pdf;
    try {
      pdf = await generateRide(invoice, company);
    } catch (pdfErr) {
      log('error', `[${shortId(invoice._id)}] Error generando PDF ${invoice.number}: ${pdfErr.message}`);
      return res.status(500).json({
        message: 'No se pudo generar el RIDE. Verifica los datos de la factura.',
        detail: process.env.NODE_ENV === 'production' ? undefined : pdfErr.message,
      });
    }

    if (!pdf || pdf.length === 0) {
      log('error', `[${shortId(invoice._id)}] PDF vacío para ${invoice.number}`);
      return res.status(500).json({ message: 'El RIDE generado está vacío' });
    }

    // 🔧 MEJORA 15: registrar cuándo se generó el RIDE
    invoice.rideGeneratedAt = new Date();
    await invoice.save().catch((e) => log('warn', `No se pudo guardar rideGeneratedAt: ${e.message}`));

    const filename = `RIDE-${invoice.number}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Length', pdf.length);
    res.setHeader('Cache-Control', 'private, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.setHeader('ETag', etag);
    res.setHeader('Last-Modified', new Date(invoice.updatedAt || invoice.date).toUTCString());
    res.setHeader('X-Generated-At', new Date().toISOString());
    setContentDisposition(res, filename, inline);

    log(
      'info',
      `[${shortId(invoice._id)}] RIDE generado: ${invoice.number} (${pdf.length} bytes, ${inline ? 'inline' : 'attach'})`
    );
    res.send(pdf);
  } catch (error) {
    log('error', `Error en downloadRide: ${error.message}`);
    next(error);
  }
};

// ─── GET /api/invoices/:id/xml — XML firmado ─────────
exports.downloadXml = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!ensureValidId(res, id)) return;

    const inline = parseBool(req.query.inline);

    // 🔧 MEJORA 1 (crítica): xmlFirmado tiene select:false en Invoice
    //    Sin el '+' NO se devuelve y este endpoint fallaría siempre.
    const invoice = await Invoice.findOne({
      _id: id,
      company: req.company._id,
    }).select('+xmlFirmado number claveAcceso sriStatus updatedAt');

    if (!invoice) return res.status(404).json({ message: 'Factura no encontrada' });
    if (!invoice.xmlFirmado) {
      return res.status(400).json({
        message: 'El XML no está disponible. La factura aún no ha sido emitida al SRI.',
        sriStatus: invoice.sriStatus,
      });
    }

    const etag = buildEtag(invoice);
    if (req.headers['if-none-match'] === etag) return res.status(304).end();

    const filename = `${invoice.claveAcceso || invoice.number}.xml`;
    const buffer = Buffer.from(invoice.xmlFirmado, 'utf-8');

    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Content-Length', buffer.length);
    res.setHeader('Cache-Control', 'private, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('ETag', etag);
    setContentDisposition(res, filename, inline);

    log('info', `[${shortId(invoice._id)}] XML descargado: ${invoice.number} (${buffer.length} bytes)`);
    res.send(buffer);
  } catch (error) {
    log('error', `Error en downloadXml: ${error.message}`);
    next(error);
  }
};

// ─── HEAD /api/invoices/:id/ride ────────────────────
exports.headRide = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) return res.status(400).end();

    // 🔧 MEJORA 13: verificar que también tenga ítems para poder generar RIDE
    const invoice = await Invoice.findOne({
      _id: id,
      company: req.company._id,
    }).select('items status claveAcceso updatedAt').lean();

    if (!invoice) return res.status(404).end();
    if (invoice.status === 'cancelled') return res.status(410).end(); // Gone
    if (!Array.isArray(invoice.items) || invoice.items.length === 0) {
      return res.status(412).end(); // Precondition Failed
    }

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Cache-Control', 'private, no-store, must-revalidate');
    res.setHeader('ETag', buildEtag(invoice));
    res.setHeader('Last-Modified', new Date(invoice.updatedAt).toUTCString());
    res.status(200).end();
  } catch (error) {
    next(error);
  }
};