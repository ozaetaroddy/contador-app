const PDFDocument = require('pdfkit');
const {
  APP_NAME,
  CREATOR_FOOTER,
  CREATOR_META,
  getLogoBuffer,
} = require('../utils/branding');

// ═══════════════════════════════════════════════════
// Constantes
// ═══════════════════════════════════════════════════
const COLORS = {
  primary: '#1e40af',
  text: '#000000',
  muted: '#666666',
  subtle: '#9ca3af',
  divider: '#dddddd',
  accent: '#dc2626',
  lightBg: '#f1f5f9',
};

const FONTS = {
  regular: 'Helvetica',
  bold: 'Helvetica-Bold',
  italic: 'Helvetica-Oblique',
  mono: 'Courier',
};

const MAX_ROWS_SAFE = 10000; // límite razonable para evitar OOM

// ═══════════════════════════════════════════════════
// Logger
// ═══════════════════════════════════════════════════
const log = (level, msg) => {
  const prefix = { info: '📘', warn: '⚠️', error: '❌' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](
    `[${new Date().toISOString()}] ${prefix} [report-pdf] ${msg}`
  );
};

// ═══════════════════════════════════════════════════
// Helpers
// ═══════════════════════════════════════════════════

/**
 * Formatea fecha UTC-safe con hora.
 * dd/mm/yyyy hh:mm
 */
function formatDate(date) {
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

/**
 * Sanitiza un string para renderizar en PDF.
 * - Coerciona a string
 * - Quita caracteres de control (rompen el rendering de PDFKit)
 * - Normaliza NBSP
 * - Trunca a `maxLength`
 */
function sanitize(value, maxLength = 500) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/\u00A0/g, ' ') // NBSP → space
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, ' ') // control chars
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

/**
 * Dibuja watermark diagonal.
 * Guarda y restaura doc.y / doc.x para no afectar el layout.
 */
function drawWatermark(doc, text, color = '#000000', opacity = 0.08) {
  if (!text) return;
  const savedY = doc.y;
  const savedX = doc.x;
  const pageWidth = doc.page.width;
  const pageHeight = doc.page.height;

  doc.save();
  doc.translate(pageWidth / 2, pageHeight / 2);
  doc.rotate(-45);
  doc
    .fontSize(70)
    .font(FONTS.bold)
    .fillColor(color)
    .opacity(opacity)
    .text(sanitize(text, 50), -400, -40, { width: 800, align: 'center' });
  doc.opacity(1);
  doc.restore();

  doc.y = savedY;
  doc.x = savedX;
}

// ═══════════════════════════════════════════════════
// Main
// ═══════════════════════════════════════════════════
/**
 * Genera un PDF de reporte.
 *
 * @param {string} title - Título principal (requerido)
 * @param {string} [subtitle] - Subtítulo
 * @param {Array<Object>} sections - Secciones a renderizar
 * @param {Object} [options] - Opciones opcionales:
 *   - company: { razonSocial, ruc, ... }        → Muestra info de empresa en el header
 *   - watermark: string                          → Texto de watermark diagonal
 *   - watermarkColor: string                     → Color del watermark
 *   - pageSize: 'A4'|'LETTER'|'LEGAL'           → Tamaño de página (default A4)
 *   - appName: string                            → Nombre de la app (default 'ContadorApp')
 *   - footerText: string                         → Texto del pie
 *   - author: string                             → Autor en metadata PDF
 *   - allowEmptySections: boolean                → Permitir sections vacío
 *
 * Estructura de `section`:
 *   {
 *     title: 'Resumen',
 *     lines: [
 *       { type: 'header', text: 'Encabezado' },
 *       { type: 'row', left: 'Etiqueta', right: '$100.00' },
 *       { type: 'separator' },
 *       { type: 'text', text: 'Párrafo simple' },  // o { text: '...' }
 *       { type: 'spacer', height: 12 },
 *       { type: 'pageBreak' },
 *       { type: 'table', columns: [{header, width, align}], rows: [[...]], totalRow: [...] },
 *     ]
 *   }
 *
 * @returns {Promise<Buffer>}
 */
function generateReportPdf(title, subtitle, sections, options = {}) {
  return new Promise((resolve, reject) => {
    try {
      // ─── Validaciones ──────────────────────────────
      if (!title || typeof title !== 'string') {
        throw new Error('title es requerido y debe ser string');
      }
      if (!Array.isArray(sections)) {
        throw new Error('sections debe ser un array');
      }
      if (sections.length === 0 && !options.allowEmptySections) {
        throw new Error('sections está vacío. Agrega al menos una sección.');
      }

      const safeTitle = sanitize(title, 200);
      const safeSubtitle = sanitize(subtitle || '', 300);
      const appName = sanitize(options.appName || APP_NAME, 50);
      const company = options.company || {};
      const companyName = sanitize(
        company.razonSocial || company.nombreComercial || '',
        200
      );
      const companyTradeName = sanitize(
        company.nombreComercial && company.nombreComercial !== company.razonSocial
          ? company.nombreComercial
          : '',
        200
      );
      const companyRuc = sanitize(company.ruc || '', 13);
      const companyAddress = sanitize(company.dirMatriz || '', 300);
      const logoBuffer = getLogoBuffer(options.logoBase64 || company.logoBase64);

      // ─── Documento ─────────────────────────────────
      const doc = new PDFDocument({
        size: options.pageSize || 'A4',
        margin: 50,
        bufferPages: true, // 🔧 FIX 1: necesario para paginación
        info: {
          // 🔧 FIX 14: metadata PDF
          Title: safeTitle,
          Author: options.author || companyName || appName,
          Subject: safeSubtitle || safeTitle,
          Creator: CREATOR_META,
          Keywords: 'reporte, contabilidad, SRI',
          CreationDate: new Date(),
        },
      });

      const buffers = [];
      let settled = false;

      // 🔧 FIX 22: manejo robusto de end/error sin resolver dos veces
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
      const pageWidth = doc.page.width;
      const pageHeight = doc.page.height;
      const margins = doc.page.margins;
      const contentLeft = margins.left;
      const contentWidth = pageWidth - margins.left - margins.right;
      const contentRight = contentLeft + contentWidth;
      const FOOTER_HEIGHT = 60;
      const contentBottom = pageHeight - margins.bottom - FOOTER_HEIGHT;

      // ─── Helper: header + watermark ────────────────
      // Encabezado principal: logo + razón social + RUC de la empresa emisora.
      // El nombre del software/creador queda en el pie del documento.
      // 🔧 FIX 3: header repetido en cada página nueva
      const drawHeader = (isFirstPage) => {
        let y = doc.y;

        if (companyName) {
          const topY = y;
          const logoSize = isFirstPage ? 58 : 36;
          let logoOffset = 0;

          if (logoBuffer) {
            try {
              doc.image(logoBuffer, contentLeft, topY, {
                fit: [logoSize, logoSize],
                valign: 'top',
              });
              logoOffset = logoSize + 12;
            } catch (logoErr) {
              log('warn', `No se pudo cargar el logo del reporte: ${logoErr.message}`);
            }
          }

          const companyX = contentLeft + logoOffset;
          const companyWidth = contentWidth - logoOffset;

          doc
            .fontSize(isFirstPage ? 17 : 12)
            .font(FONTS.bold)
            .fillColor(COLORS.primary)
            .text(companyName, companyX, topY, { width: companyWidth });
          let textY = doc.y;

          if (companyRuc) {
            doc
              .fontSize(isFirstPage ? 9.5 : 8)
              .font(FONTS.bold)
              .fillColor(COLORS.text)
              .text(`RUC: ${companyRuc}`, companyX, textY, { width: companyWidth });
            textY = doc.y;
          }

          if (isFirstPage && companyTradeName) {
            doc
              .fontSize(8.5)
              .font(FONTS.regular)
              .fillColor(COLORS.muted)
              .text(`Nombre comercial: ${companyTradeName}`, companyX, textY, { width: companyWidth });
            textY = doc.y;
          }

          if (isFirstPage && companyAddress) {
            doc
              .fontSize(8.5)
              .font(FONTS.regular)
              .fillColor(COLORS.muted)
              .text(`Dirección matriz: ${companyAddress}`, companyX, textY, { width: companyWidth });
            textY = doc.y;
          }

          y = Math.max(textY, topY + (logoOffset ? logoSize : 0)) + 6;
        } else {
          doc
            .fontSize(isFirstPage ? 13 : 10)
            .font(FONTS.bold)
            .fillColor(COLORS.primary)
            .text(appName, contentLeft, y, { width: contentWidth, align: 'center' });
          y = doc.y + 2;
        }

        doc
          .fontSize(isFirstPage ? 14 : 10.5)
          .font(FONTS.bold)
          .fillColor(COLORS.text)
          .text(safeTitle, contentLeft, y, { width: contentWidth, align: 'center' });
        y = doc.y;

        if (safeSubtitle) {
          doc
            .fontSize(isFirstPage ? 9.5 : 8.5)
            .font(FONTS.regular)
            .fillColor(COLORS.muted)
            .text(safeSubtitle, contentLeft, y, { width: contentWidth, align: 'center' });
          y = doc.y;
        }

        doc.y = y + 6;
        doc
          .moveTo(contentLeft, doc.y)
          .lineTo(contentRight, doc.y)
          .strokeColor(COLORS.divider)
          .stroke();
        doc.moveDown(0.5);
      };

      // ─── Helper: nueva página con header ───────────
      // 🔧 FIX 1 + 3 + 16: page break + header repetido + watermark en cada página
      const addPageWithHeader = () => {
        doc.addPage();
        drawHeader(false);
        if (options.watermark) {
          drawWatermark(doc, options.watermark, options.watermarkColor || '#000000');
        }
      };

      // ─── Helper: verificar espacio ─────────────────
      const ensureSpace = (needed) => {
        if (doc.y + needed > contentBottom) {
          addPageWithHeader();
          return true;
        }
        return false;
      };

      // ─── Watermark primera página ──────────────────
      if (options.watermark) {
        drawWatermark(doc, options.watermark, options.watermarkColor || '#000000');
      }

      // ─── Header primera página ─────────────────────
      drawHeader(true);

      // ─── Render sections ───────────────────────────
      let totalLines = 0;

      sections.forEach((section, sIdx) => {
        if (!section || typeof section !== 'object') {
          log('warn', `Sección #${sIdx} inválida, saltando`);
          return;
        }
        if (!section.title) {
          log('warn', `Sección #${sIdx} sin título, saltando`);
          return;
        }

        // 🔧 FIX: reservar espacio para título + primera línea
        ensureSpace(40);

        // Título de sección
        doc
          .fontSize(11)
          .font(FONTS.bold)
          .fillColor(COLORS.primary)
          .text(sanitize(section.title, 200), contentLeft, doc.y, { width: contentWidth });
        doc.moveDown(0.3);

        const lines = Array.isArray(section.lines) ? section.lines : [];

        lines.forEach((line, lIdx) => {
          if (!line || typeof line !== 'object') return;
          const lineType = line.type || 'text';

          // ─── Page break explícito ─────────────────
          if (lineType === 'pageBreak') {
            addPageWithHeader();
            return;
          }

          // ─── Spacer ───────────────────────────────
          if (lineType === 'spacer') {
            const h = Number(line.height) || 10;
            ensureSpace(h + 4);
            doc.y += h;
            return;
          }

          // ─── Header ───────────────────────────────
          if (lineType === 'header') {
            ensureSpace(20);
            doc
              .fontSize(10)
              .font(FONTS.bold)
              .fillColor(COLORS.text)
              .text(sanitize(line.text, 500), contentLeft, doc.y, { width: contentWidth });
            doc.moveDown(0.15);
            totalLines++;
            return;
          }

          // ─── Separator ────────────────────────────
          if (lineType === 'separator') {
            ensureSpace(12);
            doc
              .moveTo(contentLeft, doc.y)
              .lineTo(contentRight, doc.y)
              .strokeColor(COLORS.divider)
              .stroke();
            doc.moveDown(0.25);
            return;
          }

          // ─── Row (2 columnas) ─────────────────────
          if (lineType === 'row') {
            // 🔧 FIX 4: trackear altura de ambas columnas
            const leftText = sanitize(line.left, 500);
            const rightText = sanitize(line.right, 500);

            ensureSpace(16);

            const y = doc.y;
            const colSplit = contentLeft + contentWidth * 0.55;
            const leftWidth = contentWidth * 0.55 - 6;
            const rightWidth = contentWidth * 0.45 - 6;

            doc
              .fontSize(10)
              .font(FONTS.regular)
              .fillColor(COLORS.text)
              .text(leftText || ' ', contentLeft, y, { width: leftWidth });
            const afterLeft = doc.y;

            doc
              .fontSize(10)
              .font(FONTS.regular)
              .fillColor(COLORS.text)
              .text(rightText || ' ', colSplit, y, { width: rightWidth, align: 'right' });
            const afterRight = doc.y;

            doc.y = Math.max(afterLeft, afterRight) + 2;
            totalLines++;
            return;
          }

          // ─── Table (multi-columna) ────────────────
          // 🔧 FIX 21: soporte para tablas
          if (lineType === 'table') {
            const columns = Array.isArray(line.columns) ? line.columns : [];
            const rows = Array.isArray(line.rows) ? line.rows : [];
            if (columns.length === 0) return;

            const totalColWidth = columns.reduce((s, c) => s + (Number(c.width) || 100), 0);
            const scale = totalColWidth > 0 ? contentWidth / totalColWidth : 1;

            const colPositions = [];
            let cursorX = contentLeft;
            columns.forEach((col) => {
              const w = (Number(col.width) || 100) * scale;
              colPositions.push({
                x: cursorX,
                width: w,
                align: col.align || 'left',
              });
              cursorX += w;
            });

            // Header
            ensureSpace(20);
            let headerY = doc.y;
            doc.fontSize(9).font(FONTS.bold).fillColor(COLORS.primary);
            let maxHeaderBottom = headerY;
            columns.forEach((col, i) => {
              const pos = colPositions[i];
              doc.text(sanitize(col.header || '', 100), pos.x, headerY, {
                width: pos.width,
                align: pos.align,
              });
              if (doc.y > maxHeaderBottom) maxHeaderBottom = doc.y;
            });
            doc.y = maxHeaderBottom + 2;
            doc.moveTo(contentLeft, doc.y).lineTo(contentRight, doc.y)
              .strokeColor(COLORS.primary).stroke();
            doc.y += 3;

            // Rows
            rows.forEach((row) => {
              ensureSpace(14);
              const rowY = doc.y;
              doc.fontSize(8).font(FONTS.regular).fillColor(COLORS.text);
              let maxBottom = rowY;
              if (Array.isArray(row)) {
                row.forEach((cell, i) => {
                  const pos = colPositions[i];
                  if (!pos) return;
                  doc.text(sanitize(cell, 200) || ' ', pos.x, rowY, {
                    width: pos.width,
                    align: pos.align,
                  });
                  if (doc.y > maxBottom) maxBottom = doc.y;
                });
              }
              doc.y = maxBottom + 2;
              totalLines++;
            });

            // Total row (opcional)
            if (Array.isArray(line.totalRow)) {
              ensureSpace(18);
              doc.moveTo(contentLeft, doc.y).lineTo(contentRight, doc.y)
                .strokeColor(COLORS.divider).stroke();
              doc.y += 3;
              const totalY = doc.y;
              doc.fontSize(9).font(FONTS.bold).fillColor(COLORS.text);
              let maxBottom = totalY;
              line.totalRow.forEach((cell, i) => {
                const pos = colPositions[i];
                if (!pos) return;
                doc.text(sanitize(cell, 200) || ' ', pos.x, totalY, {
                  width: pos.width,
                  align: pos.align,
                });
                if (doc.y > maxBottom) maxBottom = doc.y;
              });
              doc.y = maxBottom + 2;
            }
            return;
          }

          // ─── Texto por defecto ────────────────────
          ensureSpace(16);
          doc
            .fontSize(10)
            .font(FONTS.regular)
            .fillColor(COLORS.text)
            .text(sanitize(line.text, 2000) || ' ', contentLeft, doc.y, { width: contentWidth });
          totalLines++;

          // Guard de seguridad
          if (totalLines > MAX_ROWS_SAFE) {
            log('warn', `Límite de ${MAX_ROWS_SAFE} líneas alcanzado. Truncando.`);
            return;
          }
        });

        doc.moveDown(0.7);
      });

      // ─── Footer con paginación ─────────────────────
      // 🔧 FIX 2 + 5: número de página + posición correcta
      const range = doc.bufferedPageRange();
      const generatedAt = formatDate(new Date());

      const footerText = options.footerText || CREATOR_FOOTER;

      for (let i = 0; i < range.count; i++) {
        doc.switchToPage(i + range.start);

        // Y del footer (bottom del área de contenido + espacio)
        const footerY = pageHeight - margins.bottom + 5;

        // Línea divisoria del pie
        doc
          .moveTo(contentLeft, footerY - 6)
          .lineTo(contentRight, footerY - 6)
          .strokeColor(COLORS.divider)
          .stroke();

        // Crédito del creador/software al final del reporte
        doc
          .fontSize(7)
          .font(FONTS.regular)
          .fillColor(COLORS.muted)
          .text(sanitize(footerText, 200), contentLeft, footerY, {
            width: contentWidth,
            align: 'center',
            lineBreak: false,
          });

        // Página + fecha
        doc
          .fontSize(7)
          .font(FONTS.regular)
          .fillColor(COLORS.subtle)
          .text(
            `Página ${i + 1} de ${range.count} · Generado: ${generatedAt}`,
            contentLeft,
            footerY + 10,
            { width: contentWidth, align: 'center', lineBreak: false }
          );
      }

      log(
        'info',
        `PDF "${safeTitle}" · ${range.count} página(s) · ${sections.length} sección(es) · ${totalLines} líneas`
      );

      doc.end();
    } catch (error) {
      log('error', `Error generando PDF: ${error.message}`);
      reject(error);
    }
  });
}

module.exports = { generateReportPdf };