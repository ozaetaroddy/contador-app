// Helpers comunes para la suite de pruebas del backend.
// Usa una instancia efímera de MongoDB (mongodb-memory-server) por archivo de test.

process.env.NODE_ENV = process.env.NODE_ENV || 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(64);

const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

async function startTestDb() {
  const mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  return {
    mongod,
    async stop() {
      await mongoose.disconnect().catch(() => {});
      await mongod.stop().catch(() => {});
    },
  };
}

function createMockRes() {
  return {
    statusCode: 200,
    body: undefined,
    headers: {},
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
    send(body) {
      this.body = body;
      return this;
    },
    setHeader(key, value) {
      this.headers[String(key).toLowerCase()] = value;
      return this;
    },
    end() {
      return this;
    },
  };
}

/**
 * Invoca un handler de Express directamente con req/res simulados.
 */
async function invokeHandler(handler, overrides = {}) {
  const req = {
    method: 'GET',
    originalUrl: '/api/test',
    params: {},
    query: {},
    body: {},
    headers: {},
    ip: '127.0.0.1',
    ...overrides,
  };
  const res = createMockRes();
  let nextError = null;
  let nextCalled = false;

  await handler(req, res, (err) => {
    nextCalled = true;
    nextError = err || null;
  });

  if (nextError) throw nextError;
  return { req, res, nextCalled };
}

module.exports = {
  mongoose,
  startTestDb,
  createMockRes,
  invokeHandler,
};
