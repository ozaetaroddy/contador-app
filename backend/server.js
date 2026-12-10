require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const morgan = require('morgan');

const connectDB = require('./config/db');
const User = require('./models/User');

// ─── Rutas ──────────────────────────────────────────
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

// ─── Servicios de arranque ──────────────────────────
const { startCronJobs } = require('./services/cron.service');

const app = express();

// ─── 1. Trust proxy (Render está detrás de un proxy) ─
app.set('trust proxy', 1);

// ─── 2. CORS (ANTES que helmet para que no lo sobrescriba) ─
const allowedOrigins = [
  'http://localhost:5173',
  'http://localhost:3000',
  process.env.FRONTEND_URL,
].filter(Boolean);

console.log('🌐 Orígenes CORS permitidos:', allowedOrigins);

app.use(
  cors({
    origin: function (origin, callback) {
      if (!origin) return callback(null, true); // Postman / curl
      if (allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      console.warn(`❌ CORS rechazado: ${origin}`);
      return callback(new Error('CORS no permite este origen'), false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Company-Id'],
  })
);

// ─── 3. Seguridad y logs ─────────────────────────────
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' }, // Para PDFs / XML
  })
);
app.use(morgan('dev'));

// ─── 4. Rate limiting global ─────────────────────────
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  message: 'Demasiadas peticiones, intenta más tarde.',
  standardHeaders: true,
  legacyHeaders: false,
});
app.use('/api', limiter);

// ─── 5. Body parser ─────────────────────────────────
app.use(express.json({ limit: '10kb' }));

// ─── 6. Health check (antes de las rutas) ───────────
app.get('/health', (req, res) => res.status(200).send('OK'));
app.get('/', (req, res) =>
  res.status(200).json({
    name: 'ContadorApp API',
    version: '1.0.0',
    developer: 'Roddy Ismael Ozaeta Cedeño',
    ruc: '1314899178001',
    status: 'online',
  })
);

// ─── 7. Rutas de la API ─────────────────────────────
app.use('/api/auth', authRoutes);
app.use('/api/companies', companyRoutes);
app.use('/api/certificates', certificateRoutes);
app.use('/api/contacts', contactRoutes);
app.use('/api/invoices', invoiceRoutes);
app.use('/api/invoices', rideRoutes);   // /api/invoices/:id/ride y /:id/xml
app.use('/api/facturas', facturaRoutes); // emisión al SRI
app.use('/api/retentions', retentionRoutes);
app.use('/api/accounts', accountRoutes);
app.use('/api/journal', journalRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/bank', bankRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/products', productRoutes);
app.use('/api/credit-notes', creditNoteRoutes);

// ─── 8. 404 handler para rutas no encontradas ───────
app.use((req, res) => {
  res.status(404).json({ message: `Ruta no encontrada: ${req.method} ${req.originalUrl}` });
});

// ─── 9. Manejador centralizado de errores ───────────
app.use((err, req, res, next) => {
  console.error('❌ Error:', err.stack || err.message);
  res.status(err.status || 500).json({
    message: err.message || 'Error interno del servidor',
  });
});

// ─── 10. Seed del admin inicial ─────────────────────
const seedInitialAdmin = async () => {
  try {
    const adminExists = await User.findOne({ role: 'admin' });
    if (adminExists) {
      console.log('✅ Admin ya existe en la base de datos:', adminExists.email);
      return;
    }

    const email = process.env.ADMIN_EMAIL;
    const password = process.env.ADMIN_PASSWORD;

    if (!email || !password) {
      console.warn('⚠️ No existe admin. Configura ADMIN_EMAIL y ADMIN_PASSWORD en Render.');
      return;
    }

    await User.create({
      name: process.env.ADMIN_NAME || 'Administrador',
      email,
      password,
      role: 'admin',
      ruc: process.env.ADMIN_RUC || undefined,
      razonSocial: process.env.ADMIN_RAZON_SOCIAL || undefined,
      dirMatriz: process.env.ADMIN_DIR_MATRIZ || undefined,
      establecimiento: '001',
      puntoEmision: '001',
      obligadoContabilidad: true,
    });
    console.log(`✅ Admin inicial creado: ${email}`);
  } catch (error) {
    console.error('❌ Error creando admin inicial:', error.message);
  }
};

// ─── 11. Arranque ───────────────────────────────────
const PORT = process.env.PORT || 5000;

connectDB()
  .then(async () => {
    await seedInitialAdmin();
    try {
      startCronJobs();
    } catch (e) {
      console.warn('⚠️ Cron no iniciado:', e.message);
    }
    app.listen(PORT, () => console.log(`🚀 Servidor en puerto ${PORT}`));
  })
  .catch((err) => {
    console.error('❌ Error fatal al iniciar:', err.message);
    process.exit(1);
  });

// ─── 12. Manejo de excepciones no capturadas ────────
process.on('unhandledRejection', (reason) => {
  console.error('❌ Unhandled Rejection:', reason);
});
process.on('uncaughtException', (error) => {
  console.error('❌ Uncaught Exception:', error);
  process.exit(1);
});