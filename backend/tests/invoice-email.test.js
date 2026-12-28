const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');

process.env.SMTP_USER = process.env.SMTP_USER || 'smtp-prueba@example.com';
process.env.SMTP_PASS = process.env.SMTP_PASS || 'clave-prueba';
process.env.SMTP_THROTTLE_MS = '0';
process.env.SMTP_MAX_RETRIES = '1';
process.env.SMTP_RETRY_DELAY_MS = '1';

const nodemailer = require('nodemailer');
const sentMails = [];
const originalCreateTransport = nodemailer.createTransport;

nodemailer.createTransport = () => ({
  on() {},
  close() {},
  async sendMail(mailOptions) {
    sentMails.push(mailOptions);
    return {
      messageId: '<prueba@example.com>',
      response: '250 OK',
      accepted: [mailOptions.to],
      rejected: [],
    };
  },
});

const emailService = require('../services/email.service');

const CLAVE_ACCESO = '1'.repeat(49);

const buildInvoice = (overrides = {}) => ({
  _id: 'factura-prueba',
  type: 'sale',
  number: '001-001-000000123',
  date: new Date('2026-02-10T12:00:00Z'),
  total: 115,
  sriStatus: 'authorized',
  numeroAutorizacion: CLAVE_ACCESO,
  claveAcceso: CLAVE_ACCESO,
  notes: 'Gracias por preferirnos.',
  contact: {
    name: 'Cliente Prueba',
    email: 'cliente@example.com',
  },
  ...overrides,
});

const buildCompany = () => ({
  ruc: '1710034065001',
  razonSocial: 'Empresa Prueba S.A.',
  nombreComercial: 'Empresa Prueba',
  email: 'ventas@empresa.com',
});

describe('Correo de agradecimiento por compra', () => {
  before(() => {
    sentMails.length = 0;
  });

  after(async () => {
    nodemailer.createTransport = originalCreateTransport;
    await emailService.closeTransporter();
  });

  test('envía agradecimiento en español con RIDE PDF y XML adjuntos', async () => {
    const rideBuffer = Buffer.from('%PDF-1.4 RIDE de prueba');
    const xmlFirmado = '<factura><Signature>ok</Signature></factura>';
    const invoice = buildInvoice();
    const company = buildCompany();

    const result = await emailService.sendInvoiceThankYouEmail(invoice, company, {
      ridePdfBuffer: rideBuffer,
      xmlFirmado,
    });

    assert.strictEqual(result.success, true);
    assert.strictEqual(sentMails.length, 1);

    const mail = sentMails[0];
    assert.strictEqual(mail.to, 'cliente@example.com');
    assert.match(mail.subject, /Gracias por su compra/i);
    assert.match(mail.subject, /001-001-000000123/);
    assert.match(mail.html, /Gracias por su compra en/i);
    assert.match(mail.html, /Empresa Prueba/);
    assert.match(mail.html, /001-001-000000123/);
    assert.match(mail.html, /\$115\.00/);
    assert.match(mail.html, /Gracias por preferirnos/);
    assert.match(mail.text, /Gracias por su compra/i);
    assert.strictEqual(mail.replyTo, 'ventas@empresa.com');
    assert.match(mail.from, /Empresa Prueba/);

    assert.strictEqual(mail.attachments.length, 2);
    assert.strictEqual(mail.attachments[0].filename, 'RIDE-001-001-000000123.pdf');
    assert.strictEqual(mail.attachments[0].contentType, 'application/pdf');
    assert.strictEqual(mail.attachments[0].content, rideBuffer);

    assert.strictEqual(mail.attachments[1].filename, `${CLAVE_ACCESO}.xml`);
    assert.strictEqual(mail.attachments[1].contentType, 'application/xml');
    assert.match(mail.attachments[1].content.toString('utf8'), /<Signature>ok<\/Signature>/);
  });

  test('omite el envío si el cliente no tiene correo o no hay adjuntos', async () => {
    const beforeCount = sentMails.length;

    const noEmail = await emailService.sendInvoiceThankYouEmail(
      buildInvoice({ contact: { name: 'Sin Correo', email: '' }, buyerSnapshot: {} }),
      buildCompany(),
      { ridePdfBuffer: Buffer.from('pdf'), xmlFirmado: null }
    );
    assert.strictEqual(noEmail.success, false);
    assert.strictEqual(noEmail.skipped, true);
    assert.strictEqual(noEmail.reason, 'NO_EMAIL');

    const noAttachments = await emailService.sendInvoiceThankYouEmail(
      buildInvoice(),
      buildCompany(),
      { ridePdfBuffer: null, xmlFirmado: null }
    );
    assert.strictEqual(noAttachments.success, false);
    assert.strictEqual(noAttachments.skipped, true);
    assert.strictEqual(noAttachments.reason, 'NO_ATTACHMENTS');
    assert.strictEqual(sentMails.length, beforeCount);
  });
});
