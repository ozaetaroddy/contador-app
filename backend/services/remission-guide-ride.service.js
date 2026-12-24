const PDFDocument = require('pdfkit');

// ─── Constantes ─────────────────────────────────────────
const MOTIVO_MAP = {
  '01': 'Venta',
  '02': 'Compra',
  '03': 'Traslado entre establecimientos de la misma empresa',
  '04': 'Traslado por importación/exportación',
  '05': 'Devolución',
  '06': 'Traslado por mantenimiento',
  '07': 'Traslado por garantía',
  '08': 'Otros',
};

const TIPO_ID_MAP = {
  '04': 'RUC',
  '05': 'Cédula',
  '06': 'Pasaporte',
  '07': 'Consumidor Final',
  '08': 'Identificación del Exterior',
};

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
  accent: '#0f766e',
  header: '#1e293b',
  info: '#1e40af',
};

// ─── Logger ─────────────────────────────────────────────
const log = (level, msg) => {
  const prefix = { info: '📘', warn: '⚠️', error: '❌' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](`${prefix} [remission-guide-ride] ${msg}`);
};

// ─── Helpers ────────────────────────────────────────────
function formatDate(date) {
  if (!date) return '—';
  const d = new Date(date);
  if (isNaN(d.getTime())) return '—';
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${d.getUTCFullYear()}`;
}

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

function weightNumber(n) {
  const num = Number(n);
  if (!Number.isFinite(num)) return '0.00';
  return num.toFixed(2);
}

function sanitize(value, maxLength = 300) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/[\x00-\x1F\x7F]/g, '')
    .trim()
    .slice(0, maxLength);
}

function getMotivoText(guide) {
  if (guide.motivoTraslado === '08') {
    return sanitize(guide.motivoTrasladoDescripcion, 300) || 'Otros';
  }
  if (guide.motivoTraslado && MOTIVO_MAP[guide.motivoTraslado]) {
    return MOTIVO_MAP[guide.motivoTraslado];
  }
  return sanitize(guide.motivoTrasladoDescripcion, 300) || '—';
}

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
 * Genera el RIDE (PDF) de una guía de remisión.
 * @param {Object} guide - Documento RemissionGuide
 * @param {Object} company - Documento Company
 * @returns {Promise<Buffer>}
 */
function generateRemissionGuideRide(guide, company) {
  return new Promise((resolve, reject) => {
    try {
      if (!guide) throw new Error('guide es requerido');
      if (!company) throw new Error('company es requerido');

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
      const FOOTER_HEIGHT = 90;
      const contentBottom = pageHeight - 40 - FOOTER_HEIGHT;

      // ─── Datos saneados ─────────────────────────────
      const companyData = guide.companySnapshot || company;
      const buyer = guide.buyerSnapshot || guide.contact || {};
      const ruta = guide.ruta || {};
      const partida = ruta.puntoPartida || {};
      const llegada = ruta.puntoLlegada || {};
      const transportista = guide.transportista || {};
      const vehiculo = guide.vehiculo || {};
      const invoiceRef = guide.invoiceRef || {};
      const documentoAduanero = guide.documentoAduanero || {};

      const guideNumber = sanitize(guide.number, 20);
      const motivoText = getMotivoText(guide);

      const statusKey = guide.sriStatus || 'pending';
      const watermark = STATUS_WATERMARK[statusKey];
      if (watermark) drawWatermark(doc, watermark.text, watermark.color);

      // ─── ENCABEZADO: Logo + Empresa ─────────────────
      const headerY = doc.y;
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

      if (companyData.obligadoContabilidad !== undefined && companyData.obligadoContabilidad !== null) {
        doc.text(
          `Obligado a llevar contabilidad: ${companyData.obligadoContabilidad ? 'SÍ' : 'NO'}`,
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
        .text('GUÍA DE REMISIÓN', 40, doc.y, { width: pageWidth, align: 'center' });
      doc.fontSize(11).font('Helvetica').fillColor(COLORS.text)
        .text(`No. ${guideNumber || '—'}`, 40, doc.y, { width: pageWidth, align: 'center' });

      if (guide.periodoFiscal) {
        doc.fontSize(8).fillColor(COLORS.muted)
          .text(`Período fiscal: ${sanitize(guide.periodoFiscal, 7)}`, 40, doc.y, { width: pageWidth, align: 'center' });
      }
      if (guide.numeroAutorizacion) {
        doc.fontSize(8).fillColor(COLORS.muted)
          .text(`N° Autorización SRI: ${sanitize(guide.numeroAutorizacion, 49)}`, 40, doc.y, { width: pageWidth, align: 'center' });
      }
      if (guide.authorizedAt) {
        doc.text(
          `Fecha y hora de autorización: ${formatDateTime(guide.authorizedAt)}`,
          40, doc.y, { width: pageWidth, align: 'center' }
        );
      }

      doc.moveDown(0.5);
      doc.moveTo(40, doc.y).lineTo(40 + pageWidth, doc.y).strokeColor(COLORS.divider).stroke();
      doc.moveDown(0.6);

      // ─── DOS COLUMNAS: Datos del traslado + Destinatario
      const twoColY = doc.y;
      const colWidth = (pageWidth - 20) / 2;

      doc.fontSize(8.5).font('Helvetica-Bold').fillColor(COLORS.header)
        .text('DATOS DEL TRASLADO', 40, twoColY, { width: colWidth });
      doc.fontSize(8).font('Helvetica').fillColor(COLORS.text);
      doc.text(`Motivo: ${motivoText}`, 40, doc.y, { width: colWidth });
      doc.text(`Fecha inicio: ${formatDate(guide.fechaInicioTransporte)}`, 40, doc.y, { width: colWidth });
      doc.text(`Fecha fin: ${formatDate(guide.fechaFinTransporte)}`, 40, doc.y, { width: colWidth });
      doc.text(`Partida: ${sanitize(partida.direccion, 200) || '—'}`, 40, doc.y, { width: colWidth });
      doc.text(`Llegada: ${sanitize(llegada.direccion, 200) || '—'}`, 40, doc.y, { width: colWidth });
      if (documentoAduanero.numero) {
        doc.fontSize(7.5).fillColor(COLORS.muted)
          .text(
            `Documento aduanero: ${sanitize(documentoAduanero.tipo, 30) || '—'} ${sanitize(documentoAduanero.numero, 50)}`,
            40, doc.y, { width: colWidth }
          );
      }
      const leftColBottomY = doc.y;

      const rightX = 40 + colWidth + 20;
      doc.fontSize(8.5).font('Helvetica-Bold').fillColor(COLORS.header)
        .text('DESTINATARIO', rightX, twoColY, { width: colWidth });
      doc.fontSize(8).font('Helvetica').fillColor(COLORS.text);
      doc.text(`Razón social: ${sanitize(buyer.name, 200) || 'CONSUMIDOR FINAL'}`, rightX, doc.y, { width: colWidth });
      doc.text(`Identificación: ${sanitize(buyer.taxId, 20) || '9999999999999'}`, rightX, doc.y, { width: colWidth });
      if (llegada.direccion || buyer.address) {
        doc.text(`Dirección de entrega: ${sanitize(llegada.direccion || buyer.address, 200)}`, rightX, doc.y, { width: colWidth });
      }
      if (buyer.email) {
        doc.text(`Email: ${sanitize(buyer.email, 100)}`, rightX, doc.y, { width: colWidth });
      }
      if (buyer.phone) {
        doc.text(`Teléfono: ${sanitize(buyer.phone, 30)}`, rightX, doc.y, { width: colWidth });
      }
      const rightColBottomY = doc.y;

      doc.y = Math.max(leftColBottomY, rightColBottomY) + 4;
      doc.moveDown(0.4);

      // ─── TRANSPORTISTA Y VEHÍCULO ───────────────────
      const transportY = doc.y;
      doc.fontSize(8.5).font('Helvetica-Bold').fillColor(COLORS.header)
        .text('TRANSPORTISTA', 40, transportY, { width: colWidth });
      doc.fontSize(8).font('Helvetica').fillColor(COLORS.text);
      doc.text(`Razón social: ${sanitize(transportista.razonSocial || companyData.razonSocial, 200) || '—'}`, 40, doc.y, { width: colWidth });
      doc.text(`Identificación: ${sanitize(transportista.ruc || (guide.transportistaPropio ? companyData.ruc : ''), 20) || '—'}`, 40, doc.y, { width: colWidth });
      doc.text(`Tipo: ${TIPO_ID_MAP[transportista.tipoIdentificacion] || sanitize(transportista.tipoIdentificacion, 10) || 'RUC'}`, 40, doc.y, { width: colWidth });
      doc.text(`Transportista propio: ${guide.transportistaPropio ? 'SÍ' : 'NO'}`, 40, doc.y, { width: colWidth });
      const transportBottomY = doc.y;

      doc.fontSize(8.5).font('Helvetica-Bold').fillColor(COLORS.header)
        .text('VEHÍCULO', rightX, transportY, { width: colWidth });
      doc.fontSize(8).font('Helvetica').fillColor(COLORS.text);
      doc.text(`Placa: ${sanitize(vehiculo.placa || transportista.placa, 10) || '—'}`, rightX, doc.y, { width: colWidth });
      if (vehiculo.marca || vehiculo.modelo) {
        doc.text(`Marca/Modelo: ${sanitize([vehiculo.marca, vehiculo.modelo].filter(Boolean).join(' '), 100)}`, rightX, doc.y, { width: colWidth });
      }
      if (vehiculo.color) {
        doc.text(`Color: ${sanitize(vehiculo.color, 50)}`, rightX, doc.y, { width: colWidth });
      }
      if (vehiculo.numeroContenedor) {
        doc.text(`Contenedor: ${sanitize(vehiculo.numeroContenedor, 30)}`, rightX, doc.y, { width: colWidth });
      }
      const vehicleBottomY = doc.y;

      doc.y = Math.max(transportBottomY, vehicleBottomY) + 4;
      doc.moveDown(0.4);

      // ─── DOCUMENTO DE SUSTENTO ──────────────────────
      doc.fontSize(8.5).font('Helvetica-Bold').fillColor(COLORS.header)
        .text('DOCUMENTO DE SUSTENTO', 40, doc.y, { width: pageWidth });
      doc.fontSize(8).font('Helvetica').fillColor(COLORS.text);
      if (invoiceRef.number) {
        doc.text(
          `Factura No. ${sanitize(invoiceRef.number, 20)} · Fecha: ${formatDate(invoiceRef.date || guide.date)}` +
          (invoiceRef.numeroAutorizacion ? ` · Autorización: ${sanitize(invoiceRef.numeroAutorizacion, 49)}` : ''),
          40, doc.y, { width: pageWidth }
        );
      } else {
        doc.text('Sin documento de sustento', 40, doc.y, { width: pageWidth });
      }
      doc.moveDown(0.6);

      // ─── TABLA DE ÍTEMS ─────────────────────────────
      const COL = {
        codigo: 40,
        descripcion: 92,
        cantidad: 286,
        unidad: 325,
        peso: 373,
        precio: 417,
        total: 475,
      };

      const drawTableHeader = () => {
        const y = doc.y;
        doc.fontSize(7.5).font('Helvetica-Bold').fillColor(COLORS.accent);
        doc.text('Código', COL.codigo, y);
        doc.text('Descripción', COL.descripcion, y, { width: 190 });
        doc.text('Cant.', COL.cantidad, y, { width: 35, align: 'right' });
        doc.text('Unidad', COL.unidad, y, { width: 45 });
        doc.text('Peso', COL.peso, y, { width: 40, align: 'right' });
        doc.text('P.Unit', COL.precio, y, { width: 55, align: 'right' });
        doc.text('Total', COL.total, y, { width: 60, align: 'right' });
        doc.moveTo(40, y + 10).lineTo(40 + pageWidth, y + 10).strokeColor(COLORS.accent).stroke();
        doc.y = y + 14;
      };

      drawTableHeader();

      const items = Array.isArray(guide.items) ? guide.items : [];
      const rowHeight = 14;

      items.forEach((item, i) => {
        if (doc.y + rowHeight > contentBottom) {
          doc.addPage();
          doc.y = 40;
          drawTableHeader();
        }

        const y = doc.y;
        const qty = Number(item.quantity) || 0;
        const unitPrice = Number(item.unitPrice) || 0;
        const weight = Number(item.weight) || 0;
        const lineTotal = Number(item.total) || qty * unitPrice;

        doc.fontSize(7.5).font('Helvetica').fillColor(COLORS.text);
        doc.text(sanitize(item.productCode, 20) || `ITM${i + 1}`, COL.codigo, y, { width: 50 });
        doc.text(sanitize(item.description, 100), COL.descripcion, y, {
          width: 190,
          height: rowHeight,
          ellipsis: true,
        });
        doc.text(String(qty), COL.cantidad, y, { width: 35, align: 'right' });
        doc.text(sanitize(item.unit, 15) || 'Unidad', COL.unidad, y, { width: 45 });
        doc.text(weightNumber(weight), COL.peso, y, { width: 40, align: 'right' });
        doc.text(money(unitPrice), COL.precio, y, { width: 55, align: 'right' });
        doc.text(money(lineTotal), COL.total, y, { width: 60, align: 'right' });

        doc.y = y + rowHeight;
      });

      doc.moveTo(40, doc.y).lineTo(40 + pageWidth, doc.y).strokeColor(COLORS.divider).stroke();
      doc.moveDown(0.6);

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
      doc.text('Total unidades:', totalsLabelX, doc.y);
      doc.text(weightNumber(guide.totalUnits), totalsValueX, doc.y, { width: totalsValueWidth, align: 'right' });
      doc.moveDown(0.2);

      doc.text('Peso total (kg):', totalsLabelX, doc.y);
      doc.text(weightNumber(guide.totalWeight), totalsValueX, doc.y, { width: totalsValueWidth, align: 'right' });
      doc.moveDown(0.2);

      doc.text('Valor mercadería:', totalsLabelX, doc.y);
      doc.text(money(guide.totalValue), totalsValueX, doc.y, { width: totalsValueWidth, align: 'right' });
      doc.moveDown(0.8);

      // ─── CLAVE DE ACCESO ────────────────────────────
      if (guide.claveAcceso) {
        if (doc.y + 40 > contentBottom) {
          doc.addPage();
          doc.y = 40;
        }
        doc.fontSize(7.5).font('Helvetica-Bold').fillColor(COLORS.header)
          .text('CLAVE DE ACCESO / N° AUTORIZACIÓN:', 40, doc.y, { width: pageWidth });
        doc.moveDown(0.15);
        doc.font('Courier').fontSize(8).fillColor(COLORS.info)
          .text(sanitize(guide.claveAcceso, 49), 40, doc.y, { width: pageWidth });
        doc.moveDown(0.4);
      }

      // ─── OBSERVACIONES ──────────────────────────────
      if (guide.notes) {
        if (doc.y + 30 > contentBottom) {
          doc.addPage();
          doc.y = 40;
        }
        doc.fontSize(7.5).font('Helvetica-Bold').fillColor(COLORS.header)
          .text('OBSERVACIONES:', 40, doc.y, { width: pageWidth });
        doc.font('Helvetica').fontSize(7.5).fillColor(COLORS.muted)
          .text(sanitize(guide.notes, 500), 40, doc.y, { width: pageWidth });
        doc.moveDown(0.3);
      }

      // ─── PIE DE PÁGINA con paginación ───────────────
      const range = doc.bufferedPageRange();
      for (let i = 0; i < range.count; i++) {
        doc.switchToPage(i + range.start);
        const footerY = pageHeight - 85;
        const pageNum = i + 1;

        doc.fontSize(7).font('Helvetica').fillColor(COLORS.muted)
          .text(
            'Representación impresa de una guía de remisión electrónica autorizada por el SRI. ' +
            'Verifique su validez en www.sri.gob.ec',
            40, footerY,
            { width: pageWidth, align: 'center' }
          );

        doc.fontSize(7).font('Helvetica').fillColor(COLORS.subtle)
          .text(`Página ${pageNum} de ${range.count}`, 40, footerY + 12, { width: pageWidth, align: 'right' });

        doc.fontSize(6.5).font('Helvetica').fillColor(COLORS.subtle)
          .text(
            "Generado por ContadorApp · Creado por Roddy Ismael Ozaeta Cedeno · RUC: 1314899178001 · Ozaeta's Electronics · 2027",
            40, footerY + 22,
            { width: pageWidth, align: 'center' }
          );
      }

      log(
        'info',
        `RIDE GR ${guideNumber} generado: ${items.length} ítems · status=${statusKey} · ${range.count} página(s)`
      );

      doc.end();
    } catch (error) {
      log('error', `Error generando RIDE GR: ${error.message}`);
      reject(error);
    }
  });
}

module.exports = { generateRemissionGuideRide };
