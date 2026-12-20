const mongoose = require('mongoose');

// ─── Configuración ────────────────────────────────
const MAX_RETRIES = 5;
const INITIAL_RETRY_DELAY_MS = 2000; // 2s
const RETRY_MULTIPLIER = 2;          // 2s → 4s → 8s → 16s → 32s

// ─── Estado interno ──────────────────────────────
let isConnected = false;
let hasRegisteredEvents = false;
let retryCount = 0;

// ─── Log con timestamp ───────────────────────────
const log = (level, msg) => {
  const ts = new Date().toISOString();
  const prefix = {
    info: '📘',
    success: '✅',
    warn: '⚠️',
    error: '❌',
  }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](`[${ts}] ${prefix} ${msg}`);
};

// ─── Configurar listeners de eventos (una sola vez) ───
const registerEventListeners = () => {
  if (hasRegisteredEvents) return;
  hasRegisteredEvents = true;

  mongoose.connection.on('connected', () => {
    isConnected = true;
    retryCount = 0;
    log('success', `MongoDB conectado → ${mongoose.connection.host}/${mongoose.connection.name}`);
  });

  mongoose.connection.on('disconnected', () => {
    isConnected = false;
    log('warn', 'MongoDB desconectado. Mongoose intentará reconectar automáticamente.');
  });

  mongoose.connection.on('reconnected', () => {
    isConnected = true;
    log('success', 'MongoDB reconectado.');
  });

  mongoose.connection.on('error', (err) => {
    log('error', `Error de conexión MongoDB: ${err.message}`);
  });

  // Cierre limpio del proceso
  const shutdown = async (signal) => {
    log('warn', `Recibida señal ${signal}. Cerrando conexión MongoDB...`);
    try {
      await mongoose.connection.close();
      log('success', 'Conexión MongoDB cerrada correctamente.');
      process.exit(0);
    } catch (err) {
      log('error', `Error cerrando conexión: ${err.message}`);
      process.exit(1);
    }
  };

  // Solo registrar una vez por proceso
  if (!process.__mongoShutdownRegistered) {
    process.__mongoShutdownRegistered = true;
    process.on('SIGINT', () => shutdown('SIGINT'));
    process.on('SIGTERM', () => shutdown('SIGTERM'));
  }
};

// ─── Sleep helper ────────────────────────────────
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ─── Conexión principal con reintentos ───────────
const connectDB = async () => {
  if (isConnected) {
    log('info', 'Ya existe una conexión activa a MongoDB.');
    return mongoose.connection;
  }

  // Validación temprana
  if (!process.env.MONGODB_URI) {
    log('error', 'MONGODB_URI no está configurada. Deteniendo el proceso.');
    throw new Error('Falta la variable de entorno MONGODB_URI');
  }

  registerEventListeners();

  // Opciones recomendadas para producción (Mongoose 8 / Atlas M0)
  const options = {
    // Pool de conexiones: suficiente para app pequeña-mediana
    maxPoolSize: 10,
    minPoolSize: 2,

    // Timeouts para no colgar el arranque
    serverSelectionTimeoutMS: 10000, // 10s para encontrar servidor
    socketTimeoutMS: 45000,          // 45s inactividad máxima
    connectTimeoutMS: 10000,

    // Auto-reconexión (default en Mongoose 8, pero explícito)
    autoIndex: process.env.NODE_ENV !== 'production', // Indexar en dev, no en prod
    retryWrites: true,
    retryReads: true,
  };

  while (retryCount < MAX_RETRIES) {
    try {
      const startTime = Date.now();
      const conn = await mongoose.connect(process.env.MONGODB_URI, options);
      const elapsed = Date.now() - startTime;
      log('success', `Conectado en ${elapsed}ms → ${conn.connection.host}/${conn.connection.name}`);
      isConnected = true;
      retryCount = 0;
      return conn;
    } catch (error) {
      retryCount += 1;
      log(
        'error',
        `Intento ${retryCount}/${MAX_RETRIES} falló: ${error.message}`
      );

      if (retryCount >= MAX_RETRIES) {
        log('error', `Se agotaron los ${MAX_RETRIES} intentos. Abortando arranque.`);
        throw error;
      }

      const delay = INITIAL_RETRY_DELAY_MS * Math.pow(RETRY_MULTIPLIER, retryCount - 1);
      log('warn', `Reintentando en ${delay / 1000}s...`);
      await sleep(delay);
    }
  }

  throw new Error('No se pudo conectar a MongoDB después de varios intentos.');
};

// ─── Export ──────────────────────────────────────
module.exports = connectDB;
module.exports.disconnectDB = async () => {
  if (isConnected) {
    await mongoose.connection.close();
    isConnected = false;
    log('info', 'Conexión cerrada manualmente.');
  }
};