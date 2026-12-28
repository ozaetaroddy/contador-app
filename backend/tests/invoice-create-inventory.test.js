const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');

const { startTestDb } = require('./helpers/test-env');
const { startTestServer, apiRequest } = require('./helpers/http');
const {
  createTestCompany,
  createTestContact,
  VALID_RUCS,
} = require('./helpers/fixtures');

const Product = require('../models/Product');
const StockMovement = require('../models/StockMovement');
const Invoice = require('../models/Invoice');
const Sequence = require('../models/Sequence');
const { signToken } = require('../middleware/auth.middleware');
const invoiceRoutes = require('../routes/invoice.routes');

describe('POST /api/invoices — inventario de compras y ventas', () => {
  let db;
  let server;
  let user;
  let company;
  let client;
  let supplier;
  let token;

  before(async () => {
    db = await startTestDb();
    server = await startTestServer('/api/invoices', invoiceRoutes);
    ({ user, company } = await createTestCompany());
    client = await createTestContact(company._id);
    supplier = await createTestContact(company._id, {
      name: 'Proveedor Prueba S.A.',
      tradeName: 'Proveedor Prueba',
      type: 'supplier',
      taxId: VALID_RUCS.company,
    });
    await require('../models/User').updateOne(
      { _id: user._id },
      { $set: { passwordChangedAt: new Date(Date.now() - 10000) } }
    );
    token = signToken(user._id);
  });

  after(async () => {
    if (server) await server.close();
    await db.stop();
  });

  test('registrar compra con campos extra del editor y auto-inventariar la línea', async () => {
    const { status, body } = await apiRequest(server.baseUrl, 'POST', '/api/invoices', {
      token,
      companyId: company._id,
      body: {
        type: 'purchase',
        date: new Date().toISOString(),
        contact: supplier._id,
        paymentMethod: 'transfer',
        items: [
          {
            description: 'Laptop de prueba',
            quantity: 3,
            unitPrice: 100,
            discount: 0,
            taxRate: 15,
            weight: 2.5,
            lotNumber: 'LOTE-01',
            expiryDate: '2027-01-01',
          },
        ],
      },
    });

    assert.strictEqual(status, 201, body?.message);
    assert.strictEqual(body.total, 345);
    assert.ok(body.items[0].product, 'la línea de compra debe quedar vinculada a un producto');

    const product = await Product.findOne({
      _id: body.items[0].product,
      company: company._id,
    });
    assert.ok(product, 'debe existir el producto inventariado');
    assert.strictEqual(product.trackStock, true);
    assert.strictEqual(product.stock, 3);
    assert.strictEqual(product.unitCost, 100);

    const movement = await StockMovement.findOne({
      company: company._id,
      product: product._id,
      type: 'in',
    });
    assert.ok(movement, 'debe registrarse la entrada de inventario');
    assert.strictEqual(movement.quantity, 3);
    assert.strictEqual(movement.after, 3);
  });

  test('venta con producto existente descuenta stock', async () => {
    const product = await Product.create({
      company: company._id,
      code: 'SKU-TEST-1',
      name: 'Producto con stock',
      price: 50,
      unitCost: 30,
      taxRate: 15,
      trackStock: true,
      stock: 5,
      warehouseStocks: [{ warehouse: 'MATRIZ', stock: 5 }],
    });

    const { status, body } = await apiRequest(server.baseUrl, 'POST', '/api/invoices', {
      token,
      companyId: company._id,
      body: {
        type: 'sale',
        date: new Date().toISOString(),
        contact: client._id,
        items: [
          {
            product: product._id,
            productCode: product.code,
            description: product.name,
            quantity: 2,
            unitPrice: 50,
            discount: 0,
            taxRate: 15,
          },
        ],
      },
    });

    assert.strictEqual(status, 201, body?.message);
    const fresh = await Product.findById(product._id);
    assert.strictEqual(fresh.stock, 3);
    const out = await StockMovement.findOne({
      company: company._id,
      product: product._id,
      type: 'out',
    });
    assert.ok(out);
    assert.strictEqual(out.quantity, 2);
  });

  test('venta con línea libre crea producto inventariado y registra la salida', async () => {
    const { status, body } = await apiRequest(server.baseUrl, 'POST', '/api/invoices', {
      token,
      companyId: company._id,
      body: {
        type: 'sale',
        date: new Date().toISOString(),
        contact: client._id,
        items: [
          {
            description: 'Servicio de instalación',
            quantity: 2,
            unitPrice: 50,
            discount: 0,
            taxRate: 15,
          },
        ],
      },
    });

    assert.strictEqual(status, 201, body?.message);
    assert.ok(body.items[0].product);
    const product = await Product.findById(body.items[0].product);
    assert.ok(product);
    assert.strictEqual(product.trackStock, true);
    assert.strictEqual(product.stock, 0);

    const movements = await StockMovement.find({
      company: company._id,
      product: product._id,
    }).sort({ createdAt: 1 });
    assert.strictEqual(movements.length, 2);
    assert.strictEqual(movements[0].type, 'initial');
    assert.strictEqual(movements[1].type, 'out');
    assert.strictEqual(movements[1].quantity, 2);
  });

  test('compra guarda número de factura manual y número de autorización (49 dígitos)', async () => {
    const clave = `${'15012026'}${'01'}${'1791251237001'}${'2'}${'001'}${'002'}${'000000123'}${'12345678'}${'1'}${'5'}`;
    assert.strictEqual(clave.length, 49);
    const { status, body } = await apiRequest(server.baseUrl, 'POST', '/api/invoices', {
      token,
      companyId: company._id,
      body: {
        type: 'purchase',
        date: new Date().toISOString(),
        contact: supplier._id,
        manualInvoiceNumber: '001-002-000000123',
        numeroAutorizacion: clave,
        items: [
          {
            description: 'Servicio profesional',
            quantity: 1,
            unitPrice: 100,
            discount: 0,
            taxRate: 15,
          },
        ],
      },
    });

    assert.strictEqual(status, 201, body?.message);
    assert.strictEqual(body.manualInvoiceNumber, '001-002-000000123');
    assert.strictEqual(body.numeroAutorizacion, clave);
    assert.strictEqual(body.claveAcceso, clave);

    const fresh = await require('../models/Invoice').findById(body._id).lean();
    assert.strictEqual(fresh.manualInvoiceNumber, '001-002-000000123');
    assert.strictEqual(fresh.numeroAutorizacion, clave);
    assert.strictEqual(fresh.claveAcceso, clave);
  });

  test('compra permite número de autorización corto y editar campos manuales', async () => {
    const { status, body } = await apiRequest(server.baseUrl, 'POST', '/api/invoices', {
      token,
      companyId: company._id,
      body: {
        type: 'purchase',
        date: new Date().toISOString(),
        contact: supplier._id,
        manualInvoiceNumber: 'FAC-001',
        numeroAutorizacion: '1234567890',
        items: [
          {
            description: 'Insumo',
            quantity: 1,
            unitPrice: 10,
            discount: 0,
            taxRate: 15,
          },
        ],
      },
    });
    assert.strictEqual(status, 201, body?.message);
    assert.strictEqual(body.manualInvoiceNumber, 'FAC-001');
    assert.strictEqual(body.numeroAutorizacion, '1234567890');
    assert.ok(!body.claveAcceso, 'una autorización corta no debe llenar claveAcceso');

    const upd = await apiRequest(server.baseUrl, 'PUT', `/api/invoices/${body._id}`, {
      token,
      companyId: company._id,
      body: {
        manualInvoiceNumber: 'FAC-002',
        numeroAutorizacion: '999',
      },
    });
    assert.strictEqual(upd.status, 200, upd.body?.message);
    assert.strictEqual(upd.body.manualInvoiceNumber, 'FAC-002');
    assert.strictEqual(upd.body.numeroAutorizacion, '999');
  });

  test('venta ignora los campos manuales exclusivos de compras', async () => {
    const { status, body } = await apiRequest(server.baseUrl, 'POST', '/api/invoices', {
      token,
      companyId: company._id,
      body: {
        type: 'sale',
        date: new Date().toISOString(),
        contact: client._id,
        manualInvoiceNumber: 'NO-APLICA',
        numeroAutorizacion: `${'15012026'}${'01'}${'1791251237001'}${'2'}${'001'}${'002'}${'000000123'}${'12345678'}${'1'}${'5'}`,
        items: [
          {
            description: 'Venta de prueba',
            quantity: 1,
            unitPrice: 20,
            discount: 0,
            taxRate: 15,
          },
        ],
      },
    });
    assert.strictEqual(status, 201, body?.message);
    assert.ok(!body.manualInvoiceNumber);
    assert.ok(!body.numeroAutorizacion);
    assert.ok(!body.claveAcceso);
  });

  test('venta sin stock suficiente responde error de inventario', async () => {
    const product = await Product.create({
      company: company._id,
      code: 'SKU-TEST-0',
      name: 'Producto agotado',
      price: 10,
      unitCost: 5,
      taxRate: 15,
      trackStock: true,
      stock: 0,
    });

    const { status, body } = await apiRequest(server.baseUrl, 'POST', '/api/invoices', {
      token,
      companyId: company._id,
      body: {
        type: 'sale',
        date: new Date().toISOString(),
        contact: client._id,
        items: [
          {
            product: product._id,
            description: product.name,
            quantity: 1,
            unitPrice: 10,
            discount: 0,
            taxRate: 15,
          },
        ],
      },
    });

    assert.strictEqual(status, 400);
    assert.strictEqual(body.code, 'STOCK_ERROR');
  });

  test('la numeración automática salta números ya ocupados en la empresa', async () => {
    await Invoice.init();
    const next = await Sequence.peek(company, 'FACTURA');
    const ocupado = next.nextFormatted;
    await Invoice.create({
      company: company._id,
      type: 'purchase',
      number: ocupado,
      date: new Date(),
      contact: supplier._id,
      items: [{ description: 'Número ocupado', quantity: 1, unitPrice: 1, discount: 0, taxRate: 0 }],
      subtotal: 1,
      taxTotal: 0,
      total: 1,
    });

    const { status, body } = await apiRequest(server.baseUrl, 'POST', '/api/invoices', {
      token,
      companyId: company._id,
      body: {
        type: 'sale',
        date: new Date().toISOString(),
        contact: client._id,
        items: [{ description: 'Venta tras número ocupado', quantity: 1, unitPrice: 10, discount: 0, taxRate: 0 }],
      },
    });
    assert.strictEqual(status, 201, body?.message);
    assert.notStrictEqual(body.number, ocupado);
    assert.ok(body.number > ocupado, `se esperaba un número mayor a ${ocupado}, se obtuvo ${body.number}`);
  });
});
