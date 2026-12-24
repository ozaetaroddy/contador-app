const PDFDocument = require('pdfkit');

// ─── Constantes ─────────────────────────────────────────
const MOTIVO_MAP = {
  devolucion: 'Devolución de mercadería',
  descuento: 'Descuento posterior',
  anulacion: 'Anulación total',
  correccion: 'Corrección de datos',
  otros: 'Otros motivos',
};

const TIPO_DOC_MODIFICADO = {
  '01': 'Factura',
  '02': 'Nota de venta',
  '03': 'Liquidación de compra',
  '04': 'Nota de crédito',
  '05': 'Nota de débito',
  '06': 'Guía de remisión',
  '07': 'Comprobante de retención',
};

// Watermark por estado SRI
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

const COLORS = {
  text: '#000000',
  muted: '#555555',
  subtle: '#9ca3af',
  divider: '#d1d5db',
  accent: '#dc2626',
  header: '#1e293b',
  info: '#1e40af',
};

// ─── Logger ─────────────────────────────────────────────
const log = (level, msg) => {
  const prefix = { info: '📘', warn: '⚠️', error: '❌' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](`${prefix} [credit-note-ride] ${msg}`);
};

// ─── Helpers ────────────────────────────────────────────

/**
 * 🔧 FIX 1: fecha dd/mm/yyyy UTC-safe.
 * No depende del locale del servidor (Render usa en-US).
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
 * 🔧 FIX 2: fecha + hora UTC-safe.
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
 * 🔧 FIX 16: sanitiza strings para PDF.
 * Elimina caracteres de control y limita longitud.
 */
function sanitize(value, maxLength = 300) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/[\x00-\x1F\x7F]/g, '')
    .trim()
    .slice(0, maxLength);
}

/**
 * Obtiene el texto legible del motivo.
 */
function getMotivoText(creditNote) {
  if (creditNote.motivoSRI) return sanitize(creditNote.motivoSRI, 200);
  if (creditNote.reason && MOTIVO_MAP[creditNote.reason]) {
    return MOTIVO_MAP[creditNote.reason];
  }
  if (creditNote.reasonDetail) return sanitize(creditNote.reasonDetail, 200);
  return 'Otros motivos';
}

/**
 * 🔧 FIX 8: dibuja watermark diagonal según estado SRI.
 */
function drawWatermark(doc, text, color) {
  if (!text) return;
  const savedY = doc.y;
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
}

// ─── Main ───────────────────────────────────────────────
/**
 * Genera el RIDE (PDF) de una nota de crédito.
 * @param {Object} creditNote - Documento CreditNote (con populate opcional de contact/invoice)
 * @param {Object} company - Documento Company
 * @returns {Promise<Buffer>}
 */
function generateCreditNoteRide(creditNote, company) {
  return new Promise((resolve, reject) => {
    try {
      // 🔧 FIX 19: validaciones iniciales
      if (!creditNote) throw new Error('creditNote es requerido');
      if (!company) throw new Error('company es requerido');

      // 🔧 FIX 18: bufferPages para poder dibujar pie con paginación
      const doc = new PDFDocument({
        size: 'A4',
        margin: 40,
        bufferPages: true,
      });

      const buffers = [];
      doc.on('data', (chunk) => buffers.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(buffers)));
      doc.on('error', (err) => reject(err));

      const pageWidth = doc.page.width - 80;
      const pageHeight = doc.page.height;
      const FOOTER_HEIGHT = 90; // espacio reservado para pie de página
      const contentBottom = pageHeight - 40 - FOOTER_HEIGHT;

      // ─── Datos saneados ─────────────────────────────
      const companyData = creditNote.companySnapshot || company;
      const buyer = creditNote.buyerSnapshot || creditNote.contact || {};
      const sustento = creditNote.sustento || {};
      const invoiceSnapshot = creditNote.invoiceSnapshot || {};

      const cnNumber = sanitize(creditNote.number, 20);
      const motivoText = getMotivoText(creditNote);

      const invoiceNumber = sanitize(
        creditNote.invoiceNumber || sustento.numero || invoiceSnapshot.number,
        20
      );
      const invoiceDate = formatDate(
        creditNote.invoiceDate || sustento.fechaEmision || invoiceSnapshot.date
      );
      const invoiceAuth = sanitize(
        sustento.numeroAutorizacion || invoiceSnapshot.numeroAutorizacion,
        49
      );
      const tipoDocCodigo = sustento.codigo || '01';
      const tipoDocModificado = TIPO_DOC_MODIFICADO[tipoDocCodigo] || 'Factura';

      // ─── WATERMARK según estado ─────────────────────
      const statusKey = creditNote.sriStatus || 'pending';
      const watermark = STATUS_WATERMARK[statusKey];
      if (watermark) {
        drawWatermark(doc, watermark.text, watermark.color);
      }

      // ─── ENCABEZADO: Logo + Empresa ─────────────────
      const headerY = doc.y;

      // 🔧 FIX 6: logo opcional
      let logoOffsetX = 0;
      const logoBase64 = companyData.logoBase64 || company.logoBase64;
      if (logoBase64 && typeof logoBase64 === 'string') {
        try {
          let base64Data = logoBase64;
          if (logoBase64.startsWith('data:image')) {
            base64Data = logoBase64.split(',')[1];
          }
          const logoBuffer = Buffer.from(base64Data, 'base64');
          doc.image(logoBuffer, 40, headerY, { fit: [55, 55], align: 'left', valign: 'top' });
          logoOffsetX = 65;
        } catch (logoErr) {
          log('warn', `No se pudo cargar el logo: ${logoErr.message}`);
        }
      }

      const companyX = 40 + logoOffsetX;
      const companyWidth = pageWidth - logoOffsetX;

      doc.fontSize(13).font('Helvetica-Bold').fillColor(COLORS.header)
        .text(sanitize(companyData.razonSocial, 200) || '(sin razón social)', companyX, headerY, { width: companyWidth });
      doc.moveDown(0.1);

      doc.fontSize(8.5).font('Helvetica').fillColor(COLORS.muted);
      doc.text(`RUC: ${sanitize(companyData.ruc, 13) || '—'}`, companyX, doc.y, { width: companyWidth });
      doc.text(`Dirección matriz: ${sanitize(companyData.dirMatriz, 300) || '—'}`, companyX, doc.y, { width: companyWidth });

      // 🔧 FIX 8, 9, 10: campos SRI obligatorios
      if (companyData.obligadoContabilidad !== undefined && companyData.obligadoContabilidad !== null) {
        doc.text(
          `Obligado a llevar contabilidad: ${companyData.obligadoContabilidad ? 'SÍ' : 'NO'}`,
          companyX, doc.y, { width: companyWidth }
        );
      }
      if (companyData.agenteRetencion) {
        doc.text(
          `Agente de retención N°: ${sanitize(companyData.agenteRetencion, 30)}`,
          companyX, doc.y, { width: companyWidth }
        );
      }
      if (companyData.regimen && companyData.regimen !== 'general') {
        doc.text(
          `Régimen: ${REGIMEN_LABELS[companyData.regimen] || companyData.regimen}`,
          companyX, doc.y, { width: companyWidth }
        );
      }

      // ─── TÍTULO ─────────────────────────────────────
      doc.moveDown(0.8);
      doc.fontSize(15).font('Helvetica-Bold').fillColor(COLORS.accent)
        .text('NOTA DE CRÉDITO', 40, doc.y, { width: pageWidth, align: 'center' });
      doc.fontSize(11).font('Helvetica').fillColor(COLORS.text)
        .text(`No. ${cnNumber || '—'}`, 40, doc.y, { width: pageWidth, align: 'center' });

      if (creditNote.periodoFiscal) {
        doc.fontSize(8).fillColor(COLORS.muted)
          .text(`Período fiscal: ${sanitize(creditNote.periodoFiscal, 7)}`, 40, doc.y, { width: pageWidth, align: 'center' });
      }
      if (creditNote.numeroAutorizacion) {
        doc.fontSize(8).fillColor(COLORS.muted)
          .text(`N° Autorización SRI: ${sanitize(creditNote.numeroAutorizacion, 49)}`, 40, doc.y, { width: pageWidth, align: 'center' });
      }
      if (creditNote.authorizedAt) {
        doc.text(
          `Fecha y hora de autorización: ${formatDateTime(creditNote.authorizedAt)}`,
          40, doc.y, { width: pageWidth, align: 'center' }
        );
      }

      doc.moveDown(0.5);
      doc.moveTo(40, doc.y).lineTo(40 + pageWidth, doc.y).strokeColor(COLORS.divider).stroke();
      doc.moveDown(0.6);

      // ─── DOS COLUMNAS: Documento que modifica + Comprador
      const twoColY = doc.y;
      const colWidth = (pageWidth - 20) / 2;

      // Columna izquierda
      doc.fontSize(8.5).font('Helvetica-Bold').fillColor(COLORS.header)
        .text('DOCUMENTO QUE MODIFICA', 40, twoColY, { width: colWidth });
      doc.fontSize(8).font('Helvetica').fillColor(COLORS.text);
      doc.text(`Tipo: ${tipoDocModificado}`, 40, doc.y, { width: colWidth });
      doc.text(`Número: ${invoiceNumber || '—'}`, 40, doc.y, { width: colWidth });
      doc.text(`Fecha de emisión: ${invoiceDate}`, 40, doc.y, { width: colWidth });
      if (invoiceAuth) {
        doc.fontSize(7.5).fillColor(COLORS.muted)
          .text(`N° Autorización: ${invoiceAuth}`, 40, doc.y, { width: colWidth });
      }
      const leftColBottomY = doc.y;

      // Columna derecha
      const rightX = 40 + colWidth + 20;
      doc.fontSize(8.5).font('Helvetica-Bold').fillColor(COLORS.header)
        .text('DATOS DEL COMPRADOR', rightX, twoColY, { width: colWidth });
      doc.fontSize(8).font('Helvetica').fillColor(COLORS.text);
      doc.text(`Razón social: ${sanitize(buyer.name, 200) || 'CONSUMIDOR FINAL'}`, rightX, doc.y, { width: colWidth });
      doc.text(`Identificación: ${sanitize(buyer.taxId, 20) || '9999999999999'}`, rightX, doc.y, { width: colWidth });
      if (buyer.email) {
        doc.text(`Email: ${sanitize(buyer.email, 100)}`, rightX, doc.y, { width: colWidth });
      }
      if (buyer.address) {
        doc.text(`Dirección: ${sanitize(buyer.address, 200)}`, rightX, doc.y, { width: colWidth });
      }
      const rightColBottomY = doc.y;

      doc.y = Math.max(leftColBottomY, rightColBottomY) + 4;
      doc.moveDown(0.4);

      // ─── MOTIVO ─────────────────────────────────────
      doc.fontSize(8.5).font('Helvetica-Bold').fillColor(COLORS.header)
        .text('MOTIVO', 40, doc.y, { width: pageWidth });
      doc.fontSize(8.5).font('Helvetica').fillColor(COLORS.text)
        .text(motivoText, 40, doc.y, { width: pageWidth });
      // 🔧 FIX 21: mostrar reasonDetail siempre que exista (no solo para "otros")
      if (creditNote.reasonDetail && creditNote.reason !== 'otros') {
        doc.fontSize(7.5).fillColor(COLORS.muted)
          .text(sanitize(creditNote.reasonDetail, 300), 40, doc.y, { width: pageWidth });
      }
      doc.moveDown(0.6);

      // ─── TABLA DE ÍTEMS ─────────────────────────────
      const COL = {
        codigo: 40,
        descripcion: 90,
        cantidad: 320,
        precio: 360,
        descuento: 415,
        iva: 465,
        total: 500,
      };

      const drawTableHeader = () => {
        const y = doc.y;
        doc.fontSize(7.5).font('Helvetica-Bold').fillColor(COLORS.accent);
        doc.text('Código', COL.codigo, y);
        doc.text('Descripción', COL.descripcion, y, { width: 220 });
        doc.text('Cant.', COL.cantidad, y, { width: 35, align: 'right' });
        doc.text('P.Unit', COL.precio, y, { width: 50, align: 'right' });
        doc.text('Desc.', COL.descuento, y, { width: 45, align: 'right' });
        doc.text('IVA', COL.iva, y, { width: 30, align: 'right' });
        doc.text('Total', COL.total, y, { width: 50, align: 'right' });
        doc.moveTo(40, y + 10).lineTo(40 + pageWidth, y + 10).strokeColor(COLORS.accent).stroke();
        doc.y = y + 14;
      };

      drawTableHeader();

      const items = Array.isArray(creditNote.items) ? creditNote.items : [];
      const rowHeight = 14;

      items.forEach((item, i) => {
        // 🔧 FIX 3: salto de página automático
        if (doc.y + rowHeight > contentBottom) {
          doc.addPage();
          doc.y = 40;
          drawTableHeader();
        }

        const y = doc.y;
        const qty = Number(item.quantity) || 0;
        const unitPrice = Number(item.unitPrice) || 0;
        const discount = Number(item.discount) || 0;
        const taxRate = Number(item.taxRate) || 0;
        const lineTotal = qty * unitPrice - discount;

        doc.fontSize(7.5).font('Helvetica').fillColor(COLORS.text);
        doc.text(sanitize(item.productCode, 20) || `ITM${i + 1}`, COL.codigo, y, { width: 50 });
        doc.text(sanitize(item.description, 100), COL.descripcion, y, {
          width: 220,
          height: rowHeight,
          ellipsis: true,
        });
        doc.text(String(qty), COL.cantidad, y, { width: 35, align: 'right' });
        doc.text(money(unitPrice), COL.precio, y, { width: 50, align: 'right' });
        doc.text(money(discount), COL.descuento, y, { width: 45, align: 'right' });
        doc.text(`${taxRate}%`, COL.iva, y, { width: 30, align: 'right' });
        doc.text(money(lineTotal), COL.total, y, { width: 50, align: 'right' });

        doc.y = y + rowHeight;
      });

      doc.moveTo(40, doc.y).lineTo(40 + pageWidth, doc.y).strokeColor(COLORS.divider).stroke();
      doc.moveDown(0.6);

      // 🔧 FIX 3: reservar espacio para totales antes de dibujarlos
      const RESERVE_FOR_TOTALS = 150;
      if (doc.y + RESERVE_FOR_TOTALS > contentBottom) {
        doc.addPage();
        doc.y = 40;
      }

      // ─── TOTALES ─────────────────────────────────────
      const totalsLabelX = 40 + pageWidth - 230;
      const totalsValueX = totalsLabelX + 140;
      const totalsValueWidth = 90;

      doc.fontSize(9).font('Helvetica').fillColor(COLORS.text);
      doc.text('Subtotal (sin impuestos):', totalsLabelX, doc.y);
      doc.text(money(creditNote.subtotal), totalsValueX, doc.y, { width: totalsValueWidth, align: 'right' });
      doc.moveDown(0.2);

      if (creditNote.discountTotal && Number(creditNote.discountTotal) > 0) {
        doc.text('Descuento:', totalsLabelX, doc.y);
        doc.text(`-${money(creditNote.discountTotal)}`, totalsValueX, doc.y, { width: totalsValueWidth, align: 'right' });
        doc.moveDown(0.2);
      }

      doc.text('IVA:', totalsLabelX, doc.y);
      doc.text(money(creditNote.taxTotal), totalsValueX, doc.y, { width: totalsValueWidth, align: 'right' });
      doc.moveDown(0.4);

      doc.fontSize(11).font('Helvetica-Bold').fillColor(COLORS.accent);
      doc.text('TOTAL ACREDITADO:', totalsLabelX, doc.y);
      doc.text(money(creditNote.total), totalsValueX, doc.y, { width: totalsValueWidth, align: 'right' });
      doc.moveDown(0.8);

      // ─── CLAVE DE ACCESO ────────────────────────────
      if (creditNote.claveAcceso) {
        if (doc.y + 40 > contentBottom) {
          doc.addPage();
          doc.y = 40;
        }
        doc.fontSize(7.5).font('Helvetica-Bold').fillColor(COLORS.header)
          .text('CLAVE DE ACCESO / N° AUTORIZACIÓN:', 40, doc.y, { width: pageWidth });
        doc.moveDown(0.15);
        doc.font('Courier').fontSize(8).fillColor(COLORS.info)
          .text(sanitize(creditNote.claveAcceso, 49), 40, doc.y, { width: pageWidth });
        doc.moveDown(0.4);
      }

      // ─── OBSERVACIONES ──────────────────────────────
      // 🔧 FIX 22: mostrar notes si existe
      if (creditNote.notes) {
        if (doc.y + 30 > contentBottom) {
          doc.addPage();
          doc.y = 40;
        }
        doc.fontSize(7.5).font('Helvetica-Bold').fillColor(COLORS.header)
          .text('OBSERVACIONES:', 40, doc.y, { width: pageWidth });
        doc.font('Helvetica').fontSize(7.5).fillColor(COLORS.muted)
          .text(sanitize(creditNote.notes, 500), 40, doc.y, { width: pageWidth });
        doc.moveDown(0.3);
      }

      // ─── PIE DE PÁGINA con paginación ───────────────
      // 🔧 FIX 5: número de página "Página X de Y"
      const range = doc.bufferedPageRange();

      for (let i = 0; i < range.count; i++) {
        doc.switchToPage(i + range.start);

        const footerY = pageHeight - 85;
        const pageNum = i + 1;

        // Texto legal
        doc.fontSize(7).font('Helvetica').fillColor(COLORS.muted)
          .text(
            'Representación impresa de una nota de crédito electrónica autorizada por el SRI. ' +
            'Verifique su validez en www.sri.gob.ec',
            40, footerY,
            { width: pageWidth, align: 'center' }
          );

        // Número de página
        doc.fontSize(7).font('Helvetica').fillColor(COLORS.subtle)
          .text(`Página ${pageNum} de ${range.count}`, 40, footerY + 12, { width: pageWidth, align: 'right' });

        // Crédito del desarrollador
        doc.fontSize(6.5).font('Helvetica').fillColor(COLORS.subtle)
          .text(
            "Generado por ContadorApp · Creado por Roddy Ismael Ozaeta Cedeno · RUC: 1314899178001 · Ozaeta's Electronics · 2027",
            40, footerY + 22,
            { width: pageWidth, align: 'center' }
          );
      }

      log(
        'info',
        `RIDE NC ${cnNumber} generado: ${items.length} ítems · status=${statusKey} · ${range.count} página(s)`
      );

      doc.end();
    } catch (error) {
      log('error', `Error generando RIDE NC: ${error.message}`);
      reject(error);
    }
  });
}

module.exports = { generateCreditNoteRide };