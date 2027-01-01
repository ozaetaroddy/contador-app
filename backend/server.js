require('dotenv').config();

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const morgan = require('morgan');
const crypto = require('crypto');
const zlib = require('zlib');
const mongoose = require('mongoose');

// ═══════════════════════════════════════════════════
// Logger simple con timestamp
// ═══════════════════════════════════════════════════
const log = (level, msg) => {
  const prefix = { info: '📘', warn: '⚠️', error: '❌', success: '✅', start: '🚀' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](
    `[${new Date().toISOString()}] ${prefix} [server] ${msg}`
  );
};

// Redacta tokens/secretos que puedan aparecer en la URL (logs/errores).
const redactSensitiveUrl = (rawUrl) =>
  String(rawUrl || '')
    .replace(/(\/api\/auth\/reset-password\/)([^/?#]+)/i, '$1[redacted]')
    .replace(/([?&](?:token|key|password|secret|code)=)[^&#]*/gi, '$1[redacted]');

// ═══════════════════════════════════════════════════
// Validación temprana de variables de entorno
// ═══════════════════════════════════════════════════
// 🔧 FIX 1: fail-fast si faltan las críticas
(function validateEnv() {
  const REQUIRED = ['MONGODB_URI', 'JWT_SECRET'];
  const RECOMMENDED = ['ENCRYPTION_KEY', 'FRONTEND_URL', 'ADMIN_EMAIL', 'ADMIN_PASSWORD', 'SMTP_USER'];
  const WARNINGS = [];

  const missing = REQUIRED.filter((k) => !process.env[k] || !String(process.env[k]).trim());
  if (missing.length > 0) {
    console.error('❌ Faltan variables de entorno REQUERIDAS:', missing.join(', '));
    console.error('   Configúralas en Render → Environment y redeploy.');
    process.exit(1);
  }

  const missingRecommended = RECOMMENDED.filter(
    (k) => !process.env[k] || !String(process.env[k]).trim()
  );
  if (missingRecommended.length > 0) {
    WARNINGS.push(`Variables recomendadas ausentes: ${missingRecommended.join(', ')}`);
  }

  // Longitudes mínimas de seguridad
  if (process.env.JWT_SECRET.length < 32) {
    WARNINGS.push(
      `JWT_SECRET tiene solo ${process.env.JWT_SECRET.length} caracteres. Recomendado: 64+`
    );
  }
  if (process.env.ENCRYPTION_KEY && process.env.ENCRYPTION_KEY.length < 32) {
    WARNINGS.push(
      `ENCRYPTION_KEY tiene solo ${process.env.ENCRYPTION_KEY.length} caracteres. Recomendado: 32+`
    );
  }

  // NODE_ENV
  if (!process.env.NODE_ENV) {
    WARNINGS.push('NODE_ENV no está configurada. Se asume "production" en Render.');
    process.env.NODE_ENV = 'production';
  }

  // FRONTEND_URL (afecta CORS)
  if (!process.env.FRONTEND_URL) {
    WARNINGS.push(
      'FRONTEND_URL no está configurada. En producción no se permitirá ningún origen → el frontend en Vercel fallará con CORS.'
    );
  }

  // Log de advertencias
  WARNINGS.forEach((w) => log('warn', w));

  if (WARNINGS.length === 0) {
    log('success', `Variables de entorno validadas · NODE_ENV=${process.env.NODE_ENV}`);
  }
})();

// ═══════════════════════════════════════════════════
// Modelos y rutas
// ═══════════════════════════════════════════════════
const connectDB = require('./config/db');
const User = require('./models/User');
const Company = require('./models/Company');
const { PLAN_KEYS, limitsForPlan } = require('./config/plans');

const authRoutes = require('./routes/auth.routes');
const invoiceRoutes = require('./routes/invoice.routes');
const contactRoutes = require('./routes/contact.routes');
const dashboardRoutes = require('./routes/dashboard.routes');
const companyRoutes = require('./routes/company.routes');
const certificateRoutes = require('./routes/certificate.routes');
const facturaRoutes = require('./routes/factura.routes');
const retentionRoutes = require('./routes/retention.routes');
const accountRoutes = require('./routes/account.routes');
const journalRoutes = require('./routes/journal.routes');
const reportRoutes = require('./routes/report.routes');
const rideRoutes = require('./routes/ride.routes');
const bankRoutes = require('./routes/bank.routes');
const productRoutes = require('./routes/product.routes');
const creditNoteRoutes = require('./routes/credit-note.routes');
const debitNoteRoutes = require('./routes/debit-note.routes');
const remissionGuideRoutes = require('./routes/remission-guide.routes');
const sriRoutes = require('./routes/sri.routes');
const taxCalendarRoutes = require('./routes/tax-calendar.routes');
const fixedAssetRoutes = require('./routes/fixed-asset.routes');
const importRoutes = require('./routes/import.routes');
const adminDataRoutes = require('./routes/admin-data.routes');

// Servicios y middlewares
const { startCronJobs, processOverdueInvoices } = require('./services/cron.service');
const { protect } = require('./middleware/auth.middleware');
const { requireAdmin } = require('./middleware/admin.middleware');
const { sanitizeRequest } = require('./utils/security');

// ═══════════════════════════════════════════════════
// App
// ═══════════════════════════════════════════════════
const app = express();

// 🔧 FIX 18: explícito por si helmet cambia
app.disable('x-powered-by');

// ─── 1. Trust proxy (Render está detrás de un proxy) ─
// Necesario para que express-rate-limit identifique correctamente las IPs
app.set('trust proxy', 1);

// ─── 2. Request ID (para trazabilidad) ───────────────
// 🔧 FIX 5: cada request tiene un ID único, propagado al cliente
app.use((req, res, next) => {
  const incoming = req.headers['x-request-id'];
  req.id =
    typeof incoming === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(incoming)
      ? incoming
      : crypto.randomUUID();
  res.setHeader('X-Request-Id', req.id);
  next();
});

// ─── 3. Morgan con request ID ────────────────────────
// 🔧 FIX 6 + FIX 14: formato según entorno + companyId en logs
morgan.token('req-id', (req) => (req.id ? String(req.id).slice(0, 8) : '-'));
morgan.token('company', (req) => req.headers['x-company-id'] ? String(req.headers['x-company-id']).slice(-6) : '-');
morgan.token('safe-url', (req) => redactSensitiveUrl(req.originalUrl || req.url));

const isProd = process.env.NODE_ENV === 'production';
const morganFormat = isProd
  ? ':req-id :method :safe-url :status :response-time ms - :res[content-length]b · company=:company'
  : ':req-id :method :safe-url :status :response-time ms · company=:company';

app.use(morgan(morganFormat));

// ─── 4. CORS ─────────────────────────────────────────
// En producción solo se permite el frontend configurado (FRONTEND_URL y,
// opcionalmente, CORS_EXTRA_ORIGINS separados por coma). Localhost queda
// limitado a desarrollo/pruebas.
const normalizeOrigin = (value) => String(value || '').trim().replace(/\/+$/, '');
const envOrigins = [
  process.env.FRONTEND_URL,
  ...String(process.env.CORS_EXTRA_ORIGINS || '').split(','),
]
  .map(normalizeOrigin)
  .filter(Boolean);
const devOrigins = [
  'http://localhost:5173',
  'http://localhost:3000',
  'http://127.0.0.1:5173',
];
const allowedOrigins = [...new Set(isProd ? envOrigins : [...devOrigins, ...envOrigins])];

log('info', `Orígenes CORS permitidos: ${allowedOrigins.join(', ') || '(ninguno)'}`);
if (isProd && !process.env.FRONTEND_URL) {
  log('warn', '⚠️  FRONTEND_URL no configurada en producción. El frontend en Vercel será rechazado.');
}
if (isProd && envOrigins.some((origin) => !origin.startsWith('https://'))) {
  log('warn', '⚠️  Hay orígenes CORS de producción sin HTTPS.');
}

app.use(
  cors({
    origin: function (origin, callback) {
      // Postman, curl, mobile apps → sin origin
      if (!origin) return callback(null, true);

      const normalized = normalizeOrigin(origin);
      if (allowedOrigins.includes(normalized)) {
        return callback(null, true);
      }

      log('warn', `CORS rechazado: ${origin}`);
      // 🔧 FIX 4: usar status 403 en lugar de 500
      const err = new Error('CORS no permite este origen');
      err.status = 403;
      err.code = 'CORS_REJECTED';
      return callback(err, false);
    },
    credentials: false, // la API usa tokens Bearer, no cookies de sesión
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Company-Id',
      'X-Request-Id', // 🔧 FIX: permitir propagación
    ],
    exposedHeaders: ['X-Request-Id', 'X-Backup-Checksum', 'X-Template-Filename', 'Content-Disposition'], // el cliente puede leerlos
    maxAge: 86400, // cachear preflight 24h
  })
);

// ─── 5. Helmet (después de CORS) ─────────────────────
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'none'"],
        frameAncestors: ["'none'"],
      },
    },
    referrerPolicy: { policy: 'no-referrer' },
    hsts: { maxAge: 63072000, includeSubDomains: true, preload: true },
  })
);
app.use((req, res, next) => {
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  next();
});

// Evitar que respuestas autenticadas de la API queden en cachés intermedias.
app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

// ─── 5.1 Compresión gzip de respuestas JSON ──────────
// Reduce el peso de listados y reportes en redes lentas/móviles.
app.use((req, res, next) => {
  const acceptsGzip = /\bgzip\b/i.test(String(req.headers['accept-encoding'] || ''));
  if (!acceptsGzip || req.method === 'HEAD') return next();
  const originalJson = res.json.bind(res);
  res.json = (body) => {
    if (res.headersSent || res.statusCode === 204 || res.statusCode === 304) {
      return originalJson(body);
    }
    try {
      const payload = JSON.stringify(body);
      if (typeof payload !== 'string' || payload.length < 1024) return originalJson(body);
      if (res.getHeader('Content-Encoding')) return originalJson(body);
      const compressed = zlib.gzipSync(payload, { level: 6 });
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Length', compressed.length);
      res.setHeader('Vary', 'Accept-Encoding');
      return res.end(compressed);
    } catch {
      return originalJson(body);
    }
  };
  next();
});

// ─── 6. Rate limiting ────────────────────────────────
// 🔧 FIX 7 + 12: bump global a 500/15min, limiter estricto para login
const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: parseInt(process.env.RATE_LIMIT_MAX || '500', 10), // configurable
  message: {
    message: 'Demasiadas peticiones. Intenta más tarde.',
    code: 'RATE_LIMIT_GLOBAL',
  },
  standardHeaders: true,
  legacyHeaders: false,
  // Dashboard tiene su propio limiter más permisivo
  skip: (req) => req.path.startsWith('/dashboard'),
});
app.use('/api', globalLimiter);

// Login limiter más estricto (anti brute force)
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20, // 20 intentos cada 15 min por IP
  message: {
    message: 'Demasiados intentos de inicio de sesión. Espera 15 minutos.',
    code: 'RATE_LIMIT_LOGIN',
  },
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true, // solo cuenta los fallidos
});
app.use('/api/auth/login', loginLimiter);

// Limiter para recuperación de contraseña (evita enumeración/spam de correos)
const recoveryLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: {
    message: 'Demasiados intentos de recuperación. Espera 15 minutos.',
    code: 'RATE_LIMIT_RECOVERY',
  },
  standardHeaders: true,
  legacyHeaders: false,
});
app.use('/api/auth/forgot-password', recoveryLimiter);
app.use('/api/auth/reset-password', recoveryLimiter);

// Limiter para registro público (evita creación masiva de cuentas)
const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: parseInt(process.env.RATE_LIMIT_REGISTER || '10', 10),
  message: {
    message: 'Demasiados registros desde esta conexión. Intenta más tarde.',
    code: 'RATE_LIMIT_REGISTER',
  },
  standardHeaders: true,
  legacyHeaders: false,
});
app.use('/api/auth/register', registerLimiter);

// Limiter para renovación de sesión (evita extensión masiva de tokens)
const refreshLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  message: {
    message: 'Demasiadas renovaciones de sesión. Espera unos minutos.',
    code: 'RATE_LIMIT_REFRESH',
  },
  standardHeaders: true,
  legacyHeaders: false,
});
app.use('/api/auth/refresh', refreshLimiter);

// Limiter para cambio de contraseña (verificación de contraseña actual)
const passwordChangeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: {
    message: 'Demasiados intentos de cambio de contraseña. Espera 15 minutos.',
    code: 'RATE_LIMIT_PASSWORD',
  },
  standardHeaders: true,
  legacyHeaders: false,
});
app.use('/api/auth/me/password', passwordChangeLimiter);

// ─── 7. Body parser ──────────────────────────────────
// 🔧 FIX 2: bump a 1MB para payloads de facturas complejas
// Query parser simple: evita objetos anidados (?status[$ne]=x) en req.query.
app.set('query parser', 'simple');
// Escapa <, > y & en JSON para evitar XSS si se incrusta en HTML.
app.set('json escape', true);
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false, limit: '1mb' }));
// Sanitiza body/query/params: elimina operadores NoSQL ($, .) y claves de
// prototype pollution antes de llegar a los handlers.
app.use(sanitizeRequest);

// ─── 8. Health checks ────────────────────────────────
// 🔧 FIX 8: health con info útil para monitoring
app.get('/health', (req, res) => {
  res.status(200).json({
    status: 'OK',
    uptime: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
    version: '1.0.0',
  });
});

// Health check detallado (incluye estado de DB) sin exponer detalles internos
app.get('/health/deep', (req, res) => {
  const dbReady = mongoose.connection.readyState === 1;
  const dbState = {
    0: 'disconnected',
    1: 'connected',
    2: 'connecting',
    3: 'disconnecting',
  }[mongoose.connection.readyState] || 'unknown';

  res.status(dbReady ? 200 : 503).json({
    status: dbReady ? 'OK' : 'DEGRADED',
    db: { state: dbState },
    uptime: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

// Alias para compatibilidad con versiones anteriores
app.get('/api/health', (req, res) => {
  res.status(200).json({ status: 'OK', timestamp: new Date().toISOString() });
});

// Root info (sin datos personales ni detalles internos)
app.get('/', (req, res) => {
  res.status(200).json({
    name: 'ContadorApp API',
    version: '1.0.0',
    status: 'online',
  });
});

// ─── 9. Rutas de la API ──────────────────────────────
app.use('/api/auth', authRoutes);
app.use('/api/companies', companyRoutes);
app.use('/api/certificates', certificateRoutes);
app.use('/api/contacts', contactRoutes);
app.use('/api/invoices', invoiceRoutes);
app.use('/api/invoices', rideRoutes);
app.use('/api/facturas', facturaRoutes);
app.use('/api/retentions', retentionRoutes);
app.use('/api/accounts', accountRoutes);
app.use('/api/journal', journalRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/bank', bankRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/products', productRoutes);
app.use('/api/credit-notes', creditNoteRoutes);
app.use('/api/debit-notes', debitNoteRoutes);
app.use('/api/remission-guides', remissionGuideRoutes);
app.use('/api/sri', sriRoutes);
app.use('/api/tax-calendar', taxCalendarRoutes);
app.use('/api/fixed-assets', fixedAssetRoutes);
app.use('/api/import', importRoutes);
app.use('/api/admin/data', adminDataRoutes);

// ─── 10. Admin: trigger manual de cron ───────────────
// 🔧 FIX 11: endpoint para forzar el proceso de vencidas
app.post('/api/admin/cron/run-overdue', protect, requireAdmin, async (req, res, next) => {
  try {
    log('info', `Cron manual triggered por ${req.user.email}`);
    const stats = await processOverdueInvoices();
    res.json({ message: 'Proceso ejecutado', stats });
  } catch (err) {
    next(err);
  }
});

// ─── 11. 404 handler ─────────────────────────────────
// 🔧 FIX 16: distinguir API de otras rutas
app.use((req, res) => {
  const isApi = req.originalUrl.startsWith('/api');
  res.status(404).json({
    message: isApi ? 'Endpoint no encontrado' : 'Ruta no encontrada',
    code: 'NOT_FOUND',
    requestId: req.id,
  });
});

// ─── 12. Error handler ───────────────────────────────
// 🔧 FIX 3 + 17: status codes correctos por tipo de error
app.use((err, req, res, next) => {
  const requestId = req.id || 'unknown';
  const requestCtx = `${req.method} ${redactSensitiveUrl(req.originalUrl)}`;

  // Defaults
  let status = err.status || err.statusCode || 500;
  let message = err.message || 'Error interno del servidor';
  let code = err.code || 'INTERNAL_ERROR';

  // ─── Tipado de errores ───
  if (err.name === 'CastError') {
    status = 400;
    message = `ID inválido: ${err.value}`;
    code = 'INVALID_ID';
  } else if (err.name === 'ValidationError') {
    status = 400;
    const errors = Object.values(err.errors || {}).map((e) => e.message);
    message = errors.length > 0 ? errors.join('; ') : 'Error de validación';
    code = 'VALIDATION_ERROR';
  } else if (err.code === 11000) {
    status = 409;
    const field = Object.keys(err.keyPattern || {})[0] || 'campo';
    message = `Ya existe un registro con ese ${field}`;
    code = 'DUPLICATE_KEY';
  } else if (err.name === 'JsonWebTokenError') {
    status = 401;
    message = 'Token inválido';
    code = 'INVALID_TOKEN';
  } else if (err.name === 'TokenExpiredError') {
    status = 401;
    message = 'Token expirado';
    code = 'TOKEN_EXPIRED';
  } else if (err.name === 'MulterError') {
    status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    message = `Error de archivo: ${err.message}`;
    code = err.code || 'MULTER_ERROR';
  } else if (err.message === 'CORS no permite este origen') {
    status = 403;
    code = 'CORS_REJECTED';
  } else if (err.type === 'entity.too.large') {
    status = 413;
    message = 'El payload excede el tamaño máximo permitido';
    code = 'PAYLOAD_TOO_LARGE';
  } else if (err.type === 'entity.parse.failed') {
    status = 400;
    message = 'JSON malformado en el body';
    code = 'INVALID_JSON';
  }

  // ─── Logging ───
  const logLevel = status >= 500 ? 'error' : 'warn';
  log(logLevel, `[${String(requestId).slice(0, 8)}] ${requestCtx} → ${status} · ${code} · ${message}`);

  if (status >= 500 && !isProd) {
    console.error('   Stack:', err.stack);
  }

  // ─── Respuesta al cliente ───
  const responseBody = {
    message,
    code,
    requestId,
  };

  // En prod, no filtrar detalles internos de errores 500
  if (isProd && status >= 500 && !err.status) {
    responseBody.message = 'Error interno del servidor';
    delete responseBody.code;
  }

  res.status(status).json(responseBody);
});

// ═══════════════════════════════════════════════════
// Seed admin inicial
// ═══════════════════════════════════════════════════
// 🔧 FIX 10: sin campos deprecated (ahora en Company)
const seedInitialAdmin = async () => {
  try {
    const adminExists = await User.findOne({ role: 'admin' });
    if (adminExists) {
      log('success', `Admin ya existe: ${adminExists.email}`);
      return;
    }

    const email = process.env.ADMIN_EMAIL;
    const password = process.env.ADMIN_PASSWORD;

    if (!email || !password) {
      log('warn', 'No existe admin. Configura ADMIN_EMAIL y ADMIN_PASSWORD en Render.');
      return;
    }

    await User.create({
      name: process.env.ADMIN_NAME || 'Administrador',
      email,
      password,
      role: 'admin',
      plan: 'business',
      planLimits: limitsForPlan('business'),
      emailVerified: true, // creado por el sistema
      // ⚠️ NO se pasan ruc/razonSocial/dirMatriz (ahora van en Company)
      // El admin los creará al entrar por primera vez en /empresas
    });

    log('success', `Admin inicial creado: ${email}`);
  } catch (error) {
    log('error', `Error creando admin inicial: ${error.message}`);
  }
};

// ═══════════════════════════════════════════════════
// Migración de planes legados (antes existía un plan gratuito)
// ═══════════════════════════════════════════════════
// - Administradores globales pasan a Business (acceso total del sistema).
// - Cuentas sin plan comercial válido quedan pendientes (plan null, límites 0).
// - Empresas de administradores se sincronizan a Business; el resto de
//   empresas legadas quedan sin plan activo (límites 0). Idempotente.
const migrateLegacyPlans = async () => {
  try {
    const legacyFilter = {
      plan: { $exists: true, $nin: [...PLAN_KEYS, null] },
    };

    const adminMigration = await User.updateMany(
      { role: 'admin', ...legacyFilter },
      { $set: { plan: 'business', planLimits: limitsForPlan('business') } }
    );
    const userMigration = await User.updateMany(
      { role: { $ne: 'admin' }, ...legacyFilter },
      { $set: { plan: null, planLimits: limitsForPlan(null) } }
    );

    const adminIds = await User.distinct('_id', { role: 'admin' });
    const adminCompanies = await Company.updateMany(
      { owner: { $in: adminIds }, ...legacyFilter },
      { $set: { plan: 'business', planLimits: limitsForPlan('business') } }
    );
    const companyMigration = await Company.updateMany(
      { ...legacyFilter },
      { $set: { plan: null, planLimits: limitsForPlan(null) } }
    );

    const total = (adminMigration.modifiedCount || 0) + (userMigration.modifiedCount || 0)
      + (adminCompanies.modifiedCount || 0) + (companyMigration.modifiedCount || 0);
    if (total > 0) {
      log(
        'info',
        `Planes legados migrados · admins→Business: ${adminMigration.modifiedCount || 0}, `
        + `cuentas pendientes: ${userMigration.modifiedCount || 0}, `
        + `empresas sin plan: ${companyMigration.modifiedCount || 0}`
      );
    }
  } catch (error) {
    log('warn', `No se pudieron migrar planes legados: ${error.message}`);
  }
};

// ═══════════════════════════════════════════════════
// Arranque
// ═══════════════════════════════════════════════════
const PORT = parseInt(process.env.PORT || '5000', 10);

let server = null;

connectDB()
  .then(async () => {
    await migrateLegacyPlans();
    await seedInitialAdmin();

    try {
      startCronJobs();
    } catch (e) {
      log('warn', `Cron no iniciado: ${e.message}`);
    }

    server = app.listen(PORT, () => {
      log('start', `Servidor en puerto ${PORT} · NODE_ENV=${process.env.NODE_ENV}`);
      log('info', `API: http://localhost:${PORT}/api`);
      log('info', `Health: http://localhost:${PORT}/health`);
    });
  })
  .catch((err) => {
    log('error', `Error fatal al iniciar: ${err.message}`);
    if (!isProd) console.error(err.stack);
    process.exit(1);
  });

// ═══════════════════════════════════════════════════
// Graceful shutdown
// ═══════════════════════════════════════════════════
// 🔧 FIX 9: cierre ordenado al recibir SIGTERM de Render
let isShuttingDown = false;

let forceShutdownTimer = null;

const gracefulShutdown = async (signal) => {
  if (isShuttingDown) return;
  isShuttingDown = true;

  log('warn', `${signal} recibido. Iniciando cierre ordenado...`);

  // Forzar salida si el cierre tarda más de 25s (Render mata a los 30s)
  if (!forceShutdownTimer) {
    forceShutdownTimer = setTimeout(() => {
      log('warn', 'Forzando shutdown después de 25s...');
      process.exit(1);
    }, 25000);
    if (typeof forceShutdownTimer.unref === 'function') forceShutdownTimer.unref();
  }

  // 1. Dejar de aceptar nuevas conexiones
  if (server) {
    server.close(() => {
      log('info', 'Servidor HTTP cerrado');
    });
  }

  // 2. Cerrar SMTP (opcional, podría no estar inicializado)
  try {
    const { closeTransporter } = require('./services/email.service');
    if (typeof closeTransporter === 'function') {
      await closeTransporter();
    }
  } catch (e) {
    // ignorar
  }

  // 3. Cerrar MongoDB
  try {
    await mongoose.connection.close();
    log('info', 'Conexión MongoDB cerrada');
  } catch (e) {
    log('warn', `Error cerrando MongoDB: ${e.message}`);
  }

  if (forceShutdownTimer) clearTimeout(forceShutdownTimer);
  log('success', 'Shutdown completo');
  process.exit(0);
};

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

// ═══════════════════════════════════════════════════
// Manejo de excepciones no capturadas
// ═══════════════════════════════════════════════════
process.on('unhandledRejection', (reason, promise) => {
  log('error', `Unhandled Rejection: ${reason?.message || reason}`);
  if (!isProd) console.error('   Promise:', promise);
  // NO salir del proceso (Render reiniciaría). Dejar que el health check decida.
});

process.on('uncaughtException', (error) => {
  log('error', `Uncaught Exception: ${error.message}`);
  if (!isProd) console.error(error.stack);
  // En producción, un uncaught exception es grave → cerrar ordenadamente
  if (isProd) {
    gracefulShutdown('uncaughtException');
  }
});