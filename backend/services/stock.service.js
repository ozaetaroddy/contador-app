const mongoose = require('mongoose');
const Product = require('../models/Product');
const StockMovement = require('../models/StockMovement');

// ═══════════════════════════════════════════════════
// Servicio centralizado de movimientos de stock
// ═══════════════════════════════════════════════════
// Objetivos:
//  - Actualizaciones atómicas sobre el documento Product (guardas en el filtro)
//  - Actualización consistente de `warehouseStocks`
//  - Registro del StockMovement con before/after reales
//  - Rollback compensatorio si falla un movimiento o una línea intermedia
//  - Compatible con MongoDB standalone (sin requerir réplica set)

const DEFAULT_WAREHOUSE = 'MATRIZ';

const log = (level, msg) => {
  const prefix = { info: '📘', warn: '⚠️', error: '❌' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](`${prefix} [stock] ${msg}`);
};

const round4 = (n) => Math.round((Number(n) || 0) * 10000) / 10000;

/**
 * Construye la expresión de pipeline que actualiza `warehouseStocks`
 * de forma atómica (incrementa la bodega existente o la agrega si es entrada).
 */
function buildWarehouseStage(warehouse, delta) {
  const list = { $ifNull: ['$warehouseStocks', []] };
  const hasWarehouse = {
    $in: [warehouse, { $ifNull: ['$warehouseStocks.warehouse', []] }],
  };
  const mapped = {
    $map: {
      input: list,
      as: 'w',
      in: {
        $cond: [
          { $eq: ['$$w.warehouse', warehouse] },
          {
            $mergeObjects: [
              '$$w',
              {
                stock: {
                  $max: [
                    0,
                    { $round: [{ $add: ['$$w.stock', delta] }, 4] },
                  ],
                },
              },
            ],
          },
          '$$w',
        ],
      },
    },
  };

  if (delta > 0) {
    return {
      $cond: [
        hasWarehouse,
        mapped,
        {
          $concatArrays: [
            list,
            [{ warehouse, stock: round4(delta) }],
          ],
        },
      ],
    };
  }

  // Salida: si la bodega no existe (datos legacy sin warehouseStocks) no la creamos
  return { $cond: [hasWarehouse, mapped, list] };
}

/**
 * Pipeline de actualización de stock + campos derivados (avgCost, stats, auditoría).
 */
function buildStockPipeline({
  delta,
  warehouse,
  unitCost,
  updateAvgCost,
  stats,
  updatedBy,
  now,
}) {
  const set = {
    stock: {
      $max: [0, { $round: [{ $add: ['$stock', delta] }, 4] }],
    },
    updatedAt: now,
  };

  if (warehouse && delta !== 0) {
    set.warehouseStocks = buildWarehouseStage(warehouse, delta);
  }

  // Costo promedio ponderado solo en entradas con costo (compras)
  if (updateAvgCost && delta > 0 && Number(unitCost) > 0) {
    const newStockExpr = { $add: ['$stock', delta] };
    set.avgCost = {
      $round: [
        {
          $cond: [
            { $gt: [newStockExpr, 0] },
            {
              $divide: [
                {
                  $add: [
                    { $multiply: [{ $ifNull: ['$avgCost', 0] }, '$stock'] },
                    Number(unitCost) * delta,
                  ],
                },
                newStockExpr,
              ],
            },
            Number(unitCost),
          ],
        },
        4,
      ],
    };
    set.unitCost = Number(unitCost);
    set.lastCost = Number(unitCost);
  }

  if (stats) {
    const base = { $ifNull: ['$stats', {}] };
    // sign = -1 permite restar estadísticas al reversar/anular documentos
    const sign = Number(stats.sign) < 0 ? -1 : 1;
    const amountDelta = round4((stats.amount || 0) * sign);
    const quantityDelta = round4((stats.quantity || 0) * sign);
    const addExpr = (field, delta) => ({
      $max: [
        0,
        {
          $round: [
            {
              $add: [{ $ifNull: [`$stats.${field}`, 0] }, delta],
            },
            4,
          ],
        },
      ],
    });

    if (stats.kind === 'sale') {
      const extra = {
        totalSold: addExpr('totalSold', amountDelta),
        soldCount: addExpr('soldCount', quantityDelta),
      };
      if (sign > 0) extra.lastSoldAt = now;
      set.stats = { $mergeObjects: [base, extra] };
    } else if (stats.kind === 'purchase') {
      const extra = {
        totalPurchased: addExpr('totalPurchased', amountDelta),
        purchasedCount: addExpr('purchasedCount', quantityDelta),
      };
      if (sign > 0) extra.lastPurchasedAt = now;
      set.stats = { $mergeObjects: [base, extra] };
    }
  }

  if (updatedBy) set.updatedBy = updatedBy;

  return [{ $set: set }];
}

/**
 * Compensación (rollback) de un cambio ya aplicado sobre el producto.
 * Se usa para revertir el stock si falla la creación del movimiento o una
 * operación posterior (ej. guardar la factura).
 */
async function compensateProductChange({
  companyId,
  productId,
  delta,
  warehouse,
  stats,
  restoreCost,
}) {
  const now = new Date();
  const set = {
    stock: {
      $max: [0, { $round: [{ $add: ['$stock', delta] }, 4] }],
    },
    updatedAt: now,
  };

  if (warehouse && delta !== 0) {
    set.warehouseStocks = buildWarehouseStage(warehouse, delta);
  }

  if (restoreCost) {
    if (restoreCost.avgCost !== undefined) set.avgCost = Number(restoreCost.avgCost) || 0;
    if (restoreCost.unitCost !== undefined) set.unitCost = Number(restoreCost.unitCost) || 0;
    if (restoreCost.lastCost !== undefined) set.lastCost = Number(restoreCost.lastCost) || 0;
  }

  if (stats) {
    const base = { $ifNull: ['$stats', {}] };
    // Compensación: aplica el inverso exacto de lo que hizo la operación original
    const sign = Number(stats.sign) < 0 ? -1 : 1;
    const amountDelta = round4((stats.amount || 0) * sign);
    const quantityDelta = round4((stats.quantity || 0) * sign);
    const undoExpr = (field, delta) => ({
      $max: [
        0,
        {
          $round: [
            {
              $subtract: [{ $ifNull: [`$stats.${field}`, 0] }, delta],
            },
            4,
          ],
        },
      ],
    });

    if (stats.kind === 'sale') {
      set.stats = {
        $mergeObjects: [
          base,
          {
            totalSold: undoExpr('totalSold', amountDelta),
            soldCount: undoExpr('soldCount', quantityDelta),
          },
        ],
      };
    } else if (stats.kind === 'purchase') {
      set.stats = {
        $mergeObjects: [
          base,
          {
            totalPurchased: undoExpr('totalPurchased', amountDelta),
            purchasedCount: undoExpr('purchasedCount', quantityDelta),
          },
        ],
      };
    }
  }

  await Product.updateOne(
    { _id: productId, company: companyId },
    [{ $set: set }],
    { updatePipeline: true }
  );
}

/**
 * Aplica un cambio de stock a UN producto de forma atómica y registra el
 * movimiento correspondiente. Si la creación del movimiento falla, revierte
 * el cambio de stock automáticamente.
 *
 * @param {Object} op
 * @param {ObjectId|string} op.companyId
 * @param {ObjectId|string} op.productId
 * @param {number} op.delta - Variación firmada del stock total (+/-)
 * @param {string} [op.warehouse='MATRIZ']
 * @param {'in'|'out'|'adjustment'|'initial'} [op.type]
 * @param {number} [op.unitCost=0]
 * @param {string} [op.reason]
 * @param {Object} [op.reference]
 * @param {string} [op.notes]
 * @param {ObjectId|string} [op.userId]
 * @param {boolean} [op.updateAvgCost=false]
 * @param {{kind:'sale'|'purchase', quantity:number, amount:number}} [op.stats]
 * @param {Object} [op.extraMovement]
 * @param {boolean} [op.skipUntracked=false]
 * @returns {Promise<Object|null>}
 */
async function moveStock({
  companyId,
  productId,
  delta,
  warehouse = DEFAULT_WAREHOUSE,
  type,
  unitCost = 0,
  reason,
  reference,
  notes,
  userId,
  updateAvgCost = false,
  stats = null,
  extraMovement = {},
  skipUntracked = false,
}) {
  const numDelta = round4(delta);
  if (!productId || !mongoose.Types.ObjectId.isValid(productId)) {
    throw new Error('ID de producto inválido');
  }
  if (!Number.isFinite(numDelta) || numDelta === 0) {
    throw new Error('El cambio de stock debe ser distinto de cero');
  }

  const meta = await Product.findOne({
    _id: productId,
    company: companyId,
    deletedAt: null,
  })
    .select('code name unit avgCost unitCost lastCost trackStock stock')
    .lean();

  if (!meta) {
    throw new Error(`Producto no encontrado: ${productId}`);
  }
  if (!meta.trackStock) {
    if (skipUntracked) return null;
    throw new Error('Este producto no controla stock');
  }

  const filter = {
    _id: productId,
    company: companyId,
    deletedAt: null,
    trackStock: true,
  };
  if (numDelta < 0) {
    const needed = Math.abs(numDelta);
    filter.stock = { $gte: needed - 0.0001 };
    // Si el producto ya tiene desglose por bodegas, exigir stock suficiente
    // en la bodega de origen (o permitir productos legacy sin desglose).
    if (warehouse) {
      filter.$or = [
        { warehouseStocks: { $exists: false } },
        { warehouseStocks: { $size: 0 } },
        {
          warehouseStocks: {
            $elemMatch: {
              warehouse,
              stock: { $gte: needed - 0.0001 },
            },
          },
        },
      ];
    }
  }

  const now = new Date();
  const pipeline = buildStockPipeline({
    delta: numDelta,
    warehouse,
    unitCost,
    updateAvgCost,
    stats,
    updatedBy: userId || null,
    now,
  });

  const afterDoc = await Product.findOneAndUpdate(filter, pipeline, {
    new: true,
    updatePipeline: true, // Mongoose 9 exige opt-in explícito para updates con pipeline
  });

  if (!afterDoc) {
    // Diagnóstico del motivo por el cual la guarda no coincidió
    const current = await Product.findOne({
      _id: productId,
      company: companyId,
      deletedAt: null,
    })
      .select('name stock trackStock warehouseStocks')
      .lean()
      .catch(() => null);

    if (!current) throw new Error(`Producto no encontrado: ${productId}`);
    if (!current.trackStock) {
      if (skipUntracked) return null;
      throw new Error('Este producto no controla stock');
    }
    const needed = Math.abs(numDelta);
    const hasWarehouses =
      Array.isArray(current.warehouseStocks) && current.warehouseStocks.length > 0;
    const origin = hasWarehouses
      ? current.warehouseStocks.find((w) => w.warehouse === warehouse)
      : null;

    if (hasWarehouses && Number(current.stock) >= needed - 0.0001 && (!origin || origin.stock < needed - 0.0001)) {
      const err = new Error(
        `Stock insuficiente en la bodega "${warehouse}" para "${current.name}": disponible ${origin?.stock || 0}, solicitado ${needed}`
      );
      err.code = 'INSUFFICIENT_WAREHOUSE_STOCK';
      throw err;
    }

    const err = new Error(
      `Stock insuficiente para "${current.name}": disponible ${current.stock}, solicitado ${needed}`
    );
    err.code = 'INSUFFICIENT_STOCK';
    throw err;
  }

  const after = round4(afterDoc.stock);
  const before = round4(after - numDelta);
  const qty = Math.abs(numDelta);
  const movementType = type || (numDelta > 0 ? 'in' : 'out');

  const movementPayload = {
    company: companyId,
    product: productId,
    productCode: meta.code,
    productName: meta.name,
    productUnit: meta.unit,
    unit: meta.unit,
    type: movementType,
    quantity: qty,
    before,
    after,
    delta: numDelta,
    unitCost: Number(unitCost) || Number(meta.avgCost) || Number(meta.unitCost) || 0,
    reason,
    reference,
    warehouse,
    notes,
    createdBy: userId,
    ...extraMovement,
  };

  let movement;
  try {
    movement = await StockMovement.create(movementPayload);
  } catch (movErr) {
    // Rollback del cambio de stock si no se pudo auditar el movimiento
    try {
      await compensateProductChange({
        companyId,
        productId,
        delta: -numDelta,
        warehouse,
        stats,
        restoreCost: updateAvgCost
          ? {
              avgCost: meta.avgCost,
              unitCost: meta.unitCost,
              lastCost: meta.lastCost,
            }
          : null,
      });
    } catch (compErr) {
      log('error', `Rollback falló para producto ${productId}: ${compErr.message}`);
    }
    throw movErr;
  }

  return {
    movement,
    movementId: movement._id,
    productId,
    delta: numDelta,
    warehouse,
    before,
    after,
    previousCost: {
      avgCost: meta.avgCost,
      unitCost: meta.unitCost,
      lastCost: meta.lastCost,
    },
  };
}

/**
 * Aplica una lista de cambios de stock en secuencia. Si una línea falla,
 * revierte todas las anteriores (rollback compensatorio) y relanza el error.
 */
async function applyStockChanges(ops, { skipUntracked = false } = {}) {
  const applied = [];
  try {
    for (const op of ops || []) {
      if (!op) continue;
      const res = await moveStock({ ...op, skipUntracked });
      if (res) applied.push({ op, res });
    }
    return applied;
  } catch (err) {
    await revertAppliedStock(applied);
    throw err;
  }
}

/**
 * Revierte cambios de stock previamente aplicados con applyStockChanges:
 * revierte stock/bodega/stats y elimina los movimientos creados en el rollback.
 */
async function revertAppliedStock(applied) {
  for (const item of [...(applied || [])].reverse()) {
    const { op, res } = item;
    try {
      await compensateProductChange({
        companyId: op.companyId,
        productId: res.productId,
        delta: -res.delta,
        warehouse: res.warehouse,
        stats: op.stats || null,
        restoreCost: op.updateAvgCost ? res.previousCost : null,
      });
      if (res.movementId) {
        await StockMovement.deleteOne({ _id: res.movementId });
      }
    } catch (err) {
      log('error', `Error revirtiendo cambio de stock (${res.productId}): ${err.message}`);
    }
  }
}

/**
 * Transfiere stock entre bodegas de forma atómica.
 * Mantiene el stock total intacto y registra un movimiento tipo `transfer`.
 */
async function transferStock({
  companyId,
  productId,
  fromWarehouse,
  toWarehouse,
  quantity,
  reason,
  userId,
  unitCost,
  reference,
}) {
  const qty = round4(quantity);
  if (!Number.isFinite(qty) || qty <= 0) {
    throw new Error('La cantidad a transferir debe ser mayor a cero');
  }
  if (!fromWarehouse || !toWarehouse) {
    throw new Error('Debe indicar bodega de origen y destino');
  }
  if (fromWarehouse === toWarehouse) {
    throw new Error('La bodega de origen y destino deben ser diferentes');
  }

  const meta = await Product.findOne({
    _id: productId,
    company: companyId,
    deletedAt: null,
  })
    .select('code name unit avgCost unitCost trackStock stock warehouseStocks')
    .lean();
  if (!meta) throw new Error('Producto no encontrado');
  if (!meta.trackStock) throw new Error('Este producto no controla stock');

  // Compatibilidad con productos legacy sin desglose de bodegas:
  // si no existe ningún registro en warehouseStocks y se transfiere desde la
  // bodega por defecto, inicializamos esa bodega con el stock total.
  const hasAnyWarehouse = Array.isArray(meta.warehouseStocks) && meta.warehouseStocks.length > 0;
  if (
    !hasAnyWarehouse &&
    fromWarehouse === DEFAULT_WAREHOUSE &&
    Number(meta.stock) >= qty - 0.0001
  ) {
    await Product.updateOne(
      {
        _id: productId,
        company: companyId,
        deletedAt: null,
        $or: [
          { warehouseStocks: { $exists: false } },
          { warehouseStocks: { $size: 0 } },
        ],
      },
      {
        $set: {
          warehouseStocks: [{ warehouse: DEFAULT_WAREHOUSE, stock: Number(meta.stock) }],
        },
      }
    );
  }

  const filter = {
    _id: productId,
    company: companyId,
    deletedAt: null,
    trackStock: true,
    warehouseStocks: {
      $elemMatch: {
        warehouse: fromWarehouse,
        stock: { $gte: qty - 0.0001 },
      },
    },
  };

  const list = { $ifNull: ['$warehouseStocks', []] };
  const hasDest = {
    $in: [toWarehouse, { $ifNull: ['$warehouseStocks.warehouse', []] }],
  };
  const mapped = {
    $map: {
      input: list,
      as: 'w',
      in: {
        $cond: [
          { $eq: ['$$w.warehouse', fromWarehouse] },
          {
            $mergeObjects: [
              '$$w',
              {
                stock: {
                  $max: [0, { $round: [{ $subtract: ['$$w.stock', qty] }, 4] }],
                },
              },
            ],
          },
          {
            $cond: [
              { $eq: ['$$w.warehouse', toWarehouse] },
              {
                $mergeObjects: [
                  '$$w',
                  {
                    stock: { $round: [{ $add: ['$$w.stock', qty] }, 4] },
                  },
                ],
              },
              '$$w',
            ],
          },
        ],
      },
    },
  };

  const warehouseStocksExpr = {
    $cond: [
      hasDest,
      mapped,
      {
        $concatArrays: [
          mapped,
          [{ warehouse: toWarehouse, stock: qty }],
        ],
      },
    ],
  };

  const updated = await Product.findOneAndUpdate(
    filter,
    [
      {
        $set: {
          warehouseStocks: warehouseStocksExpr,
          updatedAt: new Date(),
          ...(userId ? { updatedBy: userId } : {}),
        },
      },
    ],
    { new: true, updatePipeline: true }
  );

  if (!updated) {
    const current = await Product.findOne({
      _id: productId,
      company: companyId,
      deletedAt: null,
    })
      .select('name stock trackStock warehouseStocks')
      .lean()
      .catch(() => null);
    if (!current) throw new Error('Producto no encontrado');
    if (!current.trackStock) throw new Error('Este producto no controla stock');
    const origin = (current.warehouseStocks || []).find(
      (w) => w.warehouse === fromWarehouse
    );
    const available = origin?.stock || 0;
    const err = new Error(
      `Stock insuficiente en "${fromWarehouse}": disponible ${available}, requiere ${qty}`
    );
    err.code = 'INSUFFICIENT_WAREHOUSE_STOCK';
    throw err;
  }

  const totalBefore = round4(updated.stock);
  const fallbackUnitCost =
    Number(unitCost) || Number(meta.avgCost) || Number(meta.unitCost) || 0;

  let movement;
  try {
    movement = await StockMovement.create({
      company: companyId,
      product: productId,
      productCode: meta.code,
      productName: meta.name,
      productUnit: meta.unit,
      unit: meta.unit,
      type: 'transfer',
      quantity: qty,
      before: totalBefore,
      after: totalBefore,
      delta: 0,
      unitCost: fallbackUnitCost,
      reason: reason || `Transferencia ${fromWarehouse} → ${toWarehouse}`,
      reference: reference || {
        kind: 'transfer',
        label: `TRF-${fromWarehouse}-${toWarehouse}`,
      },
      warehouse: fromWarehouse,
      transferTo: { warehouse: toWarehouse },
      createdBy: userId,
    });
  } catch (movErr) {
    // Revertir la transferencia si no se pudo auditar
    try {
      await Product.updateOne(
        { _id: productId, company: companyId },
        [
          {
            $set: {
              warehouseStocks: {
                $map: {
                  input: { $ifNull: ['$warehouseStocks', []] },
                  as: 'w',
                  in: {
                    $cond: [
                      { $eq: ['$$w.warehouse', toWarehouse] },
                      {
                        $mergeObjects: [
                          '$$w',
                          {
                            stock: {
                              $max: [
                                0,
                                { $round: [{ $subtract: ['$$w.stock', qty] }, 4] },
                              ],
                            },
                          },
                        ],
                      },
                      {
                        $cond: [
                          { $eq: ['$$w.warehouse', fromWarehouse] },
                          {
                            $mergeObjects: [
                              '$$w',
                              { stock: { $round: [{ $add: ['$$w.stock', qty] }, 4] } },
                            ],
                          },
                          '$$w',
                        ],
                      },
                    ],
                  },
                },
              },
              updatedAt: new Date(),
            },
          },
        ],
        { updatePipeline: true }
      );
    } catch (compErr) {
      log('error', `Rollback de transferencia falló (${productId}): ${compErr.message}`);
    }
    throw movErr;
  }

  return { product: updated, movement };
}

/**
 * Agrupa los ítems de un documento por producto sumando cantidades
 * (evita aplicar movimientos por duplicado cuando hay líneas repetidas).
 */
function aggregateItemsByProduct(items) {
  const map = new Map();
  for (const it of items || []) {
    if (!it || !it.product) continue;
    const rawId = it.product._id || it.product;
    const key = String(rawId);
    if (!mongoose.Types.ObjectId.isValid(key)) continue;
    const qty = Number(it.quantity) || 0;
    if (qty <= 0) continue;
    const price = Number(it.unitPrice) || 0;
    const current = map.get(key) || {
      productId: key,
      quantity: 0,
      totalAmount: 0,
    };
    current.quantity = round4(current.quantity + qty);
    current.totalAmount = round4(current.totalAmount + qty * price);
    map.set(key, current);
  }
  return [...map.values()].map((entry) => ({
    ...entry,
    weightedUnitCost:
      entry.quantity > 0 ? round4(entry.totalAmount / entry.quantity) : 0,
  }));
}

module.exports = {
  DEFAULT_WAREHOUSE,
  moveStock,
  applyStockChanges,
  revertAppliedStock,
  transferStock,
  aggregateItemsByProduct,
  compensateProductChange,
};
