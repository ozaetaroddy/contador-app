// services/backup.service.js
// Respaldo JSON y purga controlada de datos por empresa.
//
// Reglas de negocio:
// - El respaldo incluye la empresa, todas las colecciones con campo `company`
//   y un extracto seguro de usuarios (sin contraseñas ni tokens).
// - La purga elimina empresas y datos asociados de forma irreversible.
// - Los usuarios se conservan; solo se limpia `preferences.defaultCompanyId`.
// - La purga exige el checksum del respaldo vigente para garantizar que se
//   descargó una copia antes de borrar y que los datos no cambiaron.

const crypto = require('crypto');
const mongoose = require('mongoose');

const Company = require('../models/Company');
const User = require('../models/User');

const COMPANY_MODELS = [
  { name: 'Invoice', collection: 'invoices', label: 'Facturas' },
  { name: 'Contact', collection: 'contacts', label: 'Contactos' },
  { name: 'Product', collection: 'products', label: 'Productos' },
  { name: 'FixedAsset', collection: 'fixedAssets', label: 'Activos fijos' },
  { name: 'FixedAssetDepreciation', collection: 'fixedAssetDepreciations', label: 'Depreciaciones' },
  { name: 'Account', collection: 'accounts', label: 'Cuentas contables' },
  { name: 'JournalEntry', collection: 'journalEntries', label: 'Asientos contables' },
  { name: 'BankMovement', collection: 'bankMovements', label: 'Movimientos bancarios' },
  { name: 'StockMovement', collection: 'stockMovements', label: 'Movimientos de stock' },
  { name: 'Sequence', collection: 'sequences', label: 'Secuencias' },
  { name: 'TaxObligation', collection: 'taxObligations', label: 'Obligaciones tributarias' },
  { name: 'CreditNote', collection: 'creditNotes', label: 'Notas de crédito' },
  { name: 'DebitNote', collection: 'debitNotes', label: 'Notas de débito' },
  { name: 'RemissionGuide', collection: 'remissionGuides', label: 'Guías de remisión' },
  { name: 'Retention', collection: 'retentions', label: 'Retenciones' },
].map((entry) => ({ ...entry, model: require(`../models/${entry.name}`) }));

const BACKUP_FORMAT = 'contadorapp-backup';
const BACKUP_VERSION = 1;
const USER_SAFE_FIELDS =
  'name email role plan planLimits active preferences.timezone preferences.language preferences.currency activeCompanyId createdAt updatedAt';

function checksumBackup(backup) {
  // El checksum cubre solo los datos que se van a eliminar. Los usuarios se
  // conservan y sus campos de actividad (updatedAt/lastLoginAt) cambian con
  // cada inicio de sesión; incluirlos invalidaría el respaldo innecesariamente.
  const stable = {
    format: backup.format,
    version: backup.version,
    scope: backup.scope,
    companyIds: backup.companyIds,
    companies: backup.companies,
    orphans: backup.orphans,
  };
  return crypto.createHash('sha256').update(JSON.stringify(stable)).digest('hex');
}

async function getCountsByCompany(companyIds) {
  const filter = companyIds ? { company: { $in: companyIds } } : {};
  const counts = {};
  const orphanCounts = {};
  await Promise.all(
    COMPANY_MODELS.map(async ({ collection, model }) => {
      const rows = await model.aggregate([
        { $match: filter },
        { $group: { _id: '$company', count: { $sum: 1 } } },
      ]);
      const map = new Map(rows.map((r) => [String(r._id), r.count]));
      counts[collection] = map;
      if (companyIds) {
        let perCompany = 0;
        map.forEach((n, key) => {
          if (companyIds.some((id) => String(id) === key)) perCompany += n;
        });
        const totalRes = await model.countDocuments({});
        orphanCounts[collection] = Math.max(0, totalRes - perCompany);
      } else {
        orphanCounts[collection] = 0;
      }
    })
  );
  return { counts, orphanCounts };
}

async function getOverview() {
  const companies = await Company.find({})
    .select('ruc razonSocial nombreComercial plan active deletedAt members owner createdAt')
    .sort({ createdAt: 1 })
    .lean();
  const companyIds = companies.map((c) => c._id);
  const { counts, orphanCounts } = await getCountsByCompany(companyIds.length ? companyIds : null);
  const userCount = await User.countDocuments({});
  const activeUsers = await User.countDocuments({ active: { $ne: false }, deletedAt: null });

  const rows = companies.map((company) => {
    const id = String(company._id);
    const perCollection = {};
    let total = 0;
    COMPANY_MODELS.forEach(({ collection }) => {
      const n = counts[collection]?.get(id) || 0;
      perCollection[collection] = n;
      total += n;
    });
    return {
      _id: company._id,
      ruc: company.ruc,
      razonSocial: company.razonSocial,
      nombreComercial: company.nombreComercial || '',
      plan: company.plan || null,
      active: company.active !== false,
      deletedAt: company.deletedAt || null,
      memberCount: (company.members || []).length + (company.owner ? 1 : 0),
      createdAt: company.createdAt,
      counts: perCollection,
      totalRecords: total,
    };
  });

  const totals = { companies: rows.length, records: 0, orphanRecords: 0 };
  rows.forEach((r) => { totals.records += r.totalRecords; });
  const orphansByCollection = {};
  COMPANY_MODELS.forEach(({ collection }) => {
    const n = orphanCounts[collection] || 0;
    if (n > 0) orphansByCollection[collection] = n;
    totals.orphanRecords += n;
  });

  return {
    companies: rows,
    totals,
    orphans: { total: totals.orphanRecords, byCollection: orphansByCollection },
    users: { total: userCount, active: activeUsers },
    collections: COMPANY_MODELS.map(({ collection, label }) => ({ key: collection, label })),
    destructive: true,
  };
}

async function buildBackup({ companyIds } = {}) {
  const scope = Array.isArray(companyIds) && companyIds.length ? 'companies' : 'all';
  let ids = null;
  if (scope === 'companies') {
    ids = companyIds
      .filter((id) => mongoose.Types.ObjectId.isValid(id))
      .map((id) => new mongoose.Types.ObjectId(id));
    if (!ids.length) throw Object.assign(new Error('No se indicaron empresas válidas para el respaldo'), { status: 400 });
  }

  const companyFilter = ids ? { _id: { $in: ids } } : {};
  const companies = await Company.find(companyFilter).sort({ createdAt: 1 }).lean();
  const dataFilter = ids ? { company: { $in: ids } } : {};

  const collectionsData = {};
  await Promise.all(
    COMPANY_MODELS.map(async ({ collection, model }) => {
      // Incluye registros eliminados lógicamente (soft delete) para una copia fiel.
      collectionsData[collection] = await model.find(dataFilter).lean();
    })
  );

  const companyDocIds = new Set(companies.map((c) => String(c._id)));
  const byCompany = new Map(
    companies.map((company) => [
      String(company._id),
      {
        company,
        data: Object.fromEntries(COMPANY_MODELS.map(({ collection }) => [collection, []])),
        counts: Object.fromEntries(COMPANY_MODELS.map(({ collection }) => [collection, 0])),
      },
    ])
  );
  const orphans = Object.fromEntries(COMPANY_MODELS.map(({ collection }) => [collection, []]));

  COMPANY_MODELS.forEach(({ collection }) => {
    (collectionsData[collection] || []).forEach((doc) => {
      const key = String(doc.company);
      if (byCompany.has(key)) {
        byCompany.get(key).data[collection].push(doc);
        byCompany.get(key).counts[collection] += 1;
      } else if (!companyDocIds.has(key)) {
        orphans[collection].push(doc);
      }
    });
  });

  const users = await User.find({}).select(USER_SAFE_FIELDS).lean();

  const backup = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    generatedAt: new Date().toISOString(),
    scope,
    companyIds: companies.map((c) => String(c._id)),
    companies: Array.from(byCompany.values()),
    orphans,
    users,
  };
  backup.checksum = checksumBackup(backup);
  return backup;
}

/**
 * Purga empresas y todos sus datos asociados. Conserva las cuentas de usuario.
 * @param {object} params
 * @param {string[]} [params.companyIds] Si se omite, purga TODAS las empresas y colecciones.
 */
async function purgeCompanies({ companyIds } = {}) {
  const scope = Array.isArray(companyIds) && companyIds.length ? 'companies' : 'all';
  let ids = null;
  if (scope === 'companies') {
    ids = companyIds
      .filter((id) => mongoose.Types.ObjectId.isValid(id))
      .map((id) => new mongoose.Types.ObjectId(id));
    if (!ids.length) throw Object.assign(new Error('No se indicaron empresas válidas para eliminar'), { status: 400 });
  }

  const dataFilter = ids ? { company: { $in: ids } } : {};
  const deleted = {};
  let totalDeleted = 0;

  for (const { collection, model } of COMPANY_MODELS) {
    const result = await model.deleteMany(dataFilter);
    const count = result?.deletedCount || 0;
    deleted[collection] = count;
    totalDeleted += count;
  }

  const companyResult = await Company.deleteMany(ids ? { _id: { $in: ids } } : {});
  const companiesDeleted = companyResult?.deletedCount || 0;

  // Limpiar referencias en usuarios sin eliminar cuentas.
  let usersUpdated = 0;
  try {
    const userFilter = ids
      ? { 'preferences.defaultCompanyId': { $in: ids } }
      : { 'preferences.defaultCompanyId': { $exists: true } };
    const res = await User.updateMany(userFilter, {
      $unset: { 'preferences.defaultCompanyId': '' },
    });
    usersUpdated = res?.modifiedCount || 0;
  } catch {
    /* la limpieza de referencias no debe impedir la purga */
  }

  const usersRemaining = await User.countDocuments({});

  return {
    scope,
    deleted,
    totalDeleted,
    companiesDeleted,
    usersUpdated,
    usersRemaining,
    completedAt: new Date().toISOString(),
  };
}

module.exports = {
  COMPANY_MODELS,
  BACKUP_FORMAT,
  BACKUP_VERSION,
  checksumBackup,
  getOverview,
  buildBackup,
  purgeCompanies,
};
