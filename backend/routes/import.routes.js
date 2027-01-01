const express = require('express');
const multer = require('multer');

const { protect } = require('../middleware/auth.middleware');
const { requireCompany } = require('../middleware/company.middleware');
const { requireCompanyRole } = require('../middleware/admin.middleware');

const Product = require('../models/Product');
const { limitsForPlan, isUnlimited } = require('../config/plans');
const {
  listEntities,
  getEntity,
  analyze,
  buildTemplate,
  templateFileName,
} = require('../services/import.service');

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
});

const log = (level, msg) => {
  const prefix = { info: 'ℹ️', warn: '⚠️', error: '❌' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](`${prefix} [import] ${msg}`);
};

router.use(protect);
router.use(requireCompany);

function ensureAllowedFile(req, res, next) {
  if (!req.file) {
    return res.status(400).json({
      message: 'Debes adjuntar un archivo Excel (.xlsx/.xls) o CSV.',
      code: 'IMPORT_FILE_REQUIRED',
    });
  }
  const name = String(req.file.originalname || '').toLowerCase();
  const ok = /\.(xlsx|xls|csv)$/.test(name);
  if (!ok) {
    return res.status(400).json({
      message: 'Formato no admitido. Usa un archivo .xlsx, .xls o .csv.',
      code: 'IMPORT_INVALID_FILE_TYPE',
    });
  }
  return next();
}

function handleUpload(req, res, next) {
  upload.single('file')(req, res, (err) => {
    if (!err) return next();
    const isTooLarge = err.code === 'LIMIT_FILE_SIZE';
    return res.status(400).json({
      message: isTooLarge
        ? 'El archivo excede el tamaño máximo permitido (10 MB).'
        : `No se pudo procesar el archivo: ${err.message}`,
      code: isTooLarge ? 'IMPORT_FILE_TOO_LARGE' : 'IMPORT_UPLOAD_ERROR',
    });
  });
}

function sendImportError(res, error) {
  if (error?.status) {
    return res.status(error.status).json({
      message: error.message,
      code: error.code,
      ...(error.details ? { details: error.details } : {}),
    });
  }
  return null;
}

// GET /api/import/entities — Catálogo de entidades y columnas
router.get('/entities', (req, res) => {
  res.json({ entities: listEntities() });
});

// GET /api/import/entities/:key/template — Plantilla Excel descargable
router.get('/entities/:key/template', (req, res, next) => {
  try {
    const entity = getEntity(req.params.key);
    const buffer = buildTemplate(entity.key);
    const fileName = templateFileName(entity.key);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('X-Template-Filename', fileName);
    res.send(buffer);
  } catch (error) {
    if (sendImportError(res, error)) return;
    next(error);
  }
});

// POST /api/import/entities/:key/preview — Analiza el archivo sin guardar nada
router.post('/entities/:key/preview', handleUpload, ensureAllowedFile, async (req, res, next) => {
  try {
    const entity = getEntity(req.params.key);
    const result = await analyze({
      entityKey: entity.key,
      buffer: req.file.buffer,
      fileName: req.file.originalname,
      company: req.company,
      user: req.user,
      mode: 'preview',
    });
    res.json(result);
  } catch (error) {
    if (sendImportError(res, error)) return;
    next(error);
  }
});

// POST /api/import/entities/:key/commit — Importa las filas válidas
router.post(
  '/entities/:key/commit',
  requireCompanyRole('admin', 'accountant'),
  handleUpload,
  ensureAllowedFile,
  async (req, res, next) => {
    try {
      const entity = getEntity(req.params.key);

      let maxCreate = null;
      if (entity.key === 'products') {
        const limit = req.company.planLimits?.products ?? limitsForPlan(req.company.plan).products;
        if (!isUnlimited(limit)) {
          const existing = await Product.countDocuments({
            company: req.company._id,
            deletedAt: null,
          });
          const remaining = Math.max(0, Number(limit) - existing);
          if (remaining <= 0) {
            return res.status(403).json({
              message: `El plan actual permite hasta ${limit} producto(s) y ya alcanzaste el límite. Mejora tu plan para importar más productos.`,
              code: 'PLAN_LIMIT_PRODUCTS',
              limit,
              usage: existing,
              plan: req.company.plan,
            });
          }
          maxCreate = remaining;
        }
      }

      const result = await analyze({
        entityKey: entity.key,
        buffer: req.file.buffer,
        fileName: req.file.originalname,
        company: req.company,
        user: req.user,
        mode: 'commit',
        maxCreate,
      });

      log(
        'info',
        `[${String(req.company._id).slice(-6)}] ${req.user.email} importó ${result.created} ${entity.key} (omitidos: ${result.skipped}, fallidos: ${result.failed})`
      );

      const parts = [`${result.created} registro(s) importado(s)`];
      if (result.skipped > 0) parts.push(`${result.skipped} duplicado(s) omitido(s)`);
      if (result.failed > 0) parts.push(`${result.failed} fila(s) con error`);
      res.status(201).json({
        message: `${parts.join(', ')}.`,
        ...result,
      });
    } catch (error) {
      if (sendImportError(res, error)) return;
      next(error);
    }
  }
);

module.exports = router;
