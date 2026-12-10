require('dotenv').config();
const { startCronJobs } = require('./services/cron.service');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const morgan = require('morgan');
const connectDB = require('./config/db');

const User = require('./models/User'); // 🔴 FIX #1: Faltaba esta importación

const authRoutes = require('./routes/auth.routes');
const invoiceRoutes = require('./routes/invoice.routes');
const contactRoutes = require('./routes/contact.routes');
const dashboardRoutes = require('./routes/dashboard.routes');
const companyRoutes = require('./routes/company.routes');
const retentionRoutes = require('./routes/retention.routes');
const accountRoutes = require('./routes/account.routes');
const journalRoutes = require('./routes/journal.routes');
const reportRoutes = require('./routes/report.routes');
const bankRoutes = require('./routes/bank.routes');
const rideRoutes = require('./routes/ride.routes');


const app = express();

// 🔴 FIX #2: Render (y cualquier proxy) envía X-Forwarded-For
app.set('trust proxy', 1);

// Seguridad
app.use(helmet());
app.use(morgan('dev'));

const allowedOrigins = [
  'http://localhost:5173',
  process.env.FRONTEND_URL,
].filter(Boolean);

app.use(cors({
  origin: function (origin, callback) {
    if (!origin) return callback(null, true);
    if (allowedOrigins.indexOf(origin) === -1) {
      return callback(new Error('CORS no permite este origen'), false);
    }
    return callback(null, true);
  },
  credentials: true,
}));

// Rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 200,
  message: 'Demasiadas peticiones, intenta más tarde.',
  standardHeaders: true,
  legacyHeaders: false,
});
app.use('/api', limiter);

app.use(express.json({ limit: '10kb' }));

// Rutas
app.use('/api/auth', authRoutes);
app.use('/api/invoices', invoiceRoutes);
app.use('/api/contacts', contactRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/companies', companyRoutes);
app.use('/api/retentions', retentionRoutes);
app.use('/api/accounts', accountRoutes);
app.use('/api/journal', journalRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api', rideRoutes);      // /api/invoices/:id/ride y /api/invoices/:id/xml
app.use('/api/bank', bankRoutes);

// Manejo de errores
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(err.status || 500).json({
    message: err.message || 'Error interno del servidor',
  });
});

// Health check
app.get('/health', (req, res) => res.status(200).send('OK'));

// ─── Auto-seed del admin ──────────────────────────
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

// ─── Arranque ─────────────────────────────────────
const PORT = process.env.PORT || 5000;

connectDB()
  .then(async () => {
    await seedInitialAdmin();
    startCronJobs();
    app.listen(PORT, () => console.log(`Servidor en puerto ${PORT}`));
  })
  .catch((err) => {
    console.error('❌ Error fatal al iniciar:', err.message);
    process.exit(1);
  });