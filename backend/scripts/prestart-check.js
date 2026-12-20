// scripts/prestart-check.js
// Valida variables de entorno y Node antes de arrancar el server.

const REQUIRED = ['MONGODB_URI', 'JWT_SECRET'];
const RECOMMENDED = ['ENCRYPTION_KEY', 'FRONTEND_URL', 'ADMIN_EMAIL', 'ADMIN_PASSWORD'];

const missing = REQUIRED.filter((k) => !process.env[k] || !String(process.env[k]).trim());
if (missing.length > 0) {
  console.error('❌ Faltan variables REQUERIDAS:', missing.join(', '));
  console.error('   Configúralas en Render → Environment y redeploy.');
  process.exit(1);
}

const missingRec = RECOMMENDED.filter((k) => !process.env[k] || !String(process.env[k]).trim());
if (missingRec.length > 0) {
  console.warn('⚠️  Variables recomendadas ausentes:', missingRec.join(', '));
}

// Verificar versión de Node
const [major, minor] = process.version.replace('v', '').split('.').map(Number);
if (major < 24 || (major === 24 && minor < 18)) {
  console.error(`❌ Node ${process.version} no soportado. Requiere >=24.18.0`);
  process.exit(1);
}

// Verificar longitud mínima de secretos
if (process.env.JWT_SECRET && process.env.JWT_SECRET.length < 32) {
  console.warn(`⚠️  JWT_SECRET con ${process.env.JWT_SECRET.length} chars. Recomendado: 64+`);
}
if (process.env.ENCRYPTION_KEY && process.env.ENCRYPTION_KEY.length < 32) {
  console.warn(`⚠️  ENCRYPTION_KEY con ${process.env.ENCRYPTION_KEY.length} chars. Recomendado: 32+`);
}

console.log(`✅ Prestart OK · Node ${process.version} · NODE_ENV=${process.env.NODE_ENV || 'production'}`);