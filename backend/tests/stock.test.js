const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');

const { mongoose, startTestDb } = require('./helpers/test-env');
const Product = require('../models/Product');
const StockMovement = require('../models/StockMovement');
const stockService = require('../services/stock.service');

describe('Stock / inventario', () => {
  let db;
  let company;
  let user;
  let product;
  let transferMove;

  before(async () => {
    db = await startTestDb();
    company = new mongoose.Types.ObjectId();
    user = new mongoose.Types.ObjectId();
    product = await Product.create({
      company,
      code: 'P-001',
      name: 'Producto Prueba',
      type: 'product',
      unit: 'Unidad',
      price: 10,
      trackStock: true,
      stock: 10,
      warehouseStocks: [{ warehouse: 'MATRIZ', stock: 10 }],
      avgCost: 5,
      unitCost: 5,
      lastCost: 5,
    });
  });

  after(async () => {
    await db.stop();
  });

  test('moveStock salida actualiza stock, bodega, stats y movimiento', async () => {
    const res = await stockService.moveStock({
      companyId: company,
      productId: product._id,
      delta: -3,
      warehouse: 'MATRIZ',
      type: 'out',
      unitCost: 10,
      reason: 'Venta test',
      userId: user,
      stats: { kind: 'sale', quantity: 3, amount: 30 },
    });
    assert.strictEqual(res.before, 10);
    assert.strictEqual(res.after, 7);
    assert.strictEqual(res.movement.delta, -3);
    const fresh = await Product.findById(product._id).lean();
    assert.strictEqual(fresh.stock, 7);
    assert.strictEqual(fresh.warehouseStocks.find((w) => w.warehouse === 'MATRIZ').stock, 7);
    assert.strictEqual(fresh.stats.totalSold, 30);
    assert.strictEqual(fresh.stats.soldCount, 3);
    assert.strictEqual(await StockMovement.countDocuments({ company, product: product._id }), 1);
  });

  test('salida de bodega sin stock -> INSUFFICIENT_WAREHOUSE_STOCK sin cambios', async () => {
    await assert.rejects(
      () =>
        stockService.moveStock({
          companyId: company,
          productId: product._id,
          delta: -2,
          warehouse: 'SUCURSAL',
          type: 'out',
          userId: user,
        }),
      (err) => err.code === 'INSUFFICIENT_WAREHOUSE_STOCK'
    );
    const fresh = await Product.findById(product._id).lean();
    assert.strictEqual(fresh.stock, 7);
    assert.strictEqual(await StockMovement.countDocuments({ company, product: product._id }), 1);
  });

  test('salida mayor al stock total -> INSUFFICIENT_STOCK', async () => {
    await assert.rejects(
      () =>
        stockService.moveStock({
          companyId: company,
          productId: product._id,
          delta: -20,
          warehouse: 'MATRIZ',
          type: 'out',
          userId: user,
        }),
      (err) => err.code === 'INSUFFICIENT_STOCK'
    );
  });

  test('applyStockChanges hace rollback compensatorio completo', async () => {
    await assert.rejects(
      () =>
        stockService.applyStockChanges([
          {
            companyId: company,
            productId: product._id,
            delta: -2,
            warehouse: 'MATRIZ',
            type: 'out',
            stats: { kind: 'sale', quantity: 2, amount: 20 },
            userId: user,
          },
          {
            companyId: company,
            productId: product._id,
            delta: -100,
            warehouse: 'MATRIZ',
            type: 'out',
            stats: { kind: 'sale', quantity: 100, amount: 1000 },
            userId: user,
          },
        ]),
      (err) => err.code === 'INSUFFICIENT_STOCK'
    );
    const fresh = await Product.findById(product._id).lean();
    assert.strictEqual(fresh.stock, 7);
    assert.strictEqual(fresh.warehouseStocks.find((w) => w.warehouse === 'MATRIZ').stock, 7);
    assert.strictEqual(fresh.stats.totalSold, 30);
    assert.strictEqual(fresh.stats.soldCount, 3);
    assert.strictEqual(await StockMovement.countDocuments({ company, product: product._id }), 1);
  });

  test('producto sin trackStock se omite con skipUntracked', async () => {
    const service = await Product.create({
      company,
      code: 'S-001',
      name: 'Servicio',
      type: 'service',
      unit: 'Unidad',
      price: 50,
    });
    const applied = await stockService.applyStockChanges(
      [{ companyId: company, productId: service._id, delta: 5, warehouse: 'MATRIZ' }],
      { skipUntracked: true }
    );
    assert.strictEqual(applied.length, 0);
  });

  test('rollback si StockMovement.create falla restaura stock, costo y stats', async () => {
    const p2 = await Product.create({
      company,
      code: 'P-002',
      name: 'Producto Costo',
      type: 'product',
      unit: 'Unidad',
      price: 20,
      trackStock: true,
      stock: 5,
      warehouseStocks: [{ warehouse: 'MATRIZ', stock: 5 }],
      avgCost: 10,
      unitCost: 10,
      lastCost: 10,
      stats: { totalPurchased: 50, purchasedCount: 5 },
    });
    const originalCreate = StockMovement.create;
    let calls = 0;
    StockMovement.create = async (...args) => {
      calls += 1;
      if (calls === 1) throw new Error('fallo simulado de auditoria');
      return originalCreate.apply(StockMovement, args);
    };
    try {
      await assert.rejects(
        () =>
          stockService.moveStock({
            companyId: company,
            productId: p2._id,
            delta: 5,
            warehouse: 'MATRIZ',
            type: 'in',
            unitCost: 20,
            updateAvgCost: true,
            stats: { kind: 'purchase', quantity: 5, amount: 100 },
            userId: user,
          }),
        /fallo simulado/
      );
    } finally {
      StockMovement.create = originalCreate;
    }
    const fresh = await Product.findById(p2._id).lean();
    assert.strictEqual(fresh.stock, 5);
    assert.strictEqual(fresh.warehouseStocks.find((w) => w.warehouse === 'MATRIZ').stock, 5);
    assert.strictEqual(fresh.avgCost, 10);
    assert.strictEqual(fresh.unitCost, 10);
    assert.strictEqual(fresh.stats.totalPurchased, 50);
    assert.strictEqual(fresh.stats.purchasedCount, 5);
  });

  test('transferStock mantiene total y mueve bodegas', async () => {
    const res = await stockService.transferStock({
      companyId: company,
      productId: product._id,
      fromWarehouse: 'MATRIZ',
      toWarehouse: 'SUCURSAL',
      quantity: 2,
      userId: user,
    });
    transferMove = res.movement;
    assert.strictEqual(res.movement.type, 'transfer');
    assert.strictEqual(res.movement.delta, 0);
    assert.strictEqual(res.movement.before, res.movement.after);
    const fresh = await Product.findById(product._id).lean();
    assert.strictEqual(fresh.stock, 7);
    assert.strictEqual(fresh.warehouseStocks.find((w) => w.warehouse === 'MATRIZ').stock, 5);
    assert.strictEqual(fresh.warehouseStocks.find((w) => w.warehouse === 'SUCURSAL').stock, 2);
  });

  test('transferStock sin stock en origen falla y no altera bodegas', async () => {
    await assert.rejects(
      () =>
        stockService.transferStock({
          companyId: company,
          productId: product._id,
          fromWarehouse: 'SUCURSAL',
          toWarehouse: 'MATRIZ',
          quantity: 5,
          userId: user,
        }),
      (err) => Boolean(err)
    );
    const fresh = await Product.findById(product._id).lean();
    assert.strictEqual(fresh.stock, 7);
    assert.strictEqual(fresh.warehouseStocks.find((w) => w.warehouse === 'MATRIZ').stock, 5);
    assert.strictEqual(fresh.warehouseStocks.find((w) => w.warehouse === 'SUCURSAL').stock, 2);
  });

  test('StockMovement.reverse revierte transferencia y bloquea doble reversión', async () => {
    const { inverse, original } = await StockMovement.reverse(transferMove._id, {
      userId: user,
      reason: 'prueba reversión',
    });
    assert(original.isReversed);
    assert.strictEqual(inverse.type, 'transfer');
    assert.strictEqual(String(inverse.reverses), String(transferMove._id));
    assert(String(inverse.reference.label).startsWith('REV-'));
    const fresh = await Product.findById(product._id).lean();
    assert.strictEqual(fresh.stock, 7);
    assert.strictEqual(fresh.warehouseStocks.find((w) => w.warehouse === 'MATRIZ').stock, 7);
    assert.strictEqual(fresh.warehouseStocks.find((w) => w.warehouse === 'SUCURSAL').stock, 0);
    await assert.rejects(
      () => StockMovement.reverse(transferMove._id, { userId: user }),
      /ya fue reversado|reversado/i
    );
  });

  test('StockMovement.reverse revierte movimiento normal y actualiza stock', async () => {
    const outRes = await stockService.moveStock({
      companyId: company,
      productId: product._id,
      delta: -1,
      warehouse: 'MATRIZ',
      type: 'out',
      reason: 'salida manual',
      userId: user,
    });
    const { inverse } = await StockMovement.reverse(outRes.movement._id, { userId: user });
    assert.strictEqual(inverse.type, 'in');
    assert.strictEqual(inverse.delta, 1);
    const fresh = await Product.findById(product._id).lean();
    assert.strictEqual(fresh.stock, 7);
    assert.strictEqual(fresh.warehouseStocks.find((w) => w.warehouse === 'MATRIZ').stock, 7);
  });

  test('aggregateItemsByProduct agrupa y pondera costo', async () => {
    const rows = stockService.aggregateItemsByProduct([
      { product: product._id, quantity: 2, unitPrice: 10 },
      { product: { _id: product._id }, quantity: 1, unitPrice: 20 },
      { product: new mongoose.Types.ObjectId(), quantity: 3, unitPrice: 5 },
    ]);
    const row = rows.find((r) => r.productId === String(product._id));
    assert.strictEqual(row.quantity, 3);
    assert.strictEqual(row.totalAmount, 40);
    assert.strictEqual(row.weightedUnitCost, 13.3333);
  });
});
