const PDFDocument = require('pdfkit');

// ═══════════════════════════════════════════════════
// Constantes
// ═══════════════════════════════════════════════════
const STATUS_WATERMARK = {
  pending: { text: 'PENDIENTE', color: '#f59e0b' },
  sent: { text: 'EN PROCESO', color: '#f59e0b' },
  authorized: { text: 'AUTORIZADO', color: '#059669' },
  returned: { text: 'DEVUELTO', color: '#dc2626' },
  error: { text: 'ERROR DE EMISIÓN', color: '#dc2626' },
  cancelled: { text: 'ANULADO', color: '#6b7280' },
};

const REGIMEN_LABELS = {
  general: 'General',
  rimpe_emprendedor: 'RIMPE Emprendedor',
  rimpe_negocio_popular: 'RIMPE Negocio Popular',
  rise: 'RISE',
};

const PAYMENT_METHOD_LABELS = {
  cash: 'Efectivo',
  transfer: 'Transferencia / Depósito',
  card: 'Tarjeta de crédito/débito',
  credit: 'Crédito',
  check: 'Cheque',
  other: 'Otro',
};

const COLORS = {
  text: '#000000',
  muted: '#555555',
  subtle: '#9ca3af',
  divider: '#d1d5db',
  accent: '#1e40af',
  header: '#1e293b',
  info: '#1e40af',
  success: '#059669',
  warning: '#f59e0b',
};

// ═══════════════════════════════════════════════════
// Logger
// ═══════════════════════════════════════════════════
const log = (level, msg) => {
  const prefix = { info: '📘', warn: '⚠️', error: '❌' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](
    `[${new Date().toISOString()}] ${prefix} [ride] ${msg}`
  );
};

// ═══════════════════════════════════════════════════
// Helpers
// ═══════════════════════════════════════════════════

/**
 * 🔧 FIX 1: fecha dd/mm/yyyy UTC-safe.
 */
function formatDate(date) {
  if (!date) return '—';
  const d = new Date(date);
  if (isNaN(d.getTime())) return '—';
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${d.getUTCFullYear()}`;
}

/**
 * 🔧 FIX 1: fecha + hora UTC-safe.
 */
function formatDateTime(date) {
  if (!date) return '—';
  const d = new Date(date);
  if (isNaN(d.getTime())) return '—';
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = d.getUTCFullYear();
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mi = String(d.getUTCMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${mi}`;
}

function money(n) {
  const num = Number(n);
  if (!Number.isFinite(num)) return '$0.00';
  return `$${num.toFixed(2)}`;
}

/**
 * 🔧 FIX 17: sanitiza strings para PDF.
 */
function sanitize(value, maxLength = 300) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/\u00A0/g, ' ')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

/**
 * 🔧 FIX 8: watermark diagonal según estado SRI.
 */
function drawWatermark(doc, text, color) {
  if (!text) return;
  const savedY = doc.y;
  const savedX = doc.x;
  const pageWidth = doc.page.width;
  const pageHeight = doc.page.height;

  doc.save();
  doc.translate(pageWidth / 2, pageHeight / 2);
  doc.rotate(-45);
  doc.fontSize(70)
    .font('Helvetica-Bold')
    .fillColor(color)
    .opacity(0.08)
    .text(text, -400, -40, { width: 800, align: 'center' });
  doc.opacity(1);
  doc.restore();

  doc.y = savedY;
  doc.x = savedX;
}

// ═══════════════════════════════════════════════════
// Main
// ═══════════════════════════════════════════════════
/**
 * Genera el RIDE (PDF) de una factura electrónica.
 *
 * @param {Object} invoice - Documento Invoice (con populate opcional de contact)
 * @param {Object} company - Documento Company
 * @returns {Promise<Buffer>}
 */
function generateRide(invoice, company) {
  return new Promise((resolve, reject) => {
    try {
      // ─── Validaciones ──────────────────────────────
      // 🔧 FIX 16: guards antes de operar
      if (!invoice) throw new Error('invoice es requerido');
      if (!company) throw new Error('company es requerido');
      if (!Array.isArray(invoice.items) || invoice.items.length === 0) {
        throw new Error('La factura no tiene ítems para mostrar en el RIDE');
      }

      // ─── Documento ─────────────────────────────────
      // 🔧 FIX 20: bufferPages para poder dibujar pie con paginación
      const doc = new PDFDocument({
        size: 'A4',
        margin: 40,
        bufferPages: true,
      });

      const buffers = [];
      let settled = false;

      // 🔧 FIX 18: manejo de end/error con guard
      doc.on('data', (chunk) => buffers.push(chunk));
      doc.on('end', () => {
        if (settled) return;
        settled = true;
        resolve(Buffer.concat(buffers));
      });
      doc.on('error', (err) => {
        if (settled) return;
        settled = true;
        reject(err);
      });

      // ─── Layout ────────────────────────────────────
      const pageWidth = doc.page.width - 80;   // = 515
      const pageHeight = doc.page.height;       // = 842
      const LEFT = 40;
      const RIGHT = LEFT + pageWidth;           // = 555
      const CONTENT_BOTTOM = pageHeight - 40 - 90; // reservar 90pt para footer

      // ─── Datos efectivos (preferir snapshot) ───────
      // 🔧 FIX 15: usar snapshots si existen (histórico inmutable)
      const companyData = invoice.companySnapshot || company;
      const buyer = invoice.buyerSnapshot || invoice.contact || {};

      const companyRazonSocial = sanitize(companyData.razonSocial, 200);
      const companyNombreComercial = sanitize(companyData.nombreComercial, 200);
      const companyRuc = sanitize(companyData.ruc, 13);
      const companyDirMatriz = sanitize(companyData.dirMatriz, 300);
      const companyObligado = companyData.obligadoContabilidad !== false;
      const companyAgenteRetencion = sanitize(companyData.agenteRetencion, 30);
      const companyRegimen = companyData.regimen || 'general';
      const companyEstab = sanitize(companyData.establecimiento || '001', 3);
      const companyPE = sanitize(companyData.puntoEmision || '001', 3);

      const invoiceNumber = sanitize(invoice.number, 20);
      const invoiceDate = formatDate(invoice.date);
      const invoicePeriodo = sanitize(invoice.periodoFiscal, 7);
      const invoiceClaveAcceso = sanitize(invoice.claveAcceso, 49);
      const invoiceNumAut = sanitize(invoice.numeroAutorizacion, 49);
      const invoiceNotes = sanitize(invoice.notes, 1000);

      // 🔧 FIX 2: fecha real de autorización (no `date`)
      const authorizedAt = invoice.authorizedAt
        ? formatDateTime(invoice.authorizedAt)
        : invoice.sriStatus === 'authorized'
          ? formatDateTime(invoice.date) // fallback: suele ser el mismo día
          : 'Pendiente de autorización';

      // ─── Watermark según estado ────────────────────
      const statusKey = invoice.sriStatus || 'pending';
      const watermark = STATUS_WATERMARK[statusKey];

      // ═══════════════════════════════════════════════
      // Helpers de layout
      // ═══════════════════════════════════════════════
      const drawPageHeader = (isFirstPage) => {
        let y = doc.y;

        // 🔧 FIX 7: logo opcional
        let logoOffsetX = 0;
        const logoBase64 = companyData.logoBase64 || company.logoBase64;
        if (logoBase64 && typeof logoBase64 === 'string') {
          try {
            let base64Data = logoBase64;
            if (logoBase64.startsWith('data:image')) {
              base64Data = logoBase64.split(',')[1];
            }
            const logoBuffer = Buffer.from(base64Data, 'base64');
            doc.image(logoBuffer, LEFT, y, { fit: [50, 50], align: 'left', valign: 'top' });
            logoOffsetX = 60;
          } catch (logoErr) {
            log('warn', `No se pudo cargar logo: ${logoErr.message}`);
          }
        }

        const headerX = LEFT + logoOffsetX;
        const headerWidth = pageWidth - logoOffsetX;

        // Empresa
        doc.fontSize(13).font('Helvetica-Bold').fillColor(COLORS.header)
          .text(companyRazonSocial || '(sin razón social)', headerX, y, { width: headerWidth });
        y = doc.y;

        if (companyNombreComercial && companyNombreComercial !== companyRazonSocial) {
          doc.fontSize(9).font('Helvetica-Oblique').fillColor(COLORS.muted)
            .text(`Nombre comercial: ${companyNombreComercial}`, headerX, y, { width: headerWidth });
          y = doc.y;
        }

        doc.fontSize(8.5).font('Helvetica').fillColor(COLORS.muted);
        doc.text(`RUC: ${companyRuc || '—'}`, headerX, y, { width: headerWidth });
        y = doc.y;
        doc.text(`Dirección matriz: ${companyDirMatriz || '—'}`, headerX, y, { width: headerWidth });
        y = doc.y;
        doc.text(`Establecimiento: ${companyEstab}-${companyPE}`, headerX, y, { width: headerWidth });
        y = doc.y;

        // 🔧 FIX 9 + 10: campos SRI adicionales
        doc.text(`Obligado a llevar contabilidad: ${companyObligado ? 'SÍ' : 'NO'}`, headerX, y, { width: headerWidth });
        y = doc.y;

        if (companyAgenteRetencion) {
          doc.text(`Agente de retención N°: ${companyAgenteRetencion}`, headerX, y, { width: headerWidth });
          y = doc.y;
        }

        if (companyRegimen && companyRegimen !== 'general') {
          doc.text(`Régimen: ${REGIMEN_LABELS[companyRegimen] || companyRegimen}`, headerX, y, { width: headerWidth });
          y = doc.y;
        }

        doc.y = y;
        doc.moveDown(0.5);
        doc.moveTo(LEFT, doc.y).lineTo(RIGHT, doc.y).strokeColor(COLORS.divider).stroke();
        doc.moveDown(0.4);

        // Título FACTURA
        doc.fontSize(isFirstPage ? 15 : 12).font('Helvetica-Bold').fillColor(COLORS.accent)
          .text('FACTURA', LEFT, doc.y, { width: pageWidth, align: 'center' });
        doc.fontSize(isFirstPage ? 11 : 10).font('Helvetica').fillColor(COLORS.text)
          .text(`No. ${invoiceNumber || '—'}`, LEFT, doc.y, { width: pageWidth, align: 'center' });

        if (invoicePeriodo) {
          doc.fontSize(8).fillColor(COLORS.muted)
            .text(`Período fiscal: ${invoicePeriodo}`, LEFT, doc.y, { width: pageWidth, align: 'center' });
        }
        if (invoiceNumAut) {
          doc.fontSize(8).fillColor(COLORS.muted)
            .text(`N° Autorización SRI: ${invoiceNumAut}`, LEFT, doc.y, { width: pageWidth, align: 'center' });
        }
        doc.fontSize(8).fillColor(COLORS.muted)
          .text(`Fecha y hora de autorización: ${authorizedAt}`, LEFT, doc.y, { width: pageWidth, align: 'center' });

        doc.moveDown(0.5);
        doc.moveTo(LEFT, doc.y).lineTo(RIGHT, doc.y).strokeColor(COLORS.divider).stroke();
        doc.moveDown(0.5);
      };

      // 🔧 FIX 4 + 5 + 6: page break con header repetido + watermark
      const addPageWithHeader = () => {
        doc.addPage();
        // Watermark primero (va al fondo)
        if (watermark) drawWatermark(doc, watermark.text, watermark.color);
        drawPageHeader(false);
      };

      // 🔧 FIX 4: verificar espacio antes de dibujar
      const ensureSpace = (needed) => {
        if (doc.y + needed > CONTENT_BOTTOM) {
          addPageWithHeader();
          return true;
        }
        return false;
      };

      // ─── Primera página ────────────────────────────
      if (watermark) drawWatermark(doc, watermark.text, watermark.color);
      drawPageHeader(true);

      // ─── DOS COLUMNAS: Comprador | Datos factura
      const twoColY = doc.y;
      const colWidth = (pageWidth - 20) / 2;
      const rightColX = LEFT + colWidth + 20;

      // Columna izquierda: comprador
      doc.fontSize(8.5).font('Helvetica-Bold').fillColor(COLORS.header)
        .text('DATOS DEL COMPRADOR', LEFT, twoColY, { width: colWidth });
      doc.fontSize(8).font('Helvetica').fillColor(COLORS.text);
      doc.text(`Razón social: ${sanitize(buyer.name, 200) || 'CONSUMIDOR FINAL'}`, LEFT, doc.y, { width: colWidth });
      doc.text(`Identificación: ${sanitize(buyer.taxId, 20) || '9999999999999'}`, LEFT, doc.y, { width: colWidth });
      if (buyer.email) {
        doc.text(`Email: ${sanitize(buyer.email, 100)}`, LEFT, doc.y, { width: colWidth });
      }
      if (buyer.address) {
        doc.text(`Dirección: ${sanitize(buyer.address, 200)}`, LEFT, doc.y, { width: colWidth });
      }
      if (buyer.phone) {
        doc.text(`Teléfono: ${sanitize(buyer.phone, 30)}`, LEFT, doc.y, { width: colWidth });
      }
      const leftBottomY = doc.y;

      // Columna derecha: datos de la factura
      doc.fontSize(8.5).font('Helvetica-Bold').fillColor(COLORS.header)
        .text('DATOS DE LA FACTURA', rightColX, twoColY, { width: colWidth });
      doc.fontSize(8).font('Helvetica').fillColor(COLORS.text);
      doc.text(`Fecha de emisión: ${invoiceDate}`, rightColX, doc.y, { width: colWidth });

      // 🔧 FIX 12: forma de pago, plazo, vencimiento
      if (invoice.paymentMethod) {
        const pmLabel = PAYMENT_METHOD_LABELS[invoice.paymentMethod] || invoice.paymentMethod;
        doc.text(`Forma de pago: ${pmLabel}`, rightColX, doc.y, { width: colWidth });
      }
      if (invoice.paymentTerms > 0) {
        doc.text(`Plazo: ${invoice.paymentTerms} días`, rightColX, doc.y, { width: colWidth });
      }
      if (invoice.dueDate) {
        doc.text(`Vencimiento: ${formatDate(invoice.dueDate)}`, rightColX, doc.y, { width: colWidth });
      }
      if (invoice.paidAmount && invoice.paidAmount > 0) {
        doc.text(`Pagado: ${money(invoice.paidAmount)}`, rightColX, doc.y, { width: colWidth });
        doc.text(`Pendiente: ${money((invoice.total || 0) - invoice.paidAmount)}`, rightColX, doc.y, { width: colWidth });
      }

      const rightBottomY = doc.y;

      doc.y = Math.max(leftBottomY, rightBottomY) + 4;
      doc.moveDown(0.4);

      // ─── TABLA DE ÍTEMS ────────────────────────────
      // 🔧 FIX 21: columnas más generosas y consistentes
      const COL = {
        codigo: 40,
        descripcion: 90,     // width 220
        cantidad: 315,       // width 40, right
        precio: 360,         // width 55, right
        descuento: 420,      // width 45, right
        iva: 470,            // width 30, right
        total: 505,          // width 50, right (aligned right to 555)
      };

      const drawItemsHeader = () => {
        const y = doc.y;
        doc.fontSize(7.5).font('Helvetica-Bold').fillColor(COLORS.accent);
        doc.text('Código', COL.codigo, y);
        doc.text('Descripción', COL.descripcion, y, { width: 220 });
        doc.text('Cant.', COL.cantidad, y, { width: 40, align: 'right' });
        doc.text('P.Unit', COL.precio, y, { width: 55, align: 'right' });
        doc.text('Desc.', COL.descuento, y, { width: 45, align: 'right' });
        doc.text('IVA', COL.iva, y, { width: 30, align: 'right' });
        doc.text('Total', COL.total, y, { width: 50, align: 'right' });
        doc.moveTo(LEFT, y + 10).lineTo(RIGHT, y + 10).strokeColor(COLORS.accent).stroke();
        doc.y = y + 14;
      };

      drawItemsHeader();

      // 🔧 FIX 14: trackear altura real de la fila (multilínea en descripción)
      const items = invoice.items || [];
      const DEFAULT_ROW_HEIGHT = 14;

      items.forEach((item, i) => {
        // Medir descripción
        const descSafe = sanitize(item.description, 200);
        doc.fontSize(7.5).font('Helvetica');
        const descHeight = descSafe
          ? doc.heightOfString(descSafe, { width: 220 })
          : DEFAULT_ROW_HEIGHT;
        const rowHeight = Math.max(DEFAULT_ROW_HEIGHT, descHeight + 4);

        // Salto de página si no cabe
        if (doc.y + rowHeight > CONTENT_BOTTOM) {
          addPageWithHeader();
          drawItemsHeader();
        }

        const y = doc.y;
        const qty = Number(item.quantity) || 0;
        const unitPrice = Number(item.unitPrice) || 0;
        const discount = Number(item.discount) || 0;
        const taxRate = Number(item.taxRate) || 0;
        const lineTotal = qty * unitPrice - discount;

        doc.fontSize(7.5).font('Helvetica').fillColor(COLORS.text);
        doc.text(sanitize(item.productCode, 20) || `ITM${i + 1}`, COL.codigo, y, { width: 50 });
        doc.text(descSafe || '—', COL.descripcion, y, { width: 220, height: rowHeight });
        doc.text(String(qty), COL.cantidad, y, { width: 40, align: 'right' });
        doc.text(money(unitPrice), COL.precio, y, { width: 55, align: 'right' });
        doc.text(money(discount), COL.descuento, y, { width: 45, align: 'right' });
        doc.text(`${taxRate}%`, COL.iva, y, { width: 30, align: 'right' });
        doc.text(money(lineTotal), COL.total, y, { width: 50, align: 'right' });

        doc.y = y + rowHeight;
      });

      doc.moveTo(LEFT, doc.y).lineTo(RIGHT, doc.y).strokeColor(COLORS.divider).stroke();
      doc.moveDown(0.5);

      // ─── TOTALES ───────────────────────────────────
      // 🔧 FIX 3: desglose dinámico de IVA por tarifa
      const taxByRate = {};
      items.forEach((item) => {
        const rate = Number(item.taxRate) || 0;
        const qty = Number(item.quantity) || 0;
        const unitPrice = Number(item.unitPrice) || 0;
        const discount = Number(item.discount) || 0;
        const line = qty * unitPrice - discount;
        if (!taxByRate[rate]) taxByRate[rate] = { base: 0, tax: 0 };
        taxByRate[rate].base += line;
        taxByRate[rate].tax += line * (rate / 100);
      });

      const RESERVE_FOR_TOTALS = 100 + Object.keys(taxByRate).length * 16 + 60;
      if (doc.y + RESERVE_FOR_TOTALS > CONTENT_BOTTOM) {
        addPageWithHeader();
      }

      const totalsLabelX = 40 + pageWidth - 230;
      const totalsValueX = totalsLabelX + 140;
      const totalsValueWidth = 90;

      doc.fontSize(9).font('Helvetica').fillColor(COLORS.text);
      doc.text('Subtotal:', totalsLabelX, doc.y);
      doc.text(money(invoice.subtotal), totalsValueX, doc.y, { width: totalsValueWidth, align: 'right' });
      doc.moveDown(0.2);

      if (invoice.discountTotal && Number(invoice.discountTotal) > 0) {
        doc.text('Descuento:', totalsLabelX, doc.y);
        doc.text(`-${money(invoice.discountTotal)}`, totalsValueX, doc.y, { width: totalsValueWidth, align: 'right' });
        doc.moveDown(0.2);
      }

      // Desglose de IVA por tarifa
      const sortedRates = Object.keys(taxByRate)
        .map(Number)
        .sort((a, b) => b - a); // mayor tarifa primero

      sortedRates.forEach((rate) => {
        const data = taxByRate[rate];
        const label = rate === 0 ? 'IVA 0%' : `IVA ${rate}%`;
        doc.text(`${label}:`, totalsLabelX, doc.y);
        doc.text(money(data.tax), totalsValueX, doc.y, { width: totalsValueWidth, align: 'right' });
        doc.moveDown(0.2);
      });

      doc.moveDown(0.3);
      doc.fontSize(11).font('Helvetica-Bold').fillColor(COLORS.accent);
      doc.text('TOTAL:', totalsLabelX, doc.y);
      doc.text(money(invoice.total), totalsValueX, doc.y, { width: totalsValueWidth, align: 'right' });
      doc.moveDown(0.8);

      // ─── CLAVE DE ACCESO ───────────────────────────
      if (invoiceClaveAcceso) {
        if (doc.y + 40 > CONTENT_BOTTOM) addPageWithHeader();
        doc.fontSize(7.5).font('Helvetica-Bold').fillColor(COLORS.header)
          .text('CLAVE DE ACCESO / N° AUTORIZACIÓN:', LEFT, doc.y, { width: pageWidth });
        doc.moveDown(0.15);
        doc.font('Courier').fontSize(8).fillColor(COLORS.info)
          .text(invoiceClaveAcceso, LEFT, doc.y, { width: pageWidth });
        doc.moveDown(0.4);
      }

      // ─── HISTORIAL DE PAGOS ────────────────────────
      // 🔧 FIX 23: mostrar pagos si existen
      if (Array.isArray(invoice.paymentHistory) && invoice.paymentHistory.length > 0) {
        const neededForHistory = 40 + Math.min(invoice.paymentHistory.length, 5) * 14;
        if (doc.y + neededForHistory > CONTENT_BOTTOM) addPageWithHeader();

        doc.fontSize(8.5).font('Helvetica-Bold').fillColor(COLORS.header)
          .text('PAGOS REGISTRADOS', LEFT, doc.y, { width: pageWidth });
        doc.moveDown(0.2);

        invoice.paymentHistory.slice(0, 10).forEach((p) => {
          if (doc.y + 14 > CONTENT_BOTTOM) addPageWithHeader();
          const pDate = formatDate(p.date);
          const pMethod = PAYMENT_METHOD_LABELS[p.method] || p.method || '—';
          const pAmount = money(p.amount);
          const pRef = p.reference ? ` · Ref: ${sanitize(p.reference, 30)}` : '';
          doc.fontSize(7.5).font('Helvetica').fillColor(COLORS.text)
            .text(`${pDate} · ${pMethod} · ${pAmount}${pRef}`, LEFT, doc.y, { width: pageWidth });
          doc.moveDown(0.1);
        });
        doc.moveDown(0.4);
      }

      // ─── OBSERVACIONES ─────────────────────────────
      // 🔧 FIX 13: mostrar notas
      if (invoiceNotes) {
        if (doc.y + 40 > CONTENT_BOTTOM) addPageWithHeader();
        doc.fontSize(8.5).font('Helvetica-Bold').fillColor(COLORS.header)
          .text('OBSERVACIONES:', LEFT, doc.y, { width: pageWidth });
        doc.moveDown(0.15);
        doc.fontSize(7.5).font('Helvetica').fillColor(COLORS.muted)
          .text(invoiceNotes, LEFT, doc.y, { width: pageWidth });
        doc.moveDown(0.4);
      }

      // ─── FOOTER con paginación ─────────────────────
      // 🔧 FIX 6: "Página X de Y" + texto legal
      const range = doc.bufferedPageRange();

      for (let i = 0; i < range.count; i++) {
        doc.switchToPage(i + range.start);

        const footerY = pageHeight - 80;

        // Texto legal SRI
        doc.fontSize(7).font('Helvetica').fillColor(COLORS.muted)
          .text(
            'Este documento es una representación impresa de un comprobante electrónico autorizado por el SRI. ' +
            'Verifique su validez en www.sri.gob.ec',
            LEFT, footerY,
            { width: pageWidth, align: 'center', lineBreak: false }
          );

        // Paginación
        doc.fontSize(7).font('Helvetica').fillColor(COLORS.subtle)
          .text(
            `Página ${i + 1} de ${range.count}`,
            LEFT, footerY + 12,
            { width: pageWidth, align: 'right', lineBreak: false }
          );

        // Crédito del desarrollador
        doc.fontSize(6.5).font('Helvetica').fillColor(COLORS.subtle)
          .text(
            "Generado por ContadorApp · Creado por Roddy Ismael Ozaeta Cedeno · RUC: 1314899178001 · Ozaeta's Electronics · 2027",
            LEFT, footerY + 22,
            { width: pageWidth, align: 'center', lineBreak: false }
          );
      }

      log(
        'info',
        `RIDE ${invoiceNumber} generado: ${items.length} ítems · status=${statusKey} · ${range.count} página(s)`
      );

      doc.end();
    } catch (error) {
      log('error', `Error generando RIDE: ${error.message}`);
      reject(error);
    }
  });
}

module.exports = { generateRide };