const PDFDocument = require('pdfkit');
const path = require('path');

/**
 * Genera un RIDE (PDF) a partir de los datos de una factura autorizada.
 * @param {Object} invoice - Documento de factura con populate('contact')
 * @param {Object} company - Documento de la empresa emisora
 * @returns {Promise<Buffer>} Buffer del PDF
 */
function generateRide(invoice, company) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: 'A4', margin: 40 });
      const buffers = [];
      doc.on('data', (chunk) => buffers.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(buffers)));

      const pageWidth = doc.page.width - 80;

      // ── ENCABEZADO ──
      doc.fontSize(16).font('Helvetica-Bold').text(company.razonSocial, { align: 'left' });
      doc.fontSize(9).font('Helvetica').fillColor('#555');
      doc.text(`RUC: ${company.ruc}`);
      doc.text(`Dirección: ${company.dirMatriz}`);
      doc.text(`Obligado a llevar contabilidad: ${company.obligadoContabilidad ? 'SÍ' : 'NO'}`);
      doc.moveDown(0.5);

      // Línea divisoria
      doc.moveTo(40, doc.y).lineTo(40 + pageWidth, doc.y).strokeColor('#ddd').stroke();
      doc.moveDown(0.5);

      // ── TÍTULO ──
      doc.fillColor('#1e40af').fontSize(14).font('Helvetica-Bold')
        .text('FACTURA', { align: 'center' });
      doc.fillColor('#000').fontSize(10).font('Helvetica')
        .text(`No. ${invoice.number}`, { align: 'center' });
      doc.text(`Número de Autorización: ${invoice.numeroAutorizacion || 'PENDIENTE'}`, { align: 'center', fontSize: 8 });
      doc.text(`Fecha y hora de autorización: ${invoice.date ? new Date(invoice.date).toLocaleString('es-EC') : '—'}`, { align: 'center', fontSize: 8 });
      doc.moveDown(0.5);

      doc.moveTo(40, doc.y).lineTo(40 + pageWidth, doc.y).strokeColor('#ddd').stroke();
      doc.moveDown(0.5);

      // ── DATOS DEL COMPRADOR ──
      doc.fontSize(9).font('Helvetica-Bold').fillColor('#374151').text('DATOS DEL COMPRADOR');
      doc.fillColor('#000').font('Helvetica');
      doc.text(`Razón social: ${invoice.contact?.name || 'CONSUMIDOR FINAL'}`);
      doc.text(`Identificación: ${invoice.contact?.taxId || '9999999999999'}`);
      doc.text(`Email: ${invoice.contact?.email || '—'}`);
      doc.text(`Dirección: ${invoice.contact?.address || '—'}`);
      doc.moveDown(0.5);

      // ── TABLA DE ÍTEMS ──
      doc.fontSize(9).font('Helvetica-Bold').text('DETALLE');
      doc.moveDown(0.3);

      const tableTop = doc.y;
      const colX = [40, 80, 300, 350, 410, 480];

      // Headers
      doc.fontSize(8).font('Helvetica-Bold').fillColor('#1e40af');
      doc.text('Código', colX[0], tableTop);
      doc.text('Descripción', colX[1], tableTop);
      doc.text('Cant.', colX[2], tableTop);
      doc.text('P. Unit.', colX[3], tableTop);
      doc.text('Desc.', colX[4], tableTop);
      doc.text('Total', colX[5], tableTop, { width: 80, align: 'right' });

      doc.moveTo(40, tableTop + 12).lineTo(40 + pageWidth, tableTop + 12).strokeColor('#1e40af').stroke();

      let y = tableTop + 18;
      doc.fillColor('#000').font('Helvetica').fontSize(8);

      (invoice.items || []).forEach((item, i) => {
        doc.text(`ITEM${i + 1}`, colX[0], y);
        doc.text(item.description || '', colX[1], y, { width: 210, height: 20 });
        doc.text(String(item.quantity), colX[2], y);
        doc.text(`$${Number(item.unitPrice).toFixed(2)}`, colX[3], y);
        doc.text(`$${Number(item.discount || 0).toFixed(2)}`, colX[4], y);
        const lineTotal = item.quantity * item.unitPrice - (item.discount || 0);
        doc.text(`$${lineTotal.toFixed(2)}`, colX[5], y, { width: 80, align: 'right' });
        y += 16;
      });

      doc.moveTo(40, y + 4).lineTo(40 + pageWidth, y + 4).strokeColor('#ddd').stroke();
      y += 12;

      // ── TOTALES ──
      const totalsX = 340;
      doc.fontSize(9).font('Helvetica');
      doc.text('SUBTOTAL 15%:', totalsX, y);
      doc.text(`$${Number(invoice.subtotal || 0).toFixed(2)}`, totalsX + 150, y, { width: 80, align: 'right' });
      y += 14;
      doc.text('IVA 15%:', totalsX, y);
      doc.text(`$${Number(invoice.taxTotal || 0).toFixed(2)}`, totalsX + 150, y, { width: 80, align: 'right' });
      y += 14;
      doc.font('Helvetica-Bold').fontSize(11).fillColor('#1e40af');
      doc.text('TOTAL:', totalsX, y);
      doc.text(`$${Number(invoice.total || 0).toFixed(2)}`, totalsX + 150, y, { width: 80, align: 'right' });
      y += 24;

      // ── CLAVE DE ACCESO (simulada como texto + código de barras simple) ──
      if (invoice.claveAcceso) {
        doc.fillColor('#000').font('Helvetica-Bold').fontSize(8)
          .text('CLAVE DE ACCESO / N° AUTORIZACIÓN:', 40, y);
        y += 12;
        doc.font('Courier').fontSize(9).fillColor('#1e40af')
          .text(invoice.claveAcceso, 40, y, { width: pageWidth });
        y += 20;
      }

      // ── PIE ──
      doc.fontSize(7).fillColor('#666').font('Helvetica')
        .text(
          'Este documento es una representación impresa de un comprobante electrónico autorizado por el SRI. ' +
          'Verifique su validez en www.sri.gob.ec',
          40, doc.page.height - 60,
          { width: pageWidth, align: 'center' }
        );
      doc.text(
        `Generado por ContadorApp · Desarrollado por Roddy Ismael Ozaeta Cedeño (RUC: 1314899178001)`,
        40, doc.page.height - 40,
        { width: pageWidth, align: 'center' }
      );

      doc.end();
    } catch (error) {
      reject(error);
    }
  });
}

module.exports = { generateRide };