const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
  APP_NAME,
  CREATOR_NAME,
  CREATOR_RUC,
  CREATOR_COMPANY,
  CREATOR_YEAR,
  CREATOR_FOOTER,
  CREATOR_META,
  getLogoBuffer,
} = require('../utils/branding');
const { generateReportPdf } = require('../services/report.service');

const PNG_1X1 =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPgavkPAAIpAY50BBcgAAAAAElFTkSuQmCC';
const PNG_CORRUPT =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=';
const JPEG_MIN =
  'data:image/jpeg;base64,/9j/wAALCAABAAEBAREA/9oACAEBAAA/AAD/2Q==';
const WEBP_1X1 =
  'data:image/webp;base64,UklGRiIAAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';

test('branding: constantes del creador y pie de documento', () => {
  assert.equal(APP_NAME, 'ContadorApp');
  assert.equal(CREATOR_RUC, '1314899178001');
  assert.equal(CREATOR_COMPANY, "Ozaeta's Electronics");
  assert.match(CREATOR_NAME, /Roddy Ismael Ozaeta Cede/);
  assert.ok(Number(CREATOR_YEAR) >= 2026);
  assert.ok(CREATOR_FOOTER.includes(CREATOR_NAME));
  assert.ok(CREATOR_FOOTER.includes(CREATOR_RUC));
  assert.ok(CREATOR_FOOTER.includes(CREATOR_COMPANY));
  assert.ok(CREATOR_META.includes(CREATOR_RUC));
});

test('branding: getLogoBuffer acepta PNG/JPEG y rechaza WebP o datos inválidos', () => {
  const png = getLogoBuffer(PNG_1X1);
  assert.ok(Buffer.isBuffer(png));
  assert.equal(png[0], 0x89);
  assert.equal(png.subarray(1, 4).toString(), 'PNG');

  const jpeg = getLogoBuffer(JPEG_MIN);
  assert.ok(Buffer.isBuffer(jpeg));
  assert.equal(jpeg[0], 0xff);
  assert.equal(jpeg[1], 0xd8);

  assert.equal(getLogoBuffer(PNG_CORRUPT), null);
  assert.equal(getLogoBuffer(WEBP_1X1), null);
  assert.equal(getLogoBuffer('data:image/png;base64,AAAA'), null);
  assert.equal(getLogoBuffer(''), null);
  assert.equal(getLogoBuffer(null), null);
});

test('reporte PDF: genera encabezado con empresa emisora y logo sin fallar', async () => {
  const buffer = await generateReportPdf(
    'Reporte de prueba',
    'Ventas del periodo',
    [
      {
        title: 'Resumen',
        lines: [{ text: 'Total: $100.00' }],
      },
    ],
    {
      company: {
        razonSocial: 'Empresa Emisora S.A.',
        ruc: '1790012345001',
        dirMatriz: 'Quito, Ecuador',
      },
      logoBase64: PNG_1X1,
      allowEmptySections: true,
    }
  );
  assert.ok(Buffer.isBuffer(buffer));
  assert.equal(buffer.subarray(0, 5).toString(), '%PDF-');
  assert.ok(buffer.length > 1000);
});
