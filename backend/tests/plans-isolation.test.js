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

describe('Registro público, planes de pago y aislamiento entre contadores', () => {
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

  async function register(name, email, plan = 'pro') {
    const res = await apiRequest(authServer.baseUrl, 'POST', '/api/auth/register', {
      body: {
        name,
        email,
        password: 'ClaveSegura2026*',
        plan,
        acceptTerms: true,
      },
    });
    assert.strictEqual(res.status, 201, res.body?.message);
    return res.body;
  }

  async function activatePlan(userId, plan) {
    const res = await apiRequest(authServer.baseUrl, 'PATCH', `/api/auth/users/${userId}`, {
      token: adminToken,
      body: { plan },
    });
    assert.strictEqual(res.status, 200, res.body?.message);
    return res.body;
  }

  async function createCompany(token, seed) {
    return apiRequest(companyServer.baseUrl, 'POST', '/api/companies', {
      token,
      body: companyPayload(seed),
    });
  }

  test('registro público exige un plan de pago y crea la cuenta pendiente de activación', async () => {
    const weak = await apiRequest(authServer.baseUrl, 'POST', '/api/auth/register', {
      body: { name: 'Sin Clave', email: 'debil.register@example.com', password: 'debil123', plan: 'pro', acceptTerms: true },
    });
    assert.strictEqual(weak.status, 400);

    const noTerms = await apiRequest(authServer.baseUrl, 'POST', '/api/auth/register', {
      body: { name: 'Sin Términos', email: 'sinterminos@example.com', password: 'ClaveSegura2026*', plan: 'pro', acceptTerms: false },
    });
    assert.strictEqual(noTerms.status, 400);

    const noPlan = await apiRequest(authServer.baseUrl, 'POST', '/api/auth/register', {
      body: { name: 'Sin Plan', email: 'sinplan@example.com', password: 'ClaveSegura2026*', acceptTerms: true },
    });
    assert.strictEqual(noPlan.status, 400);

    const freePlan = await apiRequest(authServer.baseUrl, 'POST', '/api/auth/register', {
      body: { name: 'Plan Gratis', email: 'plan.free@example.com', password: 'ClaveSegura2026*', plan: 'free', acceptTerms: true },
    });
    assert.strictEqual(freePlan.status, 400);

    const created = await register('Contador Registro', 'registro.publico@example.com');
    assert.strictEqual(created.user.role, 'accountant');
    assert.strictEqual(created.user.plan, null);
    assert.strictEqual(created.user.planActive, false);
    assert.strictEqual(created.user.planLimits.companies, 0);
    assert.strictEqual(created.user.upgradeRequestedPlan, 'pro');
    assert.ok(created.token);
    assert.deepStrictEqual(created.companies, []);

    const businessPending = await register('Plan Business', 'plan.business@example.com', 'business');
    assert.strictEqual(businessPending.user.plan, null);
    assert.strictEqual(businessPending.user.planActive, false);
    assert.strictEqual(businessPending.user.upgradeRequestedPlan, 'business');

    const dup = await apiRequest(authServer.baseUrl, 'POST', '/api/auth/register', {
      body: { name: 'Duplicado', email: 'registro.publico@example.com', password: 'ClaveSegura2026*', plan: 'pro', acceptTerms: true },
    });
    assert.strictEqual(dup.status, 400);
    assert.strictEqual(dup.body.code, 'EMAIL_IN_USE');

    const saved = await User.findOne({ email: 'registro.publico@example.com' });
    assert.strictEqual(saved.role, 'accountant');
    assert.strictEqual(saved.plan, null);
    assert.strictEqual(saved.planLimits.companies, 0);
    assert.strictEqual(saved.upgradeRequestedPlan, 'pro');
    assert.ok(saved.termsAcceptedAt);

    // Campos no permitidos (rol) no escalan privilegios.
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
      assert.strictEqual(escalation.body.user.plan, null);
    } else {
      assert.strictEqual(escalation.status, 400);
    }
  });

  test('cuenta pendiente no puede crear empresas; el admin activa Pro con límites de 3 empresas', async () => {
    const account = await register('Contador Límites', 'limites.empresa@example.com');
    const token = account.token;

    const pending = await createCompany(token, 11);
    assert.strictEqual(pending.status, 403);
    assert.strictEqual(pending.body.code, 'PLAN_REQUIRED');

    const upgrade = await activatePlan(account.user.id, 'pro');
    assert.strictEqual(upgrade.plan, 'pro');
    assert.strictEqual(upgrade.planActive, true);
    assert.strictEqual(upgrade.planLimits.companies, 3);
    assert.strictEqual(upgrade.upgradeRequestedPlan, null);

    const first = await createCompany(token, 11);
    assert.strictEqual(first.status, 201, first.body?.message);
    assert.strictEqual(first.body.plan, 'pro');
    assert.strictEqual(first.body.planLimits.invoicesPerMonth, 500);

    const second = await createCompany(token, 12);
    const third = await createCompany(token, 13);
    assert.strictEqual(second.status, 201, second.body?.message);
    assert.strictEqual(third.status, 201, third.body?.message);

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
    assert.strictEqual(planInfo.body.planActive, true);
    assert.strictEqual(planInfo.body.usage.companies, 3);

    // Business no tiene límite de empresas y sincroniza las empresas existentes.
    const business = await activatePlan(account.user.id, 'business');
    assert.strictEqual(business.plan, 'business');
    const synced = await Company.findById(first.body._id).lean();
    assert.strictEqual(synced.plan, 'business');
    assert.strictEqual(synced.planLimits.invoicesPerMonth, -1);

    const fifth = await createCompany(token, 15);
    assert.strictEqual(fifth.status, 201, fifth.body?.message);
  });

  test('Pro permite hasta 3 usuarios por empresa y bloquea el cuarto', async () => {
    const owner = await register('Owner Miembros', 'miembros.owner@example.com');
    await activatePlan(owner.user.id, 'pro');
    const created = await createCompany(owner.token, 21);
    assert.strictEqual(created.status, 201, created.body?.message);

    const guests = await Promise.all([
      register('Invitado Uno', 'miembros.invitado1@example.com'),
      register('Invitado Dos', 'miembros.invitado2@example.com'),
      register('Invitado Tres', 'miembros.invitado3@example.com'),
    ]);

    const invite = (guest) => apiRequest(
      companyServer.baseUrl,
      'POST',
      `/api/companies/${created.body._id}/members`,
      {
        token: owner.token,
        companyId: created.body._id,
        body: { email: guest.user.email, role: 'assistant' },
      }
    );

    const first = await invite(guests[0]);
    assert.strictEqual(first.status, 201, first.body?.message);
    const second = await invite(guests[1]);
    assert.strictEqual(second.status, 201, second.body?.message);

    const blocked = await invite(guests[2]);
    assert.strictEqual(blocked.status, 403);
    assert.strictEqual(blocked.body.code, 'PLAN_LIMIT_USERS');
    assert.strictEqual(blocked.body.limit, 3);
  });

  test('límites de productos y facturas por mes se aplican en la empresa', async () => {
    const owner = await register('Owner Límites Empresa', 'limites.empresa2@example.com');
    await activatePlan(owner.user.id, 'pro');
    const created = await createCompany(owner.token, 31);
    assert.strictEqual(created.status, 201, created.body?.message);
    const companyId = created.body._id;
    const contact = await createTestContact(companyId);

    // Límite de productos reducido para probar el bloqueo sin crear 1000 registros.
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

    // Límite 0 = empresa sin plan activo.
    await Company.updateOne({ _id: companyId }, { $set: { 'planLimits.products': 0 } });
    const noPlanProduct = await apiRequest(productServer.baseUrl, 'POST', '/api/products', {
      token: owner.token,
      companyId,
      body: { code: 'LIM-04', name: 'Producto LIM-04', price: 10, trackStock: false },
    });
    assert.strictEqual(noPlanProduct.status, 403);
    assert.strictEqual(noPlanProduct.body.code, 'PLAN_REQUIRED');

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

    // Empresa sin plan activo (límite 0) no puede emitir facturas de venta.
    await Company.updateOne({ _id: companyId }, { $set: { 'planLimits.invoicesPerMonth': 0 } });
    const noPlanInvoice = await apiRequest(invoiceServer.baseUrl, 'POST', '/api/invoices', {
      token: owner.token,
      companyId,
      body: invoiceBody,
    });
    assert.strictEqual(noPlanInvoice.status, 403);
    assert.strictEqual(noPlanInvoice.body.code, 'PLAN_REQUIRED');
  });

  test('dos contadores no pueden ver ni tocar las empresas, contactos, productos ni facturas del otro', async () => {
    const a = await register('Contador A', 'contador.a@example.com');
    const b = await register('Contador B', 'contador.b@example.com');
    await activatePlan(a.user.id, 'pro');
    await activatePlan(b.user.id, 'pro');

    const ca = await createCompany(a.token, 41);
    const cb = await createCompany(b.token, 42);
    assert.strictEqual(ca.status, 201, ca.body?.message);
    assert.strictEqual(cb.status, 201, cb.body?.message);
    const companyA = ca.body;
    const companyB = cb.body;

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
    assert.ok(listA.body.some((c) => c._id === companyA._id));
    assert.ok(!listA.body.some((c) => c._id === companyB._id));
    assert.ok(listB.body.some((c) => c._id === companyB._id));
    assert.ok(!listB.body.some((c) => c._id === companyA._id));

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

  test('solicitud de plan queda registrada y el admin la resuelve al activar', async () => {
    const account = await register('Contador Solicitud', 'solicitud.plan@example.com', 'pro');

    const invalid = await apiRequest(authServer.baseUrl, 'POST', '/api/auth/me/upgrade-request', {
      token: account.token,
      body: { plan: 'gratis', note: 'x' },
    });
    assert.strictEqual(invalid.status, 400);

    const freeRequest = await apiRequest(authServer.baseUrl, 'POST', '/api/auth/me/upgrade-request', {
      token: account.token,
      body: { plan: 'free' },
    });
    assert.strictEqual(freeRequest.status, 400);

    const requested = await apiRequest(authServer.baseUrl, 'POST', '/api/auth/me/upgrade-request', {
      token: account.token,
      body: { plan: 'business', note: 'Somos 2 contadores en el estudio.' },
    });
    assert.strictEqual(requested.status, 200, requested.body?.message);
    assert.strictEqual(requested.body.user.plan, null);
    assert.strictEqual(requested.body.user.upgradeRequestedPlan, 'business');
    assert.ok(requested.body.user.upgradeRequestedAt);

    const me = await apiRequest(authServer.baseUrl, 'GET', '/api/auth/me', { token: account.token });
    assert.strictEqual(me.status, 200);
    assert.strictEqual(me.body.plan, null);
    assert.strictEqual(me.body.planActive, false);
    assert.strictEqual(me.body.upgradeRequestedPlan, 'business');

    const listed = await apiRequest(authServer.baseUrl, 'GET', '/api/auth/users?search=solicitud.plan', {
      token: adminToken,
    });
    assert.strictEqual(listed.status, 200);
    const listedUser = listed.body.data.find((u) => u.email === 'solicitud.plan@example.com');
    assert.strictEqual(listedUser.plan, null);
    assert.strictEqual(listedUser.upgradeRequestedPlan, 'business');
    assert.strictEqual(listedUser.upgradeRequestNote, 'Somos 2 contadores en el estudio.');

    // Editar otros datos sin cambiar el plan (sigue pendiente) no borra la solicitud.
    const samePlanEdit = await apiRequest(authServer.baseUrl, 'PATCH', `/api/auth/users/${account.user.id}`, {
      token: adminToken,
      body: { name: 'Contador Solicitud Editado', plan: null },
    });
    assert.strictEqual(samePlanEdit.status, 200, samePlanEdit.body?.message);
    assert.strictEqual(samePlanEdit.body.plan, null);
    assert.strictEqual(samePlanEdit.body.upgradeRequestedPlan, 'business');

    // Mientras está pendiente no puede crear empresas.
    const blocked = await createCompany(account.token, 51);
    assert.strictEqual(blocked.status, 403);
    assert.strictEqual(blocked.body.code, 'PLAN_REQUIRED');

    // El admin activa Business y se limpia la solicitud.
    const activated = await activatePlan(account.user.id, 'business');
    assert.strictEqual(activated.plan, 'business');
    assert.strictEqual(activated.upgradeRequestedPlan, null);

    const saved = await User.findById(account.user.id).lean();
    assert.ok(!saved.upgradeRequestedPlan);
    assert.strictEqual(saved.plan, 'business');

    const company = await createCompany(account.token, 51);
    assert.strictEqual(company.status, 201, company.body?.message);
    assert.strictEqual(company.body.plan, 'business');
    assert.strictEqual(company.body.planLimits.companies, -1);
  });

  test('datos de fixture usan un plan de pago por defecto', async () => {
    const user = await createUser({ name: 'Fixture Plan', email: 'fixture.plan@example.com' });
    assert.strictEqual(user.plan, 'pro');
    assert.strictEqual(user.planLimits.companies, 3);
    assert.equal(String(VALID_RUCS.company).length, 13);
  });
});
