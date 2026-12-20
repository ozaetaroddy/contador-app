const crypto = require('crypto');

// ═══════════════════════════════════════════════════
// Constantes
// ═══════════════════════════════════════════════════
const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;           // GCM: 12 bytes recomendado (96 bits)
const AUTH_TAG_LENGTH = 16;     // GCM: 16 bytes (128 bits)
const KEY_LENGTH = 32;          // AES-256: 32 bytes (256 bits)
const SALT_LENGTH = 16;         // Salt único por encriptación (v2)
const LEGACY_SALT = 'salt';     // Salt fijo de v1 (backward compat)
const V2_PREFIX = 'v2:';        // Prefijo de formato v2

// Longitudes mínimas decodificadas (bytes) para validar
const V1_MIN_BYTES = IV_LENGTH + AUTH_TAG_LENGTH; // 28 bytes
const V2_MIN_BYTES = SALT_LENGTH + IV_LENGTH + AUTH_TAG_LENGTH; // 44 bytes

// ═══════════════════════════════════════════════════
// Logger
// ═══════════════════════════════════════════════════
const log = (level, msg) => {
  const prefix = { info: '📘', warn: '⚠️', error: '❌' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](
    `[${new Date().toISOString()}] ${prefix} [encryption] ${msg}`
  );
};

// ═══════════════════════════════════════════════════
// Validación de ENCRYPTION_KEY al cargar el módulo
// ═══════════════════════════════════════════════════
// 🔧 FIX 1: NO crashea al importar; solo advierte.
//           El error real se lanza cuando se usa encrypt/decrypt.
(function validateEnvKeyOnLoad() {
  const key = process.env.ENCRYPTION_KEY;
  if (!key || typeof key !== 'string') {
    log('warn', 'ENCRYPTION_KEY no configurada. encrypt/decrypt fallarán cuando se usen.');
    return;
  }
  if (key.length < 16) {
    log('error', `ENCRYPTION_KEY tiene solo ${key.length} caracteres. Se requiere mínimo 16 (recomendado 32+).`);
    return;
  }
  if (key.length < 32) {
    log('warn', `ENCRYPTION_KEY tiene ${key.length} caracteres. Se recomienda al menos 32 para producción.`);
    return;
  }
  log('info', `ENCRYPTION_KEY configurada (${key.length} caracteres)`);
})();

// ═══════════════════════════════════════════════════
// Derivación de claves (lazy, cacheada)
// ═══════════════════════════════════════════════════
let _v1Key = null;
let _keyError = null;

/**
 * 🔧 FIX 2: valida el ENCRYPTION_KEY al primer uso.
 * Lanza error claro si falta o es débil.
 */
function _getMasterSecret() {
  if (_keyError) throw _keyError;

  const secret = process.env.ENCRYPTION_KEY;
  if (!secret || typeof secret !== 'string') {
    _keyError = new Error(
      'ENCRYPTION_KEY no está configurada. ' +
      'Configúrala en Render → Environment. ' +
      'Ej: `openssl rand -hex 32`'
    );
    throw _keyError;
  }

  if (secret.length < 16) {
    _keyError = new Error(
      `ENCRYPTION_KEY es demasiado corta (${secret.length} chars). ` +
      'Se requiere mínimo 16, recomendado 32+.'
    );
    throw _keyError;
  }

  return secret;
}

/**
 * Clave derivada con salt legacy (para v1 y backward compat).
 * Se cachea porque siempre usa el mismo salt.
 */
function _getV1Key() {
  if (!_v1Key) {
    _v1Key = crypto.scryptSync(_getMasterSecret(), LEGACY_SALT, KEY_LENGTH);
  }
  return _v1Key;
}

/**
 * Deriva una clave desde el master + salt único (para v2).
 * No se cachea porque cada salt es diferente.
 */
function _deriveKeyForSalt(salt) {
  return crypto.scryptSync(_getMasterSecret(), salt, KEY_LENGTH);
}

// ═══════════════════════════════════════════════════
// Validación de inputs
// ═══════════════════════════════════════════════════
// 🔧 FIX 3: valida tipo de buffer
function _assertBuffer(value, name = 'buffer') {
  if (!Buffer.isBuffer(value)) {
    throw new TypeError(
      `${name} debe ser un Buffer, recibido: ${value === null ? 'null' : typeof value}`
    );
  }
}

// 🔧 FIX 3: valida tipo de string
function _assertString(value, name = 'data') {
  if (typeof value !== 'string') {
    throw new TypeError(
      `${name} debe ser un string, recibido: ${value === null ? 'null' : typeof value}`
    );
  }
  if (value.length === 0) {
    throw new Error(`${name} está vacío`);
  }
}

// ═══════════════════════════════════════════════════
// Detección de formato
// ═══════════════════════════════════════════════════
/**
 * 🔧 FIX 7: detecta si un string es un ciphertext válido.
 * Acepta v1 y v2. Retorna true si parece un dato encriptado.
 */
function isEncrypted(value) {
  if (!value || typeof value !== 'string') return false;

  // v2: prefijo "v2:" + base64
  if (value.startsWith(V2_PREFIX)) {
    const b64 = value.slice(V2_PREFIX.length);
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return false;
    // La longitud base64 de 44 bytes es ~60 chars
    return b64.length >= Math.ceil(V2_MIN_BYTES * 4 / 3) - 2;
  }

  // v1: base64 sin prefijo, mínimo ~40 chars (28 bytes → 40 b64 chars)
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return false;
  return value.length >= Math.ceil(V1_MIN_BYTES * 4 / 3) - 2;
}

/**
 * 🔧 FIX 8: devuelve la versión del formato de un ciphertext.
 * @returns {1|2|null} - null si no parece encriptado
 */
function getEncryptionVersion(value) {
  if (!value || typeof value !== 'string') return null;
  if (value.startsWith(V2_PREFIX)) return 2;
  if (isEncrypted(value)) return 1;
  return null;
}

// ═══════════════════════════════════════════════════
// V2: encriptación con salt único por operación
// ═══════════════════════════════════════════════════
/**
 * 🔧 FIX 6 + 7: formato v2.
 * Formato: "v2:" + base64(salt(16) + iv(12) + authTag(16) + ciphertext)
 * - Cada encriptación genera un salt aleatorio (16 bytes)
 * - La key se deriva del master + salt único
 * - Ciphertexts de mismo plaintext son diferentes
 */
function _encryptV2(buffer) {
  const salt = crypto.randomBytes(SALT_LENGTH);
  const key = _deriveKeyForSalt(salt);
  const iv = crypto.randomBytes(IV_LENGTH);

  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const ciphertext = Buffer.concat([cipher.update(buffer), cipher.final()]);
  const authTag = cipher.getAuthTag();

  const combined = Buffer.concat([salt, iv, authTag, ciphertext]);
  return V2_PREFIX + combined.toString('base64');
}

/**
 * Desencripta formato v2.
 * 🔧 FIX 4 + 5: valida longitud antes de operar.
 * 🔧 FIX 9: errores claros para tampering.
 */
function _decryptV2(str) {
  const b64 = str.slice(V2_PREFIX.length);
  const combined = Buffer.from(b64, 'base64');

  if (combined.length < V2_MIN_BYTES) {
    throw new Error(
      `Datos v2 corruptos: se esperaban al menos ${V2_MIN_BYTES} bytes, ` +
      `se recibieron ${combined.length}. El ciphertext puede estar truncado.`
    );
  }

  const salt = combined.subarray(0, SALT_LENGTH);
  const iv = combined.subarray(SALT_LENGTH, SALT_LENGTH + IV_LENGTH);
  const authTag = combined.subarray(
    SALT_LENGTH + IV_LENGTH,
    SALT_LENGTH + IV_LENGTH + AUTH_TAG_LENGTH
  );
  const ciphertext = combined.subarray(SALT_LENGTH + IV_LENGTH + AUTH_TAG_LENGTH);

  const key = _deriveKeyForSalt(salt);
  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);

  try {
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch (err) {
    // GCM auth tag mismatch = datos alterados o clave incorrecta
    throw new Error(
      'No se pudo desencriptar (v2): datos corruptos, alterados o ENCRYPTION_KEY incorrecta. ' +
      'Si la ENCRYPTION_KEY cambió recientemente, los datos cifrados con la clave anterior no son recuperables.'
    );
  }
}

// ═══════════════════════════════════════════════════
// V1: encriptación legacy (para backward compat)
// ═══════════════════════════════════════════════════
/**
 * Formato v1 (legacy): base64(iv(12) + authTag(16) + ciphertext)
 * - Key derivada una sola vez con salt fijo 'salt'
 * - Compatible con datos encriptados por versiones anteriores del código
 */
function _encryptV1(buffer) {
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, _getV1Key(), iv);

  const ciphertext = Buffer.concat([cipher.update(buffer), cipher.final()]);
  const authTag = cipher.getAuthTag();

  const combined = Buffer.concat([iv, authTag, ciphertext]);
  return combined.toString('base64');
}

function _decryptV1(str) {
  const combined = Buffer.from(str, 'base64');

  if (combined.length < V1_MIN_BYTES) {
    throw new Error(
      `Datos v1 corruptos: se esperaban al menos ${V1_MIN_BYTES} bytes, ` +
      `se recibieron ${combined.length}.`
    );
  }

  const iv = combined.subarray(0, IV_LENGTH);
  const authTag = combined.subarray(IV_LENGTH, IV_LENGTH + AUTH_TAG_LENGTH);
  const ciphertext = combined.subarray(IV_LENGTH + AUTH_TAG_LENGTH);

  const decipher = crypto.createDecipheriv(ALGORITHM, _getV1Key(), iv);
  decipher.setAuthTag(authTag);

  try {
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch (err) {
    throw new Error(
      'No se pudo desencriptar (v1): datos corruptos, alterados o ENCRYPTION_KEY incorrecta.'
    );
  }
}

// ═══════════════════════════════════════════════════
// API pública
// ═══════════════════════════════════════════════════
/**
 * Encripta un Buffer.
 * @param {Buffer} buffer
 * @param {Object} [options]
 * @param {boolean} [options.legacy=false] - Si true, usa formato v1 (para testing/migración)
 * @returns {string} Ciphertext en formato v2 (o v1 si legacy=true)
 */
function encryptBuffer(buffer, options = {}) {
  _assertBuffer(buffer);
  if (options.legacy === true) {
    return _encryptV1(buffer);
  }
  return _encryptV2(buffer);
}

/**
 * Desencripta un ciphertext (auto-detecta v1 o v2).
 * @param {string} encryptedBase64
 * @returns {Buffer}
 */
function decryptBuffer(encryptedBase64) {
  _assertString(encryptedBase64, 'encryptedBase64');

  if (encryptedBase64.startsWith(V2_PREFIX)) {
    return _decryptV2(encryptedBase64);
  }

  // Fallback a v1 (backward compat con datos existentes)
  return _decryptV1(encryptedBase64);
}

// ═══════════════════════════════════════════════════
// Helpers para strings (caso común: passwords, tokens)
// ═══════════════════════════════════════════════════
/**
 * 🔧 FIX 13: wrapper para encriptar strings.
 * Uso típico: contraseñas del certificado .p12
 */
function encryptString(str, options = {}) {
  if (typeof str !== 'string') {
    throw new TypeError('encryptString requiere un string');
  }
  return encryptBuffer(Buffer.from(str, 'utf-8'), options);
}

/**
 * Desencripta a string (utf-8).
 */
function decryptToString(encrypted, options = {}) {
  return decryptBuffer(encrypted).toString('utf-8');
}

/**
 * 🔧 FIX 11: re-encripta datos con el formato y clave actuales.
 * Útil para migrar datos v1 → v2.
 * 
 * ⚠️ ADVERTENCIA: si cambiaste la ENCRYPTION_KEY, este método fallará
 *                porque necesita la clave original para desencriptar.
 */
function reencrypt(encrypted) {
  const plain = decryptBuffer(encrypted);
  return encryptBuffer(plain);
}

/**
 * Re-encripta un string (wrapper).
 */
function reencryptToString(encrypted) {
  const plain = decryptToString(encrypted);
  return encryptString(plain);
}

// ═══════════════════════════════════════════════════
// Diagnóstico
// ═══════════════════════════════════════════════════
/**
 * 🔧 FIX 12: test de round-trip para verificar que la encriptación funciona.
 * Útil para health checks y debugging.
 * 
 * @returns {{ ok: boolean, version?: number, encryptedLength?: number, error?: string }}
 */
function testRoundTrip() {
  try {
    const testData = Buffer.from(`ContadorApp-test-${Date.now()}-${Math.random()}`);
    const encrypted = encryptBuffer(testData);
    const decrypted = decryptBuffer(encrypted);

    if (!testData.equals(decrypted)) {
      return {
        ok: false,
        error: 'Round-trip mismatch: los datos desencriptados no coinciden con el original',
        version: getEncryptionVersion(encrypted),
      };
    }

    return {
      ok: true,
      version: getEncryptionVersion(encrypted),
      encryptedLength: encrypted.length,
      originalLength: testData.length,
    };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

/**
 * Verifica el estado de la configuración de encriptación.
 */
function checkConfig() {
  const result = {
    keyConfigured: Boolean(process.env.ENCRYPTION_KEY),
    keyLength: process.env.ENCRYPTION_KEY?.length || 0,
    keyStrong: (process.env.ENCRYPTION_KEY?.length || 0) >= 32,
    algorithm: ALGORITHM,
    format: 'v2 (default) with backward compat v1',
  };

  if (result.keyConfigured) {
    const roundTrip = testRoundTrip();
    result.roundTrip = roundTrip.ok;
    if (!roundTrip.ok) result.error = roundTrip.error;
  }

  return result;
}

// ═══════════════════════════════════════════════════
// Exports
// ═══════════════════════════════════════════════════
module.exports = {
  // Core
  encryptBuffer,
  decryptBuffer,

  // Wrappers para strings
  encryptString,
  decryptToString,

  // Re-encriptación (migración v1 → v2)
  reencrypt,
  reencryptToString,

  // Utilidades
  isEncrypted,
  getEncryptionVersion,

  // Diagnóstico
  testRoundTrip,
  checkConfig,
};