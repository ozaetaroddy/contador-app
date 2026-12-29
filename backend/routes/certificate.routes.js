const express = require('express');
const router = express.Router();
const multer = require('multer');
const rateLimit = require('express-rate-limit');

const { protect } = require('../middleware/auth.middleware');
const { requireCompany } = require('../middleware/company.middleware');
const { requireCompanyRole } = require('../middleware/admin.middleware');

const controller = require('../controllers/certificate.controller');

// ─── Logger ──────────────────────────────────────────
const log = (level, msg) => {
  const prefix = { info: '📘', warn: '⚠️', error: '❌' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](`${prefix} [certificate] ${msg}`);
};

const shortId = (id) => String(id || '').slice(-6);

// ─── Rate limit para uploads (operación sensible) ────
const uploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutos
  max: 10,                  // máximo 10 subidas por IP cada 15 min
  message: {
    message: 'Demasiados intentos de subida de certificado. Espera 15 minutos.',
  },
  standardHeaders: true,
  legacyHeaders: false,
});

const downloadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: {
    message: 'Demasiadas descargas de certificado. Espera 15 minutos.',
    code: 'RATE_LIMIT_CERT_DOWNLOAD',
  },
  standardHeaders: true,
  legacyHeaders: false,
});

const deleteLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: {
    message: 'Demasiadas solicitudes sobre el certificado. Espera 15 minutos.',
    code: 'RATE_LIMIT_CERT_DELETE',
  },
  standardHeaders: true,
  legacyHeaders: false,
});

// ─── Multer configurado ──────────────────────────────
const ALLOWED_MIME_TYPES = new Set([
  'application/x-pkcs12',
  'application/x-pkcs12-compressed',
  'application/pkcs12',
  'application/octet-stream', // fallback común
  'application/pfx',
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024, // 5 MB
    files: 1,
    fields: 5,                 // máximo 5 campos adicionales (p12Password, etc.)
    parts: 10,
  },
  fileFilter: (req, file, cb) => {
    const name = (file.originalname || '').toLowerCase();
    const isValidExt = name.endsWith('.p12') || name.endsWith('.pfx');
    const isValidMime =
      !file.mimetype || ALLOWED_MIME_TYPES.has(file.mimetype);

    if (!isValidExt) {
      return cb(new MulterFileError('Solo se permiten archivos .p12 o .pfx', 'INVALID_EXTENSION'));
    }
    if (!isValidMime) {
      return cb(new MulterFileError(`Mimetype no soportado: ${file.mimetype}`, 'INVALID_MIMETYPE'));
    }
    return cb(null, true);
  },
});

// ─── Error de multer personalizado (para distinguir 400 de 500) ─
class MulterFileError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'MulterFileError';
    this.code = code;
    this.status = 400;
  }
}

// ─── Wrapper para capturar errores de multer ─────────
// Convierte MulterError en 400/413 con mensaje claro
const handleUpload = (fieldName) => (req, res, next) => {
  const single = upload.single(fieldName);
  single(req, res, (err) => {
    if (!err) return next();

    // Errores propios del fileFilter
    if (err instanceof MulterFileError) {
      log('warn', `Upload rechazado (${err.code}): ${err.message}`);
      return res.status(err.status || 400).json({
        message: err.message,
        code: err.code,
      });
    }

    // Errores de multer (límite de tamaño, campo inesperado, etc.)
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        log('warn', `Upload rechazado: archivo > 5MB`);
        return res.status(413).json({
          message: 'El archivo excede el límite de 5 MB',
          code: 'FILE_TOO_LARGE',
        });
      }
      if (err.code === 'LIMIT_UNEXPECTED_FILE') {
        log('warn', `Upload rechazado: campo inesperado "${err.field}"`);
        return res.status(400).json({
          message: `Campo inesperado "${err.field}". Usa el campo "${fieldName}" para el archivo.`,
          code: 'UNEXPECTED_FIELD',
        });
      }
      if (err.code === 'LIMIT_FILE_COUNT') {
        return res.status(400).json({
          message: 'Solo se permite un archivo por petición',
          code: 'TOO_MANY_FILES',
        });
      }
      log('warn', `Multer error: ${err.code} - ${err.message}`);
      return res.status(400).json({
        message: `Error al procesar el archivo: ${err.message}`,
        code: err.code,
      });
    }

    // Cualquier otro error
    log('error', `Error inesperado en upload: ${err.message}`);
    next(err);
  });
};

// ─── Validación de archivo PKCS#12 ───────────────────
// Verifica presencia y firma DER (SEQUENCE 0x30) antes de parsear con forge.
const validateP12File = (req, res, next) => {
  if (!req.file || !Buffer.isBuffer(req.file.buffer) || req.file.buffer.length < 4) {
    return res.status(400).json({
      message: 'No se ha subido un archivo .p12 válido',
      code: 'MISSING_FILE',
    });
  }
  if (req.file.buffer[0] !== 0x30) {
    return res.status(400).json({
      message: 'El archivo no es un certificado PKCS#12 válido',
      code: 'INVALID_P12_FILE',
    });
  }
  next();
};

// ─── Validación simple del body ─────────────────────
const validatePasswordField = (req, res, next) => {
  const { p12Password } = req.body;
  if (!p12Password || typeof p12Password !== 'string') {
    return res.status(400).json({
      message: 'La contraseña del certificado es obligatoria',
      code: 'MISSING_PASSWORD',
    });
  }
  if (p12Password.length < 4 || p12Password.length > 200) {
    return res.status(400).json({
      message: 'La contraseña del certificado debe tener entre 4 y 200 caracteres',
      code: 'INVALID_PASSWORD_LENGTH',
    });
  }
  next();
};

// ─── Middlewares base ────────────────────────────────
router.use(protect);
router.use(requireCompany);

// ─── POST /upload — Subir certificado ────────────────
// Solo owner o admin
router.post(
  '/upload',
  requireCompanyRole('admin'),
  uploadLimiter,
  handleUpload('p12'),
  validateP12File,
  validatePasswordField,
  async (req, res, next) => {
    log('info', `[${shortId(req.company._id)}] Subiendo certificado por ${req.user.email}`);
    return controller.uploadCertificate(req, res, next);
  }
);

// ─── GET /status — Estado del certificado ────────────
// Todos los roles pueden consultar
router.get('/status', async (req, res, next) => {
  // Sin cache para que el frontend vea el estado nuevo tras subir
  res.setHeader('Cache-Control', 'private, no-store, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  try {
    await controller.getCertificateStatus(req, res, next);
  } catch (e) {
    next(e);
  }
});

// ─── HEAD /status — Chequeo rápido ───────────────────
// Útil para polling del frontend
router.head('/status', async (req, res, next) => {
  try {
    const Company = require('../models/Company');
    const company = await Company.findById(req.company._id).select('certificado.uploadedAt').lean();
    if (!company) return res.status(404).end();
    res.setHeader('Cache-Control', 'private, no-store, must-revalidate');
    return res.status(company.certificado?.uploadedAt ? 200 : 204).end();
  } catch (e) {
    next(e);
  }
});

// ─── GET /download — Descargar .p12 encriptado ───────
// Solo owner/admin. Devuelve el .p12 original desencriptado.
router.get(
  '/download',
  requireCompanyRole('admin'),
  downloadLimiter,
  async (req, res, next) => {
    try {
      const Company = require('../models/Company');
      const { decryptBuffer } = require('../services/encryption.service');

      const company = await Company.findById(req.company._id).select(
        '+certificado.p12Encrypted'
      );

      if (!company?.certificado?.p12Encrypted) {
        return res.status(404).json({ message: 'No hay certificado configurado' });
      }

      const buffer = decryptBuffer(company.certificado.p12Encrypted);
      const filename = `certificado-${company.ruc || company._id}-${Date.now()}.p12`;

      res.setHeader('Content-Type', 'application/x-pkcs12');
      res.setHeader('Content-Length', buffer.length);
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('Cache-Control', 'private, no-store, must-revalidate');

      log('info', `[${shortId(company._id)}] Certificado descargado por ${req.user.email}`);
      res.send(buffer);
    } catch (e) {
      next(e);
    }
  }
);

// ─── DELETE / — Eliminar certificado ─────────────────
// Solo owner/admin
router.delete(
  '/',
  requireCompanyRole('admin'),
  deleteLimiter,
  async (req, res, next) => {
    log('warn', `[${shortId(req.company._id)}] Eliminando certificado por ${req.user.email}`);
    return controller.deleteCertificate(req, res, next);
  }
);

module.exports = router;