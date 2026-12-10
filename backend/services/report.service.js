const PDFDocument = require('pdfkit');

function generateReportPdf(title, subtitle, sections) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: 'A4', margin: 50 });
      const buffers = [];
      doc.on('data', (c) => buffers.push(c));
      doc.on('end', () => resolve(Buffer.concat(buffers)));

      // Header
      doc.fontSize(18).font('Helvetica-Bold').fillColor('#1e40af').text('ContadorApp', { align: 'center' });
      doc.fontSize(14).font('Helvetica-Bold').fillColor('#000').text(title, { align: 'center' });
      doc.fontSize(9).font('Helvetica').fillColor('#666').text(subtitle, { align: 'center' });
      doc.moveDown(1);

      // Secciones
      sections.forEach((section) => {
        doc.fillColor('#1e40af').fontSize(12).font('Helvetica-Bold').text(section.title);
        doc.moveDown(0.3);
        doc.fillColor('#000').fontSize(10).font('Helvetica');
        section.lines.forEach((line) => {
          if (line.type === 'header') {
            doc.font('Helvetica-Bold').text(line.text);
            doc.font('Helvetica');
          } else if (line.type === 'row') {
            const y = doc.y;
            doc.text(line.left, 50, y, { width: 250 });
            doc.text(line.right, 300, y, { width: 245, align: 'right' });
          } else if (line.type === 'separator') {
            doc.moveTo(50, doc.y).lineTo(545, doc.y).strokeColor('#ddd').stroke();
            doc.moveDown(0.3);
          } else {
            doc.text(line.text);
          }
        });
        doc.moveDown(1);
      });

      // Pie
      doc.fontSize(7).fillColor('#666').text(
        `Generado por ContadorApp · Desarrollado por Roddy Ismael Ozaeta Cedeño (RUC: 1314899178001)`,
        50, doc.page.height - 40, { width: 495, align: 'center' }
      );

      doc.end();
    } catch (error) { reject(error); }
  });
}

module.exports = { generateReportPdf };