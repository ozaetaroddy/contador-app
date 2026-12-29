const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { startTestDb } = require('./helpers/test-env');
const { startTestServer, apiRequest } = require('./helpers/http');
const { validatePasswordStrength } = require('../utils/password');
const User = require('../models/User');
const authRoutes = require('../routes/auth.routes');
const { signToken } = require('../middleware/auth.middleware');

describe('Política de contraseñas', () => {
  test('valida longitud mínima y complejidad', () => {
    assert.ok(validatePasswordStrength('Corta1!'));
    assert.ok(validatePasswordStrength('sinmayusculas1!'));
    assert.ok(validatePasswordStrength('SINMINUSCULAS1!'));
    assert.ok(validatePasswordStrength('SinNumeros!!'));
    assert.ok(validatePasswordStrength('SinSimbolos123'));
    assert.strictEqual(validatePasswordStrength('ClaveSegura2026*'), null);
  });

  test('el modelo User y changePassword aplican la política', async () => {
    const weak = new User({
      name: 'Usuario Débil',
      email: 'debil@example.com',
      password: 'password123',
      role: 'accountant',
    });
    await assert.rejects(() => weak.validate(), /contraseña/i);

    const strong = new User({
      name: 'Usuario Fuerte',
      email: 'fuerte@example.com',
      password: 'ClaveSegura2026*',
      role: 'accountant',
    });
    await strong.validate();
    assert.throws(() => strong.changePassword('debil1234'), /contraseña/i);
    assert.doesNotThrow(() => strong.changePassword('OtraClave2026#'));
  });
});

describe('Sesiones y política de contraseñas en /api/auth', () => {
  let db;
  let server;
  let admin;
  let adminToken;

  before(async () => {
    db = await startTestDb();
    server = await startTestServer('/api/auth', authRoutes);
    admin = await User.create({
      name: 'Admin Seguridad',
      email: 'admin.security@example.com',
      password: 'Password123!',
      role: 'admin',
    });
    await User.updateOne(
      { _id: admin._id },
      { $set: { passwordChangedAt: new Date(Date.now() - 10000) } }
    );
    adminToken = signToken(admin._id);
  });

  after(async () => {
    if (server) await server.close();
    if (db) await db.stop();
  });

  test('refresh rechaza sesiones con más de 30 días absolutos', async () => {
    const oldStart = Math.floor(Date.now() / 1000) - 31 * 24 * 60 * 60;
    const oldToken = signToken(admin._id, { sessionStart: oldStart });
    const res = await apiRequest(server.baseUrl, 'POST', '/api/auth/refresh', {
      token: oldToken,
    });
    assert.strictEqual(res.status, 401);
    assert.strictEqual(res.body.code, 'SESSION_EXPIRED');
  });

  test('refresh renueva el token conservando el inicio de sesión original', async () => {
    const start = Math.floor(Date.now() / 1000) - 3600;
    const token = signToken(admin._id, { sessionStart: start });
    const res = await apiRequest(server.baseUrl, 'POST', '/api/auth/refresh', { token });
    assert.strictEqual(res.status, 200, res.body?.message);
    const payload = JSON.parse(
      Buffer.from(res.body.token.split('.')[1], 'base64url').toString('utf8')
    );
    assert.strictEqual(payload.sessionStart, start);
  });

  test('crear usuario exige contraseña fuerte', async () => {
    const weak = await apiRequest(server.baseUrl, 'POST', '/api/auth/users', {
      token: adminToken,
      body: {
        name: 'Usuario Débil',
        email: 'usuario.debil@example.com',
        password: 'password123',
        role: 'accountant',
      },
    });
    assert.strictEqual(weak.status, 400);
    assert.match(weak.body.message, /contraseña/i);

    const strong = await apiRequest(server.baseUrl, 'POST', '/api/auth/users', {
      token: adminToken,
      body: {
        name: 'Usuario Fuerte',
        email: 'usuario.fuerte@example.com',
        password: 'ClaveSegura2026*',
        role: 'accountant',
      },
    });
    assert.strictEqual(strong.status, 201, strong.body?.message);
  });

  test('cambiar contraseña exige la nueva política', async () => {
    const res = await apiRequest(server.baseUrl, 'PATCH', '/api/auth/me/password', {
      token: adminToken,
      body: { currentPassword: 'Password123!', newPassword: 'debil1234' },
    });
    assert.strictEqual(res.status, 400);
    assert.match(res.body.message, /contraseña/i);
  });

  test('login con correo inexistente responde igual que credenciales inválidas', async () => {
    const res = await apiRequest(server.baseUrl, 'POST', '/api/auth/login', {
      body: { email: 'no.existe@example.com', password: 'Password123!' },
    });
    assert.strictEqual(res.status, 401);
    assert.strictEqual(res.body.message, 'Credenciales inválidas');
  });
});
