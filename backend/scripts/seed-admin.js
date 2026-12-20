// scripts/seed-admin.js
// Seed manual del admin (útil si el seed automático falló).

require('dotenv').config();
const mongoose = require('mongoose');
const User = require('../models/User');

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);

  const email = process.env.ADMIN_EMAIL;
  const password = process.env.ADMIN_PASSWORD;

  if (!email || !password) {
    console.error('❌ Configura ADMIN_EMAIL y ADMIN_PASSWORD en .env');
    process.exit(1);
  }

  const existing = await User.findOne({ email });
  if (existing) {
    console.log('⚠️  Ya existe usuario con ese email:', email);
    await mongoose.disconnect();
    return;
  }

  const user = await User.create({
    name: process.env.ADMIN_NAME || 'Administrador',
    email,
    password,
    role: 'admin',
    emailVerified: true,
  });

  console.log('✅ Admin creado:', user.email);
  await mongoose.disconnect();
}

main().catch((e) => { console.error(e); process.exit(1); });