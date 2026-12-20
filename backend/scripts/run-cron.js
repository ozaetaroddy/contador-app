// scripts/run-cron.js
// Ejecuta manualmente el proceso de facturas vencidas.

require('dotenv').config();
const mongoose = require('mongoose');
const { processOverdueInvoices } = require('../services/cron.service');

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log('⏰ Ejecutando proceso de vencidas manualmente...');

  const stats = await processOverdueInvoices();
  console.log('✅ Resultado:', JSON.stringify(stats, null, 2));

  await mongoose.disconnect();
}

main().catch((e) => { console.error(e); process.exit(1); });