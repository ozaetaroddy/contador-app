// utils/image.js
// Validación de imágenes embebidas como Data URL (fotos de perfil y logos).
// Se valida formato permitido, tamaño máximo y cabecera real del archivo para
// evitar contenido arbitrario o imágenes corruptas en base de datos / RIDE.

const DATA_URL_REGEX = /^data:image\/(png|jpe?g|webp);base64,([A-Za-z0-9+/]+={0,2})$/i;

const normalizeType = (type) => {
  const t = String(type || '').toLowerCase();
  return t === 'jpg' ? 'jpeg' : t;
};

function hasValidMagicBytes(type, buffer) {
  if (!buffer || buffer.length < 12) return false;
  if (type === 'png') {
    return (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a
    );
  }
  if (type === 'jpeg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (type === 'webp') {
    return (
      buffer.slice(0, 4).toString('ascii') === 'RIFF' &&
      buffer.slice(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

/**
 * Valida un Data URL de imagen.
 * @param {unknown} value
 * @param {{ allowedTypes?: string[], maxBytes?: number, maxLength?: number }} options
 */
function isValidImageDataUrl(
  value,
  { allowedTypes = ['png', 'jpeg', 'webp'], maxBytes = 360 * 1024, maxLength = 500000 } = {}
) {
  if (value === '' || value === null || value === undefined) return true;
  if (typeof value !== 'string') return false;
  if (value.length > maxLength) return false;

  const match = DATA_URL_REGEX.exec(value);
  if (!match) return false;

  const type = normalizeType(match[1]);
  if (!allowedTypes.includes(type)) return false;

  let buffer;
  try {
    buffer = Buffer.from(match[2], 'base64');
  } catch {
    return false;
  }
  if (!buffer.length || buffer.length > maxBytes) return false;
  if (!hasValidMagicBytes(type, buffer)) return false;

  // Rechazar base64 con relleno inválido o bytes que no correspondan.
  const expectedLength = Math.ceil(buffer.length / 3) * 4;
  if (match[2].length !== expectedLength) return false;

  return true;
}

module.exports = { isValidImageDataUrl, hasValidMagicBytes };
