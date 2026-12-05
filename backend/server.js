require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const morgan = require('morgan');
const connectDB = require('./config/db');

const authRoutes = require('./routes/auth.routes');
const invoiceRoutes = require('./routes/invoice.routes');
const contactRoutes = require('./routes/contact.routes');
const dashboardRoutes = require('./routes/dashboard.routes');

const app = express();

// Conexión a MongoDB Atlas
connectDB();

// Seguridad y utilidades
app.use(helmet());
app.use(morgan('dev'));

// CORS: Permitir solo el dominio del frontend en producción
const allowedOrigins = [
  'http://localhost:5173', // Vite dev
  process.env.FRONTEND_URL // Dominio de Vercel (se configura en Render)
].filter(Boolean);

app.use(cors({
  origin: function (origin, callback) {
    if (!origin) return callback(null, true); // Permitir Postman/curl en desarrollo
    if (allowedOrigins.indexOf(origin) === -1) {
      const msg = 'El CORS policy no permite acceso desde este origen.';
      return callback(new Error(msg), false);
    }
    return callback(null, true);
  },
  credentials: true
}));

// Rate limiting global
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutos
  max: 200, // límite por IP
  message: 'Demasiadas peticiones, intenta más tarde.'
});
app.use('/api', limiter);

app.use(express.json({ limit: '10kb' })); // Limitar tamaño del body

// Rutas
app.use('/api/auth', authRoutes);
app.use('/api/invoices', invoiceRoutes);
app.use('/api/contacts', contactRoutes);
app.use('/api/dashboard', dashboardRoutes);

// Manejo centralizado de errores
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(err.status || 500).json({
    message: err.message || 'Error interno del servidor'
  });
});

// Health check para Render
app.get('/health', (req, res) => res.status(200).send('OK'));

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`Servidor en puerto ${PORT}`));