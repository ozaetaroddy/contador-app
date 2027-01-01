const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');

const { startTestDb } = require('./helpers/test-env');
const { startTestServer, apiRequest } = require('./helpers/http');
const { createUser, createTestContact, VALID_RUCS } = require('./helpers/fixtures');

const User = require('../models/User');
const Company = require('../models/Company');
const Product = require('../models/Product');
const { signToken } = require('../middleware/auth.middleware');
const authRoutes = require('../routes/auth.routes');
const companyRoutes = require('../routes/company.routes');
const contactRoutes = require('../routes/contact.routes');
const productRoutes = require('../routes/product.routes');
const invoiceRoutes = require('../routes/invoice.routes');

/** Genera un RUC ecuatoriano válido (cédula + 001) a partir de una semilla. */
function makeRuc(seed) {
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
}

const companyPayload = (seed) => ({
  ruc: makeRuc(seed),
  razonSocial: `Empresa Aislada ${seed} S.A.`,
  dirMatriz: 'Av. Principal 123, Quito',
  establecimiento: '001',
  puntoEmision: '001',
  ambienteSRI: '1',
});

describe('Registro público, planes y aislamiento entre contadores', () => {
  let db;
  let authServer;
  let companyServer;
  let contactServer;
  let productServer;
  let invoiceServer;
  let admin;
  let adminToken;

  before(async () => {
    db = await startTestDb();
    [authServer, companyServer, contactServer, productServer, invoiceServer] = await Promise.all([
      startTestServer('/api/auth', authRoutes),
      startTestServer('/api/companies', companyRoutes),
      startTestServer('/api/contacts', contactRoutes),
      startTestServer('/api/products', productRoutes),
      startTestServer('/api/invoices', invoiceRoutes),
    ]);
    admin = await User.create({
      name: 'Admin SaaS',
      email: 'admin.saas@example.com',
      password: 'ClaveSegura2026*',
      role: 'admin',
      plan: 'business',
    });
    await User.updateOne(
      { _id: admin._id },
      { $set: { passwordChangedAt: new Date(Date.now() - 10000) } }
    );
    adminToken = signToken(admin._id);
  });

  after(async () => {
    await Promise.all(
      [authServer, companyServer, contactServer, productServer, invoiceServer]
        .filter(Boolean)
        .map((s) => s.close())
    );
    await db.stop();
  });

  async function register(name, email) {
    const res = await apiRequest(authServer.baseUrl, 'POST', '/api/auth/register', {
      body: {
        name,
        email,
        password: 'ClaveSegura2026*',
        acceptTerms: true,
      },
    });
    assert.strictEqual(res.status, 201, res.body?.message);
    return res.body;
  }

  async function createCompany(token, seed) {
    return apiRequest(companyServer.baseUrl, 'POST', '/api/companies', {
      token,
      body: companyPayload(seed),
    });
  }

  const registerValidation = {};

  test('registro público crea contador con plan gratuito y sin privilegios', async () => {
    const weak = await apiRequest(authServer.baseUrl, 'POST', '/api/auth/register', {
      body: { name: 'Sin Clave', email: 'debil.register@example.com', password: 'debil123', acceptTerms: true },
    });
    assert.strictEqual(weak.status, 400);

    const noTerms = await apiRequest(authServer.baseUrl, 'POST', '/api/auth/register', {
      body: { name: 'Sin Términos', email: 'sinterminos@example.com', password: 'ClaveSegura2026*', acceptTerms: false },
    });
    assert.strictEqual(noTerms.status, 400);

    const created = await register('Contador Registro', 'registro.publico@example.com');
    assert.strictEqual(created.user.role, 'accountant');
    assert.strictEqual(created.user.plan, 'free');
    assert.strictEqual(created.user.planLimits.companies, 1);
    assert.ok(created.token);
    assert.deepStrictEqual(created.companies, []);

    const dup = await apiRequest(authServer.baseUrl, 'POST', '/api/auth/register', {
      body: { name: 'Duplicado', email: 'registro.publico@example.com', password: 'ClaveSegura2026*', acceptTerms: true },
    });
    assert.strictEqual(dup.status, 400);
    assert.strictEqual(dup.body.code, 'EMAIL_IN_USE');

    const saved = await User.findOne({ email: 'registro.publico@example.com' });
    assert.strictEqual(saved.role, 'accountant');
    assert.strictEqual(saved.plan, 'free');
    assert.ok(saved.termsAcceptedAt);

    // Campos no permitidos no escalan privilegios (Joi los rechaza o se ignoran).
    const escalation = await apiRequest(authServer.baseUrl, 'POST', '/api/auth/register', {
      body: {
        name: 'Intento Admin',
        email: 'intento.admin@example.com',
        password: 'ClaveSegura2026*',
        acceptTerms: true,
        role: 'admin',
        plan: 'business',
      },
    });
    if (escalation.status === 201) {
      assert.strictEqual(escalation.body.user.role, 'accountant');
      assert.strictEqual(escalation.body.user.plan, 'free');
    } else {
      assert.strictEqual(escalation.status, 400);
    }
  });

  test('plan gratuito limita a 1 empresa y el admin puede subir a pro', async () => {
    const account = await register('Contador Límites', 'limites.empresa@example.com');
    const token = account.token;

    const first = await createCompany(token, 11);
    assert.strictEqual(first.status, 201, first.body?.message);
    assert.strictEqual(first.body.plan, 'free');

    const second = await createCompany(token, 12);
    assert.strictEqual(second.status, 403);
    assert.strictEqual(second.body.code, 'PLAN_LIMIT_COMPANIES');

    const upgrade = await apiRequest(authServer.baseUrl, 'PATCH', `/api/auth/users/${account.user.id}`, {
      token: adminToken,
      body: { plan: 'pro' },
    });
    assert.strictEqual(upgrade.status, 200, upgrade.body?.message);
    assert.strictEqual(upgrade.body.plan, 'pro');
    assert.strictEqual(upgrade.body.planLimits.companies, 3);

    const syncedCompany = await Company.findById(first.body._id).lean();
    assert.strictEqual(syncedCompany.plan, 'pro');
    assert.strictEqual(syncedCompany.planLimits.invoicesPerMonth, 500);

    const secondOk = await createCompany(token, 12);
    const thirdOk = await createCompany(token, 13);
    assert.strictEqual(secondOk.status, 201, secondOk.body?.message);
    assert.strictEqual(thirdOk.status, 201, thirdOk.body?.message);

    const fourth = await createCompany(token, 14);
    assert.strictEqual(fourth.status, 403);
    assert.strictEqual(fourth.body.code, 'PLAN_LIMIT_COMPANIES');

    // Un contador no puede cambiar su propio plan.
    const selfUpgrade = await apiRequest(authServer.baseUrl, 'PATCH', `/api/auth/users/${account.user.id}`, {
      token,
      body: { plan: 'business' },
    });
    assert.strictEqual(selfUpgrade.status, 403);

    const planInfo = await apiRequest(authServer.baseUrl, 'GET', '/api/auth/me/plan', {
      token,
      companyId: first.body._id,
    });
    assert.strictEqual(planInfo.status, 200, planInfo.body?.message);
    assert.strictEqual(planInfo.body.plan, 'pro');
    assert.strictEqual(planInfo.body.usage.companies, 3);
  });

  test('plan gratuito bloquea miembros adicionales; pro los permite', async () => {
    const owner = await register('Owner Miembros', 'miembros.owner@example.com');
    const member = await register('Invitado Miembros', 'miembros.invitado@example.com');
    const created = await createCompany(owner.token, 21);
    assert.strictEqual(created.status, 201, created.body?.message);

    const blocked = await apiRequest(
      companyServer.baseUrl,
      'POST',
      `/api/companies/${created.body._id}/members`,
      {
        token: owner.token,
        companyId: created.body._id,
        body: { email: member.user.email, role: 'assistant' },
      }
    );
    assert.strictEqual(blocked.status, 403);
    assert.strictEqual(blocked.body.code, 'PLAN_LIMIT_USERS');

    await User.updateOne({ _id: owner.user.id }, { $set: { plan: 'pro' } });
    await Company.updateOne(
      { _id: created.body._id },
      { $set: { plan: 'pro', planLimits: { invoicesPerMonth: 500, companies: 3, users: 3, products: 1000 } } }
    );

    const allowed = await apiRequest(
      companyServer.baseUrl,
      'POST',
      `/api/companies/${created.body._id}/members`,
      {
        token: owner.token,
        companyId: created.body._id,
        body: { email: member.user.email, role: 'assistant' },
      }
    );
    assert.strictEqual(allowed.status, 201, allowed.body?.message);
  });

  test('límites de productos y facturas por mes se aplican en la empresa', async () => {
    const owner = await register('Owner Límites Empresa', 'limites.empresa2@example.com');
    const created = await createCompany(owner.token, 31);
    assert.strictEqual(created.status, 201, created.body?.message);
    const companyId = created.body._id;
    const contact = await createTestContact(companyId);

    // Límite de productos reducido para probar el bloqueo sin crear 100 registros.
    await Company.updateOne({ _id: companyId }, { $set: { 'planLimits.products': 2 } });
    for (const code of ['LIM-01', 'LIM-02']) {
      const ok = await apiRequest(productServer.baseUrl, 'POST', '/api/products', {
        token: owner.token,
        companyId,
        body: { code, name: `Producto ${code}`, price: 10, trackStock: false },
      });
      assert.strictEqual(ok.status, 201, ok.body?.message);
    }
    const blockedProduct = await apiRequest(productServer.baseUrl, 'POST', '/api/products', {
      token: owner.token,
      companyId,
      body: { code: 'LIM-03', name: 'Producto LIM-03', price: 10, trackStock: false },
    });
    assert.strictEqual(blockedProduct.status, 403);
    assert.strictEqual(blockedProduct.body.code, 'PLAN_LIMIT_PRODUCTS');

    // Límite de 1 factura de venta al mes.
    await Company.updateOne({ _id: companyId }, { $set: { 'planLimits.invoicesPerMonth': 1 } });
    const invoiceBody = {
      type: 'sale',
      date: new Date().toISOString(),
      contact: contact._id,
      items: [{ description: 'Servicio de prueba', quantity: 1, unitPrice: 10, discount: 0, taxRate: 15 }],
    };
    const firstInvoice = await apiRequest(invoiceServer.baseUrl, 'POST', '/api/invoices', {
      token: owner.token,
      companyId,
      body: invoiceBody,
    });
    assert.strictEqual(firstInvoice.status, 201, firstInvoice.body?.message);
    const secondInvoice = await apiRequest(invoiceServer.baseUrl, 'POST', '/api/invoices', {
      token: owner.token,
      companyId,
      body: invoiceBody,
    });
    assert.strictEqual(secondInvoice.status, 403);
    assert.strictEqual(secondInvoice.body.code, 'PLAN_LIMIT_INVOICES');
  });

  test('dos contadores no pueden ver ni tocar las empresas, contactos, productos ni facturas del otro', async () => {
    const a = await register('Contador A', 'contador.a@example.com');
    const b = await register('Contador B', 'contador.b@example.com');
    // Ambos con plan pro para poder crear dos empresas cada uno si hace falta.
    await User.updateMany(
      { _id: { $in: [a.user.id, b.user.id] } },
      {
        $set: {
          plan: 'pro',
          planLimits: { invoicesPerMonth: 500, companies: 3, users: 3, products: 1000 },
        },
      }
    );

    const ca = await createCompany(a.token, 41);
    const cb = await createCompany(b.token, 42);
    assert.strictEqual(ca.status, 201, ca.body?.message);
    assert.strictEqual(cb.status, 201, cb.body?.message);
    const companyA = ca.body;
    const companyB = cb.body;
    await Company.updateMany(
      { _id: { $in: [companyA._id, companyB._id] } },
      { $set: { planLimits: { invoicesPerMonth: 500, companies: 3, users: 3, products: 1000 } } }
    );

    const contactA = await createTestContact(companyA._id);
    const contactB = await createTestContact(companyB._id, { taxId: '0923456784', taxType: '05', email: 'b@example.com' });
    const productA = await Product.create({
      company: companyA._id, code: 'ISO-A-1', name: 'Producto A', price: 10, trackStock: false,
    });
    await Product.create({
      company: companyB._id, code: 'ISO-B-1', name: 'Producto B', price: 10, trackStock: false,
    });
    const invA = await apiRequest(invoiceServer.baseUrl, 'POST', '/api/invoices', {
      token: a.token,
      companyId: companyA._id,
      body: {
        type: 'sale',
        date: new Date().toISOString(),
        contact: contactA._id,
        items: [{ description: 'Venta de A', quantity: 1, unitPrice: 10, discount: 0, taxRate: 15 }],
      },
    });
    assert.strictEqual(invA.status, 201, invA.body?.message);
    const invoiceAId = invA.body._id;

    // Listados: cada contador solo ve sus empresas.
    const listA = await apiRequest(companyServer.baseUrl, 'GET', '/api/companies', { token: a.token });
    const listB = await apiRequest(companyServer.baseUrl, 'GET', '/api/companies', { token: b.token });
    assert.deepStrictEqual(listA.body.map((c) => c._id), [companyA._id]);
    assert.deepStrictEqual(listB.body.map((c) => c._id), [companyB._id]);

    // B intenta acceder a la empresa A por ID.
    const getA = await apiRequest(companyServer.baseUrl, 'GET', `/api/companies/${companyA._id}`, { token: b.token });
    assert.strictEqual(getA.status, 404);

    // B intenta usar el header X-Company-Id de A en rutas de negocio.
    const contactsAsB = await apiRequest(contactServer.baseUrl, 'GET', '/api/contacts', {
      token: b.token, companyId: companyA._id,
    });
    assert.strictEqual(contactsAsB.status, 403);
    assert.strictEqual(contactsAsB.body.code, 'NOT_A_MEMBER');

    const productsAsB = await apiRequest(productServer.baseUrl, 'GET', '/api/products', {
      token: b.token, companyId: companyA._id,
    });
    assert.strictEqual(productsAsB.status, 403);

    const invoiceAsB = await apiRequest(invoiceServer.baseUrl, 'GET', `/api/invoices/${invoiceAId}`, {
      token: b.token, companyId: companyA._id,
    });
    assert.strictEqual(invoiceAsB.status, 403);

    // B intenta actualizar la empresa A.
    const putA = await apiRequest(companyServer.baseUrl, 'PUT', `/api/companies/${companyA._id}`, {
      token: b.token,
      companyId: companyA._id,
      body: { nombreComercial: 'Secuestrada' },
    });
    assert.strictEqual(putA.status, 403);

    // B no puede añadirse como miembro de A.
    const addSelf = await apiRequest(companyServer.baseUrl, 'POST', `/api/companies/${companyA._id}/members`, {
      token: b.token,
      companyId: companyA._id,
      body: { email: b.user.email, role: 'admin' },
    });
    assert.strictEqual(addSelf.status, 403);

    // B sí puede operar en su propia empresa, y sus listados no traen datos de A.
    const contactsB = await apiRequest(contactServer.baseUrl, 'GET', '/api/contacts', {
      token: b.token, companyId: companyB._id,
    });
    assert.strictEqual(contactsB.status, 200);
    const contactsBIds = (contactsB.body.data || contactsB.body.contacts || contactsB.body).map((c) => String(c._id));
    assert.ok(!contactsBIds.includes(String(contactA._id)));
    assert.ok(contactsBIds.includes(String(contactB._id)));

    const productsB = await apiRequest(productServer.baseUrl, 'GET', '/api/products', {
      token: b.token, companyId: companyB._id,
    });
    assert.strictEqual(productsB.status, 200);
    const productsBStr = JSON.stringify(productsB.body);
    assert.ok(!productsBStr.includes(productA.code));
    assert.ok(productsBStr.includes('ISO-B-1'));

    const invoiceBGet = await apiRequest(invoiceServer.baseUrl, 'GET', `/api/invoices/${invoiceAId}`, {
      token: a.token, companyId: companyA._id,
    });
    assert.strictEqual(invoiceBGet.status, 200, invoiceBGet.body?.message);

    // Aislamiento entre dos empresas del mismo contador.
    const ca2 = await createCompany(a.token, 43);
    assert.strictEqual(ca2.status, 201, ca2.body?.message);
    const crossCompany = await apiRequest(invoiceServer.baseUrl, 'GET', `/api/invoices/${invoiceAId}`, {
      token: a.token, companyId: ca2.body._id,
    });
    assert.ok([403, 404].includes(crossCompany.status));
  });

  test('solicitud de mejora de plan queda registrada y el admin la resuelve al activar', async () => {
    const account = await register('Contador Solicitud', 'solicitud.plan@example.com');

    const invalid = await apiRequest(authServer.baseUrl, 'POST', '/api/auth/me/upgrade-request', {
      token: account.token,
      body: { plan: 'gratis', note: 'x' },
    });
    assert.strictEqual(invalid.status, 400);

    const current = await apiRequest(authServer.baseUrl, 'POST', '/api/auth/me/upgrade-request', {
      token: account.token,
      body: { plan: 'free' },
    });
    assert.strictEqual(current.status, 400);

    const requested = await apiRequest(authServer.baseUrl, 'POST', '/api/auth/me/upgrade-request', {
      token: account.token,
      body: { plan: 'pro', note: 'Somos 2 contadores en el estudio.' },
    });
    assert.strictEqual(requested.status, 200, requested.body?.message);
    assert.strictEqual(requested.body.user.upgradeRequestedPlan, 'pro');
    assert.ok(requested.body.user.upgradeRequestedAt);

    const me = await apiRequest(authServer.baseUrl, 'GET', '/api/auth/me', { token: account.token });
    assert.strictEqual(me.status, 200);
    assert.strictEqual(me.body.upgradeRequestedPlan, 'pro');

    const listed = await apiRequest(authServer.baseUrl, 'GET', '/api/auth/users?search=solicitud.plan', {
      token: adminToken,
    });
    assert.strictEqual(listed.status, 200);
    const listedUser = listed.body.data.find((u) => u.email === 'solicitud.plan@example.com');
    assert.strictEqual(listedUser.upgradeRequestedPlan, 'pro');
    assert.strictEqual(listedUser.upgradeRequestNote, 'Somos 2 contadores en el estudio.');

    // Editar otros datos sin cambiar el plan no debe borrar la solicitud.
    const samePlanEdit = await apiRequest(authServer.baseUrl, 'PATCH', `/api/auth/users/${account.user.id}`, {
      token: adminToken,
      body: { name: 'Contador Solicitud Editado', plan: 'free' },
    });
    assert.strictEqual(samePlanEdit.status, 200, samePlanEdit.body?.message);
    assert.strictEqual(samePlanEdit.body.upgradeRequestedPlan, 'pro');

    // Empresa creada con el plan gratuito; al activar Pro debe sincronizarse.
    const company = await createCompany(account.token, 51);
    assert.strictEqual(company.status, 201, company.body?.message);
    assert.strictEqual(company.body.plan, 'free');

    const activated = await apiRequest(authServer.baseUrl, 'PATCH', `/api/auth/users/${account.user.id}`, {
      token: adminToken,
      body: { plan: 'pro' },
    });
    assert.strictEqual(activated.status, 200, activated.body?.message);
    assert.strictEqual(activated.body.plan, 'pro');
    assert.strictEqual(activated.body.upgradeRequestedPlan, null);

    const saved = await User.findById(account.user.id).lean();
    assert.ok(!saved.upgradeRequestedPlan);
    assert.strictEqual(saved.plan, 'pro');

    const syncedCompany = await Company.findById(company.body._id).lean();
    assert.strictEqual(syncedCompany.plan, 'pro');
    assert.strictEqual(syncedCompany.planLimits.companies, 3);
    assert.strictEqual(syncedCompany.planLimits.invoicesPerMonth, 500);
  });

  test('datos de fixture siguen funcionando con el plan por defecto', async () => {
    const user = await createUser({ name: 'Fixture Plan', email: 'fixture.plan@example.com' });
    assert.strictEqual(user.plan, 'free');
    assert.strictEqual(user.planLimits.companies, 1);
    // RUC de fixture válido para no romper helpers existentes.
    assert.equal(String(VALID_RUCS.company).length, 13);
  });
});
