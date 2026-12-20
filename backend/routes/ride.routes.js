const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const rateLimit = require('express-rate-limit');

const { protect } = require('../middleware/auth.middleware');
const { requireCompany } = require('../middleware/company.middleware');

const rideController = require('../controllers/ride.controller');

// ─── Logger ──────────────────────────────────────────
const log = (level, msg) => {
  const prefix = { info: '📘', warn: '⚠️', error: '❌' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](`${prefix} [ride.routes] ${msg}`);
};

const shortId = (id) => String(id || '').slice(-6);

// ─── Rate limiters ───────────────────────────────────
// PDFs son CPU-intensivos. 300 descargas/hora por usuario es generoso
// pero protege contra DoS. Admins tienen más margen para auditorías masivas.
const pdfLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hora
  max: 300,
  keyGenerator: (req) => req.user?._id?.toString() || req.ip,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.user?.role === 'admin', // admin sin límite
  message: {
    message: 'Demasiadas descargas de RIDE en la última hora. Espera antes de continuar.',
    code: 'RATE_LIMIT_PDF',
  },
});

// XML es más liviano (solo string), pero también protegemos.
const xmlLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 600,
  keyGenerator: (req) => req.user?._id?.toString() || req.ip,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.user?.role === 'admin',
  message: {
    message: 'Demasiadas descargas de XML en la última hora.',
    code: 'RATE_LIMIT_XML',
  },
});

// ─── Middlewares ────────────────────────────────────
router.use(protect);
router.use(requireCompany);

// Validar que `:id` sea ObjectId válido antes de pasar al controller.
// El controller también lo valida (defense-in-depth), pero esto falla más rápido
// y evita entrar a lógica más pesada.
const validateInvoiceId = (req, res, next) => {
  const { id } = req.params;
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({
      message: `El ID "${id}" no es un ObjectId válido`,
      code: 'INVALID_ID',
    });
  }
  next();
};

// Setear headers de seguridad para descargas de documentos financieros.
// IMPORTANTE: evita que proxies/navegadores cacheen RIDE/XML con datos fiscales.
const setSecureDownloadHeaders = (req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
};

// Auditoría: registra quién descargó qué. Fundamental para trazabilidad.
const auditDownload = (kind) => (req, res, next) => {
  const start = Date.now();
  log(
    'info',
    `[${shortId(req.company._id)}] Descargando ${kind} de factura ${shortId(req.params.id)} por ${req.user.email}`
  );

  // Cuando el response termine, loguear duración y status
  res.on('finish', () => {
    const duration = Date.now() - start;
    log(
      res.statusCode >= 400 ? 'warn' : 'info',
      `[${shortId(req.params.id)}] ${kind} → status=${res.statusCode} · ${duration}ms · bytes=${res.getHeader('Content-Length') || '?'}`
    );
  });

  next();
};

// ═══════════════════════════════════════════════════
// RIDE (PDF)
// ═══════════════════════════════════════════════════
/**
 * GET /api/invoices/:id/ride
 * Genera y descarga el RIDE (PDF) de una factura.
 * - `:id` = ObjectId de la factura (MongoDB)
 * - Query: `?inline=true` para verlo en el navegador (no descargar)
 * - Query: `?preview=true` para ver metadata JSON sin generar PDF
 * - Roles: cualquier miembro de la empresa (read-only)
 * - Respuesta: `application/pdf` (o JSON si preview)
 */
router.get(
  '/:id/ride',
  validateInvoiceId,
  auditDownload('RIDE PDF'),
  pdfLimiter,
  setSecureDownloadHeaders,
  rideController.downloadRide
);

/**
 * HEAD /api/invoices/:id/ride
 * Verifica disponibilidad del RIDE sin generar el PDF.
 * - 200: factura existe y tiene ítems (puede generar RIDE)
 * - 204: factura existe pero sin ítems (no puede generar RIDE)
 * - 400: ID inválido
 * - 404: factura no encontrada
 * - 410: factura cancelada
 */
router.head(
  '/:id/ride',
  validateInvoiceId,
  setSecureDownloadHeaders,
  rideController.headRide
);

// ═══════════════════════════════════════════════════
// XML (comprobante electrónico firmado)
// ═══════════════════════════════════════════════════
/**
 * GET /api/invoices/:id/xml
 * Descarga el XML firmado de la factura (el que envió al SRI).
 * - `:id` = ObjectId de la factura
 * - Query: `?inline=true` para verlo en el navegador
 * - Roles: cualquier miembro de la empresa
 * - Respuesta: `application/xml; charset=utf-8`
 * - Requiere que la factura haya sido emitida (`sriStatus: 'authorized'`)
 */
router.get(
  '/:id/xml',
  validateInvoiceId,
  auditDownload('XML'),
  xmlLimiter,
  setSecureDownloadHeaders,
  rideController.downloadXml
);

/**
 * HEAD /api/invoices/:id/xml
 * Verifica disponibilidad del XML sin descargarlo.
 * - 200: XML disponible
 * - 204: factura existe pero no tiene XML (no emitida al SRI)
 * - 400: ID inválido
 * - 404: factura no encontrada
 */
router.head(
  '/:id/xml',
  validateInvoiceId,
  setSecureDownloadHeaders,
  async (req, res, next) => {
    try {
      const Invoice = require('../models/Invoice');
      const invoice = await Invoice.findOne({
        _id: req.params.id,
        company: req.company._id,
        deletedAt: null,
      })
        .select('+xmlFirmado sriStatus')
        .lean();

      if (!invoice) return res.status(404).end();
      return res.status(invoice.xmlFirmado ? 200 : 204).end();
    } catch (error) {
      next(error);
    }
  }
);

module.exports = router;