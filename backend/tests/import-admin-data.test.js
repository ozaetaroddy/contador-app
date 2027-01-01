const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const XLSX = require('xlsx');

const { startTestDb } = require('./helpers/test-env');
const { startTestServer, apiRequest } = require('./helpers/http');
const { createUser, createTestCompany, createTestContact, createAccounts } = require('./helpers/fixtures');

const User = require('../models/User');
const Company = require('../models/Company');
const Product = require('../models/Product');
const Contact = require('../models/Contact');
const Account = require('../models/Account');
const Invoice = require('../models/Invoice');
const { signToken } = require('../middleware/auth.middleware');
const importRoutes = require('../routes/import.routes');
const adminDataRoutes = require('../routes/admin-data.routes');

const makeRuc = (seed) => {
  const base = `17${seed % 5}${String(seed).padStart(6, '0').slice(-6)}`;
  const coef = [2, 1, 2, 1, 2, 1, 2, 1, 2];
  let sum = 0;
  for (let i = 0; i < 9; i += 1) {
    let p = Number(base[i]) * coef[i];
    if (p > 9) p -= 9;
    sum += p;
  }
  const check = (10 - (sum % 10)) % 10;
  return `${base}${check}001`;
};

async function upload(baseUrl, path, { token, companyId, content, fileName, mime = 'text/csv' }) {
  const form = new FormData();
  form.append('file', new Blob([content], { type: mime }), fileName);
  const headers = { Authorization: `Bearer ${token}` };
  if (companyId) headers['X-Company-Id'] = String(companyId);
  const response = await fetch(`${baseUrl}${path}`, { method: 'POST', headers, body: form });
  const data = await response.json();
  return { status: response.status, body: data };
}

describe('Importación Excel/CSV y administración de datos', () => {
  let db;
  let importServer;
  let adminServer;
  let admin;
  let adminToken;
  let owner;
  let ownerB;
  let companyA;
  let companyB;
  let regularToken;

  before(async () => {
    db = await startTestDb();
    [importServer, adminServer] = await Promise.all([
      startTestServer('/api/import', importRoutes),
      startTestServer('/api/admin/data', adminDataRoutes),
    ]);

    admin = await User.create({
      name: 'Admin Datos',
      email: 'admin.datos@example.com',
      password: 'ClaveSegura2026*',
      role: 'admin',
      plan: 'business',
    });
    await User.updateOne({ _id: admin._id }, { $set: { passwordChangedAt: new Date(Date.now() - 10000) } });
    adminToken = signToken(admin._id);

    const first = await createTestCompany({
      ruc: makeRuc(11),
      razonSocial: 'Empresa Alfa S.A.',
      nombreComercial: 'Alfa',
    });
    owner = first.user;
    companyA = first.company;
    await User.updateOne({ _id: owner._id }, { $set: { preferences: { defaultCompanyId: companyA._id } } });

    const second = await createTestCompany({
      ruc: makeRuc(22),
      razonSocial: 'Empresa Beta S.A.',
      nombreComercial: 'Beta',
    });
    companyB = second.company;
    ownerB = second.user;

    await createAccounts(companyA._id);
    await createAccounts(companyB._id);
    await createTestContact(companyA._id);
    await Product.create({
      company: companyA._id,
      code: 'EXIST-001',
      name: 'Producto existente',
      price: 5,
    });
    await Product.create({
      company: companyB._id,
      code: 'BETA-001',
      name: 'Producto Beta',
      price: 7,
    });
    const normal = await createUser({ name: 'Contador normal', role: 'accountant' });
    regularToken = signToken(normal._id);
  });

  after(async () => {
    await Promise.all([importServer, adminServer].filter(Boolean).map((s) => s.close()));
    await db.stop();
  });

  test('el catálogo y las plantillas de importación están disponibles', async () => {
    const catalog = await apiRequest(importServer.baseUrl, 'GET', '/api/import/entities', {
      token: signToken(owner._id),
      companyId: companyA._id,
    });
    assert.strictEqual(catalog.status, 200);
    const keys = catalog.body.entities.map((e) => e.key);
    for (const key of ['products', 'contacts', 'fixed_assets', 'accounts', 'invoices', 'bank_movements', 'journal_entries']) {
      assert.ok(keys.includes(key), `falta entidad ${key}`);
    }

    const template = await apiRequest(importServer.baseUrl, 'GET', '/api/import/entities/products/template', {
      token: signToken(owner._id),
      companyId: companyA._id,
    });
    assert.strictEqual(template.status, 200);
    assert.ok(String(template.headers.get('content-type')).includes('spreadsheetml'));
    const workbook = XLSX.read(template.body, { type: 'buffer' });
    assert.ok(workbook.SheetNames.includes('Datos'));
    assert.ok(workbook.SheetNames.includes('Instrucciones'));
    const rows = XLSX.utils.sheet_to_json(workbook.Sheets.Datos, { header: 1 });
    assert.strictEqual(rows[0][0], 'Código');
    assert.strictEqual(rows[0][1], 'Nombre');
  });

  test('vista previa y confirmación de productos: omite duplicados y reporta errores', async () => {
    const csv = [
      'Código,Nombre,Tipo,Categoría,Unidad,Precio,Costo,IVA %,Stock inicial,Stock mínimo,Código de barras,Marca,Descripción,Activo',
      'IMP-001,Cuaderno universitario,Producto,Papelería,Unidad,2.50,1.20,15,100,10,7501234567890,Norma,Cuaderno 100 hojas,Sí',
      'EXIST-001,Duplicado existente,Producto,Papelería,Unidad,3,1,15,5,1,,,No',
      'IMP-002,Producto inválido,Producto,Papelería,Unidad,abc,1,15,5,1,,,No',
      'IMP-003,Servicio de diseño,Servicio,Servicios,Hora,25,0,15,0,0,,,,Sí',
      'IMP-001,Repetido en archivo,Producto,Papelería,Unidad,2,1,15,1,0,,,,No',
    ].join('\n');

    const preview = await upload(importServer.baseUrl, '/api/import/entities/products/preview', {
      token: owner ? signToken(owner._id) : adminToken,
      companyId: companyA._id,
      content: csv,
      fileName: 'productos.csv',
    });
    assert.strictEqual(preview.status, 200, JSON.stringify(preview.body));
    assert.strictEqual(preview.body.summary.totalRows, 5);
    assert.strictEqual(preview.body.summary.validRows, 2);
    assert.strictEqual(preview.body.summary.duplicateRows, 2);
    assert.strictEqual(preview.body.summary.errorRows, 1);
    const byRow = new Map(preview.body.rows.map((r) => [r.rowNumber, r]));
    assert.strictEqual(byRow.get(2).status, 'valid');
    assert.strictEqual(byRow.get(3).status, 'duplicate');
    assert.ok(byRow.get(3).errors.some((m) => m.includes('EXIST-001')));
    assert.strictEqual(byRow.get(4).status, 'error');
    assert.strictEqual(byRow.get(5).status, 'valid');

    // La vista previa no debe guardar nada.
    assert.strictEqual(await Product.countDocuments({ company: companyA._id, code: 'IMP-001' }), 0);

    const commit = await upload(importServer.baseUrl, '/api/import/entities/products/commit', {
      token: signToken(owner._id),
      companyId: companyA._id,
      content: csv,
      fileName: 'productos.csv',
    });
    assert.strictEqual(commit.status, 201, JSON.stringify(commit.body));
    assert.strictEqual(commit.body.created, 2);
    assert.strictEqual(commit.body.skipped, 2);
    assert.strictEqual(commit.body.failed, 1);
    const imported = await Product.findOne({ company: companyA._id, code: 'IMP-001' }).lean();
    assert.ok(imported);
    assert.strictEqual(imported.name, 'Cuaderno universitario');
    assert.strictEqual(imported.unit, 'Unidad');
    assert.strictEqual(imported.price, 2.5);
    assert.strictEqual(imported.taxRate, 15);
    assert.strictEqual(imported.stock, 100);
    assert.strictEqual(imported.type, 'product');
    const service = await Product.findOne({ company: companyA._id, code: 'IMP-003' }).lean();
    assert.strictEqual(service.type, 'service');
  });

  test('importación de contactos desde Excel (xlsx) con validación fiscal', async () => {
    const headers = ['Nombre', 'Tipo', 'Tipo de identificación', 'Identificación', 'Email', 'Límite de crédito', 'Días de crédito', 'Activo'];
    const rows = [
      headers,
      ['Distribuidora Andina S.A.', 'Proveedor', 'RUC', '1791251237001', 'ventas@andina.ec', '5000', '30', 'Sí'],
      ['Consumidor final', 'Cliente', '', '', '', '', '', 'Sí'],
      ['Correo inválido', 'Cliente', 'RUC', '1710034065001', 'no-es-correo', '0', '0', 'Sí'],
    ];
    const sheet = XLSX.utils.aoa_to_sheet(rows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, sheet, 'Datos');
    const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });

    const preview = await upload(importServer.baseUrl, '/api/import/entities/contacts/preview', {
      token: signToken(ownerB._id),
      companyId: companyB._id,
      content: buffer,
      fileName: 'contactos.xlsx',
      mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    assert.strictEqual(preview.status, 200, JSON.stringify(preview.body));
    // 1791251237001 ya existe en companyA, pero no en companyB: debe ser válido aquí.
    assert.strictEqual(preview.body.summary.validRows, 2);
    assert.strictEqual(preview.body.summary.errorRows, 1);

    const commit = await upload(importServer.baseUrl, '/api/import/entities/contacts/commit', {
      token: signToken(ownerB._id),
      companyId: companyB._id,
      content: buffer,
      fileName: 'contactos.xlsx',
      mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    assert.strictEqual(commit.status, 201, JSON.stringify(commit.body));
    assert.strictEqual(commit.body.created, 2);
    const contact = await Contact.findOne({ company: companyB._id, taxId: '1791251237001' }).lean();
    assert.ok(contact);
    assert.strictEqual(contact.type, 'supplier');
  });

  test('rechaza archivos sin columnas obligatorias y protege el commit por rol', async () => {
    const badCsv = 'Nombre,Precio\nSolo nombre,10\n';
    const bad = await upload(importServer.baseUrl, '/api/import/entities/products/preview', {
      token: signToken(owner._id),
      companyId: companyA._id,
      content: badCsv,
      fileName: 'mal.csv',
    });
    assert.strictEqual(bad.status, 400);
    assert.strictEqual(bad.body.code, 'IMPORT_MISSING_COLUMNS');

    // Un usuario sin acceso a la empresa no puede importar.
    const forbidden = await upload(importServer.baseUrl, '/api/import/entities/products/preview', {
      token: regularToken,
      companyId: companyA._id,
      content: badCsv,
      fileName: 'mal.csv',
    });
    assert.strictEqual(forbidden.status, 403);
  });

  test('solo el admin global puede ver el resumen y generar respaldos', async () => {
    const forbidden = await apiRequest(adminServer.baseUrl, 'GET', '/api/admin/data/overview', {
      token: regularToken,
    });
    assert.strictEqual(forbidden.status, 403);

    const overview = await apiRequest(adminServer.baseUrl, 'GET', '/api/admin/data/overview', {
      token: adminToken,
    });
    assert.strictEqual(overview.status, 200, JSON.stringify(overview.body));
    assert.strictEqual(overview.body.companies.length, 2);
    const totals = overview.body.companies.reduce((sum, c) => sum + c.totalRecords, 0);
    assert.strictEqual(overview.body.totals.records, totals);
    assert.ok(totals > 0);
    assert.ok(overview.body.users.total >= 3);

    const backupRes = await apiRequest(adminServer.baseUrl, 'GET', '/api/admin/data/backup', {
      token: adminToken,
    });
    assert.strictEqual(backupRes.status, 200);
    const backup = backupRes.body;
    assert.strictEqual(backup.format, 'contadorapp-backup');
    assert.strictEqual(backup.scope, 'all');
    assert.strictEqual(backup.companies.length, 2);
    assert.match(backup.checksum, /^[a-f0-9]{64}$/);
    assert.strictEqual(backupRes.headers.get('x-backup-checksum'), backup.checksum);
    // El respaldo no expone contraseñas ni tokens.
    for (const u of backup.users) {
      assert.strictEqual(u.password, undefined);
      assert.strictEqual(u.refreshTokens, undefined);
      assert.ok(u.email);
    }
    const productsBackup = backup.companies.find((c) => String(c.company._id) === String(companyA._id)).data.products;
    assert.ok(productsBackup.some((p) => p.code === 'IMP-001'));
    assert.ok(backup.companies.find((c) => String(c.company._id) === String(companyB._id)).data.contacts.length >= 2);
  });

  test('la purga exige confirmación y respaldo vigente, y conserva usuarios', async () => {
    const backupRes = await apiRequest(adminServer.baseUrl, 'GET', '/api/admin/data/backup', {
      token: adminToken,
    });
    const checksum = backupRes.body.checksum;

    const badPhrase = await apiRequest(adminServer.baseUrl, 'POST', '/api/admin/data/purge', {
      token: adminToken,
      body: { confirm: 'eliminar', checksum },
    });
    assert.strictEqual(badPhrase.status, 400);
    assert.strictEqual(badPhrase.body.code, 'CONFIRMATION_REQUIRED');

    const noBackup = await apiRequest(adminServer.baseUrl, 'POST', '/api/admin/data/purge', {
      token: adminToken,
      body: { confirm: 'ELIMINAR TODO' },
    });
    assert.strictEqual(noBackup.status, 400);
    assert.strictEqual(noBackup.body.code, 'BACKUP_REQUIRED');

    const stale = await apiRequest(adminServer.baseUrl, 'POST', '/api/admin/data/purge', {
      token: adminToken,
      body: { confirm: 'ELIMINAR TODO', checksum: '0'.repeat(64) },
    });
    assert.strictEqual(stale.status, 409);
    assert.strictEqual(stale.body.code, 'BACKUP_STALE');

    const usersBefore = await User.countDocuments({});
    const purge = await apiRequest(adminServer.baseUrl, 'POST', '/api/admin/data/purge', {
      token: adminToken,
      body: { confirm: 'ELIMINAR TODO', checksum },
    });
    assert.strictEqual(purge.status, 200, JSON.stringify(purge.body));
    assert.strictEqual(purge.body.companiesDeleted, 2);
    assert.ok(purge.body.totalDeleted > 0);
    assert.strictEqual(purge.body.usersRemaining, usersBefore);

    // Empresas y datos desaparecen por completo (también los soft delete).
    assert.strictEqual(await Company.countDocuments({}), 0);
    assert.strictEqual(await Product.countDocuments({}), 0);
    assert.strictEqual(await Contact.countDocuments({}), 0);
    assert.strictEqual(await Account.countDocuments({}), 0);
    assert.strictEqual(await Invoice.countDocuments({}), 0);

    // Las cuentas de usuario se conservan y se limpia la empresa predeterminada.
    const persistedAdmin = await User.findById(admin._id).lean();
    const persistedOwner = await User.findById(owner._id).lean();
    assert.ok(persistedAdmin);
    assert.ok(persistedOwner);
    assert.strictEqual(persistedOwner.preferences?.defaultCompanyId, undefined);
  });
});
