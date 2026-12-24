// utils/security.js
// Utilidades de endurecimiento compartidas (regex seguras y sanitización
// contra inyección de operadores NoSQL / prototype pollution).

const escapeRegex = (value) => String(value ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Construye un filtro $regex seguro (escapa metacaracteres y limita longitud).
const safeRegex = (value, { maxLength = 100 } = {}) => ({
  $regex: escapeRegex(String(value ?? '').trim().slice(0, maxLength)),
  $options: 'i',
});

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_DEPTH = 12;

function sanitizeValue(value, depth = 0) {
  if (depth > MAX_DEPTH) return undefined;
  if (Array.isArray(value)) {
    return value.map((v) => sanitizeValue(v, depth + 1));
  }
  if (value && typeof value === 'object') {
    // No tocar buffers ni fechas
    if (Buffer.isBuffer(value) || value instanceof Date) return value;
    const out = {};
    for (const [key, val] of Object.entries(value)) {
      if (
        DANGEROUS_KEYS.has(key) ||
        key.startsWith('$') ||
        key.includes('.')
      ) {
        continue;
      }
      const clean = sanitizeValue(val, depth + 1);
      if (clean !== undefined) out[key] = clean;
    }
    return out;
  }
  if (typeof value === 'string') {
    return value.includes('\0') ? value.replace(/\0/g, '') : value;
  }
  return value;
}

function sanitizeObject(obj) {
  if (!obj || typeof obj !== 'object' || Buffer.isBuffer(obj) || obj instanceof Date) return obj;
  return sanitizeValue(obj, 0);
}

// Middleware Express: elimina claves peligrosas ($, ., __proto__...) de
// body/query/params sin alterar los valores legítimos (ej. notas con "$").
function sanitizeRequest(req, res, next) {
  try {
    if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
      req.body = sanitizeObject(req.body);
    }
  } catch (_) {
    // Si no se puede reasignar, continuar (Joi valida igual)
  }
  try {
    if (req.query && typeof req.query === 'object') {
      const clean = sanitizeObject(req.query);
      Object.defineProperty(req, 'query', {
        value: clean,
        writable: true,
        configurable: true,
        enumerable: true,
      });
    }
  } catch (_) {
    // ignorar
  }
  try {
    if (req.params && typeof req.params === 'object') {
      const clean = sanitizeObject(req.params);
      for (const k of Object.keys(req.params)) {
        if (!(k in clean)) delete req.params[k];
      }
      Object.assign(req.params, clean);
    }
  } catch (_) {
    // ignorar
  }
  next();
}

module.exports = { escapeRegex, safeRegex, sanitizeObject, sanitizeRequest };
