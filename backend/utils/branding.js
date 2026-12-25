// utils/branding.js
// Marca del creador y utilidades compartidas para el encabezado de la
// empresa emisora (nombre + RUC + logotipo) en RIDE y reportes PDF.

const APP_NAME = 'ContadorApp';
const CREATOR_NAME = 'Roddy Ismael Ozaeta Cedeño';
const CREATOR_RUC = '1314899178001';
const CREATOR_COMPANY = "Ozaeta's Electronics";
const CREATOR_YEAR = 2027;

const CREATOR_FOOTER =
  `Generado por ${APP_NAME} · Creado por ${CREATOR_NAME} · RUC: ${CREATOR_RUC} · ` +
  `${CREATOR_COMPANY} · ${CREATOR_YEAR}`;

const CREATOR_META =
  `${APP_NAME} v1.0 · ${CREATOR_NAME} · RUC: ${CREATOR_RUC} · ${CREATOR_COMPANY} · ${CREATOR_YEAR}`;

// Formatos que PDFKit puede incrustar directamente. Si el logo es webp u otro
// formato no soportado se devuelve null y el documento se genera sin logo.
const PDF_LOGO_REGEX = /^data:image\/(png|jpe?g);base64,([A-Za-z0-9+/]+={0,2})$/i;

let crcTable = null;
function crc32(buf) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = crcTable[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// Valida estructura y CRC de un PNG real. Evita que PDFKit quede colgado
// intentando incrustar un archivo truncado o corrupto que solo tenía cabecera.
function isValidPng(buf) {
  if (buf.length < 33) return false;
  if (
    buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47 ||
    buf[4] !== 0x0d || buf[5] !== 0x0a || buf[6] !== 0x1a || buf[7] !== 0x0a
  ) {
    return false;
  }
  let offset = 8;
  let first = true;
  let seenIhdr = false;
  let seenIdat = false;
  let seenIend = false;
  while (offset + 12 <= buf.length) {
    const len = buf.readUInt32BE(offset);
    if (len > 0x7fffffff) return false;
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const dataStart = offset + 8;
    const crcStart = dataStart + len;
    if (crcStart + 4 > buf.length) return false;
    if (first) {
      if (type !== 'IHDR' || len !== 13) return false;
      first = false;
      seenIhdr = true;
      const width = buf.readUInt32BE(dataStart);
      const height = buf.readUInt32BE(dataStart + 4);
      if (!width || !height || width > 20000 || height > 20000) return false;
    }
    const stored = buf.readUInt32BE(crcStart);
    if (stored !== crc32(buf.subarray(offset + 4, crcStart))) return false;
    if (type === 'IDAT') seenIdat = true;
    offset = crcStart + 4;
    if (type === 'IEND') {
      seenIend = true;
      break;
    }
  }
  return seenIhdr && seenIdat && seenIend;
}

// Validación estructural básica de JPEG: segmentos bien formados, SOF y EOI.
function isValidJpeg(buf) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return false;
  let offset = 2;
  let seenSof = false;
  while (offset + 1 < buf.length) {
    if (buf[offset] !== 0xff) return false;
    let marker = buf[offset + 1];
    while (marker === 0xff && offset + 2 < buf.length) {
      offset++;
      marker = buf[offset + 1];
    }
    if (marker === 0xd9) return false;
    if (marker === 0xda) {
      if (!seenSof) return false;
      const eoi = buf.lastIndexOf(Buffer.from([0xff, 0xd9]));
      return eoi > offset + 2;
    }
    if (marker >= 0xd0 && marker <= 0xd7) {
      offset += 2;
      continue;
    }
    if (offset + 3 >= buf.length) return false;
    const segLen = buf.readUInt16BE(offset + 2);
    if (segLen < 2 || offset + 2 + segLen > buf.length) return false;
    if (
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf)
    ) {
      if (segLen < 7) return false;
      seenSof = true;
    }
    offset += 2 + segLen;
  }
  return false;
}

/**
 * Convierte un logo Data URL (o base64 puro) en Buffer para PDFKit.
 * Devuelve null si está vacío, es inválido o no es un formato soportado.
 */
function getLogoBuffer(logoBase64) {
  if (!logoBase64 || typeof logoBase64 !== 'string') return null;
  try {
    const raw = logoBase64.trim();
    if (!raw) return null;

    let base64 = raw;
    const match = PDF_LOGO_REGEX.exec(raw);
    if (match) {
      base64 = match[2];
    } else if (/^data:/i.test(raw)) {
      return null;
    }

    const buffer = Buffer.from(base64, 'base64');
    if (buffer.length < 8) return null;

    // Verificar cabecera y estructura para evitar imágenes corruptas.
    const isPng = isValidPng(buffer);
    const isJpeg = !isPng && isValidJpeg(buffer);
    if (!isPng && !isJpeg) return null;

    return buffer;
  } catch {
    return null;
  }
}

module.exports = {
  APP_NAME,
  CREATOR_NAME,
  CREATOR_RUC,
  CREATOR_COMPANY,
  CREATOR_YEAR,
  CREATOR_FOOTER,
  CREATOR_META,
  getLogoBuffer,
};
