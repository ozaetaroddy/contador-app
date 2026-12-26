const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const { startTestDb } = require('./helpers/test-env');
const Account = require('../models/Account');
const { DEFAULT_PLAN } = require('../routes/account.routes');

describe('Plan de cuentas NIIF', () => {
  let db;

  before(async () => {
    db = await startTestDb();
  });

  after(async () => {
    await db.stop();
  });

  test('todas las cuentas del plan por defecto son válidas y derivan su uso por nivel', async () => {
    const company = new mongoose.Types.ObjectId();
    const accounts = DEFAULT_PLAN.map((a) => ({ ...a, company }));

    for (const data of accounts) {
      await new Account(data).validate();
    }

    const created = await Account.insertMany(accounts);
    assert.equal(created.length, DEFAULT_PLAN.length);

    const groups = created.filter((a) => a.isPostable === false);
    const postables = created.filter((a) => a.isPostable === true);

    assert.ok(groups.length >= 10, 'debe haber cuentas de grupo no postables');
    assert.equal(postables.length, 44, 'debe haber 44 cuentas imputables');
    assert.ok(groups.every((a) => a.level < 3));
    assert.ok(postables.every((a) => a.level >= 3));

    // Cada cuenta imputable debe colgar de un grupo presente en el plan
    const codes = new Set(created.map((a) => a.code));
    for (const acc of postables) {
      const parent = acc.code.slice(0, acc.code.lastIndexOf('.'));
      assert.ok(codes.has(parent), `falta la cuenta de grupo ${parent} para ${acc.code}`);
    }
  });
});
