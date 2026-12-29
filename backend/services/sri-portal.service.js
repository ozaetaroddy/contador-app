// services/sri-portal.service.js
// Verificación de una cuenta del SRI en Línea para contrastar el perfil del
// contribuyente con los datos fiscales guardados en la empresa activa.
//
// Flujo (imitando al portal SRI en Línea):
//   1. GET al formulario de login Keycloak (realm "Internet", client
//      "app-sri-claves-angular") y guardado efímero de cookies en memoria.
//   2. POST de credenciales con la clave transformada igual que el formulario
//      oficial (md5 + sha512 en hexadecimal).
//   3. Intercambio del código de autorización por un token de acceso.
//   4. Consulta de las APIs privadas del SRI con el token en la cabecera.
//   5. Comparación con los datos de Company y sugerencia de actualizaciones.
//
// Seguridad:
//   - La clave SRI y el token viven solo en memoria durante esta solicitud.
//     No se guardan en base de datos, caché, cookies del navegador ni logs.
//   - Cada verificación abre su propio cookie jar efímero.
//   - Los errores se normalizan en español y nunca incluyen credenciales.

const crypto = require('node:crypto');
const {
  consultarRucSRI,
  isValidCedulaEC,
  parseSriDate,
} = require('./sri-consulta.service');

// ─── Endpoints oficiales del SRI en Línea ────────────
const PORTAL_BASE = 'https://srienlinea.sri.gob.ec';
const ALLOWED_PORTAL_HOSTS = new Set(['srienlinea.sri.gob.ec']);
const AUTH_BASE = `${PORTAL_BASE}/auth/realms/Internet`;
const AUTHORIZE_URL = `${AUTH_BASE}/protocol/openid-connect/auth`;
const TOKEN_URL = `${AUTH_BASE}/protocol/openid-connect/token`;
const CLIENT_ID = 'app-sri-claves-angular';
const REDIRECT_URI = `${PORTAL_BASE}/sri-en-linea/`;

const PERFIL_URL = `${PORTAL_BASE}/sri-catastro-sujeto-servicio-internet/rest/privado/contribuyente/perfil`;
const OBLIGACIONES_URL = `${PORTAL_BASE}/sri-obligacion-beneficio-servicio-internet/rest/privado/obligaciones/tributarias/vigentes`;
const ALERTAS_URL = `${PORTAL_BASE}/sri-obligacion-beneficio-servicio-internet/rest/privado/alertas/vencimiento`;
const DEUDA_URL = `${PORTAL_BASE}/sri-deudas-servicio-internet/rest/privado/consultaDeuda/existeDeudaFirme`;

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// Tiempos máximos (la verificación completa no debería superar ~45 s).
const OVERALL_TIMEOUT_MS = 45000;
const AUTH_GET_TIMEOUT_MS = 15000;
const LOGIN_POST_TIMEOUT_MS = 15000;
const TOKEN_TIMEOUT_MS = 12000;
const PROFILE_TIMEOUT_MS = 15000;
const OPTIONAL_TIMEOUT_MS = 10000;
const CATASTRO_TIMEOUT_MS = 12000;

const REGIMEN_LABELS = {
  general: 'Régimen General',
  rimpe_emprendedor: 'RIMPE Emprendedor',
  rimpe_negocio_popular: 'RIMPE Negocio Popular',
  rise: 'RISE',
};

// ─── Error normalizado ───────────────────────────────
class SriPortalError extends Error {
  constructor(message, { status = 502, code = 'SRI_PORTAL_ERROR', details = null } = {}) {
    super(message);
    this.name = 'SriPortalError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

// ─── Logger (nunca recibe credenciales ni tokens) ────
const log = (level, msg) => {
  const prefix = { info: '📘', warn: '⚠️', error: '❌' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](`[sri-portal] ${prefix} ${msg}`);
};

// ─── Helpers generales ───────────────────────────────
function onlyDigits(value) {
  return String(value || '').replace(/\D/g, '');
}

function stripAccents(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function normalizeText(value) {
  return stripAccents(value).toUpperCase().replace(/\s+/g, ' ').trim();
}

function normalizeComparable(value) {
  return stripAccents(value)
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function toArray(value) {
  if (value === undefined || value === null || value === '') return [];
  return Array.isArray(value) ? value : [value];
}

function stripTags(value) {
  return String(value || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripControlChars(value) {
  // eslint-disable-next-line no-control-regex
  return String(value || '').replace(/[\u0000-\u001f\u007f]/g, '').trim();
}

function normalizeDateLoose(value) {
  if (!value) return null;
  const str = String(value).trim();
  const parsed = parseSriDate(str);
  if (parsed) return parsed;
  const m = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  return null;
}

function normalizeLooseBoolean(value, depth = 0) {
  if (depth > 3 || value === null || value === undefined) return null;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') {
    const text = normalizeText(value);
    if (['TRUE', 'SI', 'S', '1', 'VERDADERO'].includes(text)) return true;
    if (['FALSE', 'NO', 'N', '0', 'FALSO'].includes(text)) return false;
    return null;
  }
  if (typeof value === 'object') {
    for (const key of [
      'objeto',
      'existe',
      'existeDeuda',
      'existeDeudaFirme',
      'ver',
      'valor',
      'respuesta',
      'resultado',
    ]) {
      if (Object.prototype.hasOwnProperty.call(value, key)) {
        const result = normalizeLooseBoolean(value[key], depth + 1);
        if (result !== null) return result;
      }
    }
  }
  return null;
}

// ─── Clave SRI: mismo hash que el formulario oficial ──
// El portal tiene un campo oculto `username` que llena su JavaScript con la
// identificación y envía `password = md5(clave) + sha512(clave)`.
function hashSriPassword(password) {
  const md5 = crypto.createHash('md5').update(String(password), 'utf8').digest('hex');
  const sha512 = crypto.createHash('sha512').update(String(password), 'utf8').digest('hex');
  return md5 + sha512;
}

// ─── Validación de URLs del portal (anti-SSRF en redirecciones) ──
// Solo se permite HTTPS contra el dominio oficial del portal SRI. Cualquier
// redirección o action de formulario fuera de ese dominio se bloquea.
function assertAllowedSriUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl));
  } catch {
    throw new SriPortalError(
      'El portal del SRI devolvió una dirección no válida. Intenta nuevamente más tarde.',
      { status: 502, code: 'SRI_UNSAFE_URL' }
    );
  }
  const host = parsed.hostname.toLowerCase();
  const hasUnsafeAuth = Boolean(parsed.username || parsed.password);
  const hasUnsafePort = Boolean(parsed.port && parsed.port !== '443');
  if (
    parsed.protocol !== 'https:' ||
    !ALLOWED_PORTAL_HOSTS.has(host) ||
    hasUnsafeAuth ||
    hasUnsafePort
  ) {
    log('warn', `URL fuera del dominio permitido del SRI bloqueada: ${parsed.protocol}//${host}`);
    throw new SriPortalError(
      'El portal del SRI devolvió una redirección no permitida. Intenta nuevamente más tarde.',
      { status: 502, code: 'SRI_UNSAFE_REDIRECT' }
    );
  }
  return parsed.toString();
}

// ─── Cookie jar efímero ──────────────────────────────
function createCookieJar() {
  const jar = new Map();
  return {
    store(res) {
      const list =
        typeof res?.headers?.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
      for (const raw of list) {
        if (!raw) continue;
        const line = String(raw);
        const [pair] = line.split(';');
        const idx = pair.indexOf('=');
        if (idx <= 0) continue;
        const name = pair.slice(0, idx).trim();
        const value = pair.slice(idx + 1).trim();
        if (!name) continue;
        if (/max-age=0/i.test(line) || value === '') jar.delete(name);
        else jar.set(name, value);
      }
    },
    header() {
      return [...jar.entries()].map(([key, value]) => `${key}=${value}`).join('; ');
    },
  };
}

// ─── fetch con timeout y errores en español ──────────
async function fetchSri(url, { timeoutMs = 15000, ...options } = {}) {
  const safeUrl = assertAllowedSriUrl(url);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(500, timeoutMs));
  try {
    return await fetch(safeUrl, {
      ...options,
      redirect: 'manual',
      signal: controller.signal,
      headers: {
        'User-Agent': BROWSER_UA,
        'Accept-Language': 'es-EC,es;q=0.9,en;q=0.8',
        ...(options.headers || {}),
      },
    });
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new SriPortalError(
        'El portal del SRI tardó demasiado en responder. Intenta nuevamente en unos segundos.',
        { status: 504, code: 'SRI_TIMEOUT' }
      );
    }
    throw new SriPortalError(
      'No se pudo conectar con el portal del SRI. Verifica tu conexión e intenta nuevamente.',
      { status: 502, code: 'SRI_NETWORK_ERROR' }
    );
  } finally {
    clearTimeout(timer);
  }
}

function remainingTimeout(deadline, maxMs) {
  const left = deadline - Date.now();
  if (left <= 250) {
    throw new SriPortalError(
      'El portal del SRI tardó demasiado en responder. Intenta nuevamente en unos segundos.',
      { status: 504, code: 'SRI_TIMEOUT' }
    );
  }
  return Math.min(maxMs, left);
}

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(
        new SriPortalError(
          'El portal del SRI tardó demasiado en responder. Intenta nuevamente en unos segundos.',
          { status: 504, code: 'SRI_TIMEOUT' }
        )
      );
    }, Math.max(250, ms));
    Promise.resolve(promise).then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

// ─── Parseo del formulario Keycloak ──────────────────
function extractLoginFormAction(html) {
  if (!html || typeof html !== 'string') return null;
  const formMatch = html.match(/<form[^>]*id=["']kc-form-login["'][^>]*>/i);
  if (!formMatch) return null;
  const actionMatch = formMatch[0].match(/action=["']([^"']+)["']/i);
  if (!actionMatch) return null;
  return actionMatch[1]
    .replace(/&amp;/g, '&')
    .replace(/&#x2F;/gi, '/')
    .replace(/&#47;/g, '/');
}

function extractLoginFeedback(html) {
  if (!html || typeof html !== 'string') return '';
  let match = html.match(/kc-feedback-text[^>]*>([\s\S]*?)<\//i);
  if (match) return stripTags(match[1]);
  match = html.match(/class=["'][^"']*alert-error[^"']*["'][^>]*>([\s\S]{0,500}?)<\/div>/i);
  if (match) return stripTags(match[1]);
  match = html.match(/id=["']input-error["'][^>]*>([\s\S]{0,300}?)<\//i);
  if (match) return stripTags(match[1]);
  return '';
}

function loginRejectedError(feedback) {
  const text = stripControlChars(feedback);
  const norm = normalizeText(text);
  if (/BLOQUE|LOCK|DEMASIADOS INTENTOS|INTENTOS FALLIDOS/.test(norm)) {
    return new SriPortalError(
      'La cuenta del SRI está bloqueada temporalmente por intentos fallidos. Espera unos minutos o recupera tu clave en el portal del SRI.',
      { status: 423, code: 'SRI_ACCOUNT_LOCKED' }
    );
  }
  if (
    !norm ||
    /CLAVE INVALIDA|CLAVE INVALID|USUARIO O CLAVE|CREDENCIALES|INCORRECT|NO EXISTE|NO ENCONTRAD|INACTIV|USUARIO NO/.test(
      norm
    )
  ) {
    return new SriPortalError(
      'La clave del SRI es incorrecta o la cuenta está inactiva. Verifica tus datos e intenta nuevamente.',
      { status: 422, code: 'SRI_INVALID_CREDENTIALS' }
    );
  }
  return new SriPortalError(
    `El SRI rechazó el inicio de sesión: ${text.slice(0, 200)}`,
    { status: 422, code: 'SRI_LOGIN_REJECTED' }
  );
}

function parseRedirectParams(location) {
  const url = new URL(location);
  const params = new URLSearchParams(url.hash ? url.hash.replace(/^#/, '') : '');
  for (const [key, value] of new URLSearchParams(url.search)) {
    if (!params.has(key)) params.set(key, value);
  }
  return params;
}

// ─── Paso 1 y 2: login en Keycloak ───────────────────
async function loginKeycloak({ identificacion, password }, deadline) {
  const jar = createCookieJar();
  const state = crypto.randomBytes(16).toString('hex');
  const authParams = new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT_URI,
    state,
    response_mode: 'fragment',
    response_type: 'code',
    scope: 'openid',
  });
  const htmlAccept = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8';
  let currentUrl = `${AUTHORIZE_URL}?${authParams.toString()}`;

  let res = await fetchSri(currentUrl, {
    timeoutMs: remainingTimeout(deadline, AUTH_GET_TIMEOUT_MS),
    headers: { Accept: htmlAccept },
  });

  // Seguir redirecciones previas al formulario (máx. 3 saltos).
  for (let i = 0; i < 3 && res.status >= 300 && res.status < 400; i++) {
    jar.store(res);
    const location = res.headers.get('location');
    if (!location) break;
    currentUrl = assertAllowedSriUrl(new URL(location, currentUrl).toString());
    const cookie = jar.header();
    res = await fetchSri(currentUrl, {
      timeoutMs: remainingTimeout(deadline, AUTH_GET_TIMEOUT_MS),
      headers: { Accept: htmlAccept, ...(cookie ? { Cookie: cookie } : {}) },
    });
  }
  jar.store(res);

  if (res.status < 200 || res.status >= 300) {
    throw new SriPortalError(
      `El portal del SRI respondió con error (HTTP ${res.status}) al cargar el inicio de sesión.`,
      { status: 502, code: 'SRI_HTTP_ERROR' }
    );
  }

  const loginHtml = await res.text();
  const action = extractLoginFormAction(loginHtml);
  if (!action) {
    throw new SriPortalError(
      'No se encontró el formulario de inicio de sesión del SRI. El portal puede haber cambiado; intenta más tarde.',
      { status: 502, code: 'SRI_LOGIN_FORM_NOT_FOUND' }
    );
  }
  const actionUrl = assertAllowedSriUrl(new URL(action, currentUrl).toString());

  const body = new URLSearchParams({
    username: String(identificacion),
    password: hashSriPassword(password),
    login: 'Ingresar',
  });
  const cookieForLogin = jar.header();
  let loginRes = await fetchSri(actionUrl, {
    method: 'POST',
    timeoutMs: remainingTimeout(deadline, LOGIN_POST_TIMEOUT_MS),
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: htmlAccept,
      Origin: PORTAL_BASE,
      Referer: currentUrl,
      ...(cookieForLogin ? { Cookie: cookieForLogin } : {}),
    },
    body: body.toString(),
  });
  jar.store(loginRes);

  let code = null;
  let nextLocation = loginRes.headers?.get?.('location') || '';

  for (let hop = 0; hop < 3 && nextLocation && loginRes.status >= 300 && loginRes.status < 400; hop++) {
    const nextUrl = assertAllowedSriUrl(new URL(nextLocation, actionUrl).toString());
    const params = parseRedirectParams(nextUrl);
    const oauthError = params.get('error');
    if (oauthError) {
      const desc = stripControlChars(params.get('error_description') || '');
      throw new SriPortalError(
        `El SRI rechazó el inicio de sesión${desc ? `: ${desc.slice(0, 200)}` : '.'}`,
        { status: 422, code: 'SRI_LOGIN_REJECTED' }
      );
    }
    code = params.get('code');
    if (code) {
      const returnedState = params.get('state');
      if (returnedState && returnedState !== state) {
        throw new SriPortalError(
          'La respuesta de autenticación del SRI no es válida (estado distinto). Intenta nuevamente.',
          { status: 502, code: 'SRI_STATE_MISMATCH' }
        );
      }
      break;
    }

    if (/login-actions\/required-action/i.test(nextUrl)) {
      // La cuenta requiere un paso adicional (términos, cambio de clave, etc.).
      throw new SriPortalError(
        'La cuenta del SRI requiere completar pasos adicionales en el portal (por ejemplo, aceptar términos o cambiar la clave) antes de poder verificarse desde la aplicación.',
        { status: 422, code: 'SRI_ADDITIONAL_ACTION_REQUIRED' }
      );
    }
    if (/login-actions\/authenticate/i.test(nextUrl)) {
      // Redirección intermedia del propio formulario Keycloak.
      const followRes = await fetchSri(nextUrl, {
        timeoutMs: remainingTimeout(deadline, LOGIN_POST_TIMEOUT_MS),
        headers: {
          Accept: htmlAccept,
          ...(jar.header() ? { Cookie: jar.header() } : {}),
        },
      });
      jar.store(followRes);
      loginRes = followRes;
      nextLocation = followRes.headers?.get?.('location') || '';
      continue;
    }
    break;
  }

  if (!code) {
    if (loginRes.status >= 200 && loginRes.status < 300) {
      const html = await loginRes.text().catch(() => '');
      const feedback = extractLoginFeedback(html);
      if (feedback) throw loginRejectedError(feedback);
      if (extractLoginFormAction(html)) throw loginRejectedError('Clave inválida');
      throw new SriPortalError(
        'La cuenta del SRI requiere completar pasos adicionales en el portal (por ejemplo, aceptar términos o cambiar la clave) antes de poder verificarse desde la aplicación.',
        { status: 422, code: 'SRI_ADDITIONAL_ACTION_REQUIRED' }
      );
    }
    throw new SriPortalError(
      `El portal del SRI respondió con error (HTTP ${loginRes.status}) al iniciar sesión.`,
      { status: 502, code: 'SRI_LOGIN_FAILED' }
    );
  }

  return { code, jar };
}

// ─── Paso 3: código → token de acceso ────────────────
async function exchangeCodeForToken(code, jar, deadline) {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT_URI,
    code: String(code),
  });
  const cookie = jar?.header();
  const res = await fetchSri(TOKEN_URL, {
    method: 'POST',
    timeoutMs: remainingTimeout(deadline, TOKEN_TIMEOUT_MS),
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
      Origin: PORTAL_BASE,
      Referer: REDIRECT_URI,
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body.toString(),
  });

  if (!res.ok) {
    let detail = '';
    try {
      const payload = await res.json();
      detail = stripControlChars(payload?.error_description || payload?.error || '');
    } catch {
      /* respuesta no JSON */
    }
    throw new SriPortalError(
      `No se pudo obtener el token de acceso del SRI${detail ? `: ${detail.slice(0, 160)}` : '.'}`,
      { status: 502, code: 'SRI_TOKEN_ERROR' }
    );
  }

  let payload = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }
  const accessToken = payload?.access_token;
  if (!accessToken || typeof accessToken !== 'string') {
    throw new SriPortalError(
      'El SRI devolvió una respuesta inesperada al iniciar sesión.',
      { status: 502, code: 'SRI_TOKEN_INVALID' }
    );
  }
  return accessToken;
}

// ─── Paso 4: APIs privadas del SRI ───────────────────
async function fetchPrivate(url, { token, jar, deadline, timeoutMs = PROFILE_TIMEOUT_MS }) {
  const cookie = jar?.header();
  return fetchSri(url, {
    timeoutMs: remainingTimeout(deadline, timeoutMs),
    headers: {
      // El portal usa el esquema "bearer" en minúsculas.
      Authorization: `bearer ${token}`,
      Accept: 'application/json',
      'Content-Type': 'application/json; charset=utf-8',
      Origin: PORTAL_BASE,
      Referer: REDIRECT_URI,
      ...(cookie ? { Cookie: cookie } : {}),
    },
  });
}

function normalizePerfil(raw) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const tipo = stripControlChars(data.tipoContribuyente);
  const clase = stripControlChars(data.claseContribuyente);
  const rep =
    data.representanteLegal && typeof data.representanteLegal === 'object'
      ? data.representanteLegal
      : null;
  const repNombre = stripControlChars(rep?.nombre);
  const repId = stripControlChars(rep?.identificacion);
  const adicional =
    data.usuarioAdicional && typeof data.usuarioAdicional === 'object'
      ? data.usuarioAdicional
      : null;
  const adicionalNombre = stripControlChars(adicional?.nombre);
  const identificacion =
    onlyDigits(data.identificacion) || stripControlChars(data.identificacion) || null;

  return {
    identificacion,
    nombre: stripControlChars(data.nombreCompleto) || null,
    tipoContribuyente: tipo || null,
    tipoContribuyenteLabel: tipo ? (tipo === 'SCD' ? 'Sociedad' : 'Persona natural') : null,
    claseContribuyente: clase || null,
    contribuyenteEspecial: clase === 'ESP',
    genero: data.genero ? stripControlChars(data.genero) : null,
    representanteLegal:
      repNombre || repId
        ? { identificacion: repId || null, nombre: repNombre || null }
        : null,
    usuarioAdicional: adicionalNombre ? { nombre: adicionalNombre } : null,
  };
}

async function fetchPerfil({ token, jar, deadline }) {
  const res = await fetchPrivate(PERFIL_URL, {
    token,
    jar,
    deadline,
    timeoutMs: PROFILE_TIMEOUT_MS,
  });
  if (res.status === 401 || res.status === 403) {
    throw new SriPortalError(
      'El SRI rechazó la sesión iniciada. Intenta nuevamente.',
      { status: 502, code: 'SRI_SESSION_REJECTED' }
    );
  }
  if (!res.ok) {
    throw new SriPortalError(
      `El SRI respondió con error (HTTP ${res.status}) al consultar el perfil del contribuyente.`,
      { status: 502, code: 'SRI_PROFILE_ERROR' }
    );
  }
  let raw;
  try {
    raw = await res.json();
  } catch {
    throw new SriPortalError(
      'El SRI devolvió una respuesta inesperada al consultar el perfil del contribuyente.',
      { status: 502, code: 'SRI_PROFILE_INVALID' }
    );
  }
  const perfil = normalizePerfil(raw);
  if (!perfil.identificacion && !perfil.nombre) {
    throw new SriPortalError(
      'El SRI no devolvió datos del contribuyente para esta cuenta.',
      { status: 502, code: 'SRI_PROFILE_EMPTY' }
    );
  }
  return perfil;
}

function normalizeObligaciones(raw) {
  let list = [];
  if (Array.isArray(raw)) list = raw;
  else if (raw && Array.isArray(raw.obligaciones)) list = raw.obligaciones;
  else if (raw && Array.isArray(raw.obligacionesTributarias)) list = raw.obligacionesTributarias;
  return list
    .map((item) => ({
      descripcion: stripControlChars(
        item?.descripcionObligacion || item?.descripcion || item?.nombre
      ),
      periodicidad:
        stripControlChars(item?.descripcionPeriodicidad || item?.periodicidad) || null,
      fechaInicio: normalizeDateLoose(item?.fechaInicio || item?.fechaDesde),
      identificadorAdicional:
        item?.identificadorAdicional !== undefined &&
        item?.identificadorAdicional !== null &&
        String(item.identificadorAdicional).trim() !== ''
          ? stripControlChars(item.identificadorAdicional)
          : null,
    }))
    .filter((item) => item.descripcion);
}

async function fetchObligaciones({ token, jar, deadline }) {
  const res = await fetchPrivate(OBLIGACIONES_URL, {
    token,
    jar,
    deadline,
    timeoutMs: OPTIONAL_TIMEOUT_MS,
  });
  if (!res.ok) return null;
  let raw;
  try {
    raw = await res.json();
  } catch {
    return null;
  }
  if (raw === null || raw === undefined) return null;
  const items = normalizeObligaciones(raw);
  return { total: items.length, items: items.slice(0, 30) };
}

function normalizeAlertas(raw) {
  const mapItem = (item) => ({
    descripcion: stripControlChars(
      item?.descripcionObligacionTributaria || item?.descripcionObligacion || item?.descripcion
    ),
    periodo: stripControlChars(item?.descripcionPeriodo || item?.periodo) || null,
    fechaVencimiento: normalizeDateLoose(item?.fechaVencimiento),
  });
  const mapList = (list) => toArray(list).map(mapItem).filter((item) => item.descripcion);
  const byDate = (a, b) =>
    String(a.fechaVencimiento || '').localeCompare(String(b.fechaVencimiento || ''));

  const vencidas = mapList(raw?.obligacionesVencidas).sort(byDate);
  const porVencer = [
    ...mapList(raw?.obligacionesPorVencerDia),
    ...mapList(raw?.obligacionesPorVencerQuincena),
    ...mapList(raw?.obligacionesPorVencerMes),
    ...mapList(raw?.obligacionesPorVencer),
  ].sort(byDate);

  // Quitar duplicados (misma obligación + período + fecha)
  const dedupe = (list) => {
    const seen = new Set();
    return list.filter((item) => {
      const key = `${item.descripcion}|${item.periodo || ''}|${item.fechaVencimiento || ''}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  };

  const vencidasUnicas = dedupe(vencidas);
  const porVencerUnicas = dedupe(porVencer);
  return {
    totalVencidas: vencidasUnicas.length,
    totalPorVencer: porVencerUnicas.length,
    vencidas: vencidasUnicas.slice(0, 20),
    porVencer: porVencerUnicas.slice(0, 20),
  };
}

async function fetchAlertas({ token, jar, deadline }) {
  const res = await fetchPrivate(ALERTAS_URL, {
    token,
    jar,
    deadline,
    timeoutMs: OPTIONAL_TIMEOUT_MS,
  });
  if (!res.ok) return null;
  let raw;
  try {
    raw = await res.json();
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object') return null;
  if (raw.error === true) return null;
  return normalizeAlertas(raw);
}

async function fetchDeudaFirme(identificacion, { token, jar, deadline }) {
  if (!identificacion) return null;
  const url = `${DEUDA_URL}?identificacion=${encodeURIComponent(identificacion)}`;
  const res = await fetchPrivate(url, {
    token,
    jar,
    deadline,
    timeoutMs: OPTIONAL_TIMEOUT_MS,
  });
  if (!res.ok) return null;
  const text = await res.text().catch(() => '');
  if (!text) return null;
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    raw = text.trim();
  }
  return normalizeLooseBoolean(raw);
}

// ─── Comparación con los datos guardados ─────────────
function tokenSetSimilarity(a, b) {
  const setA = new Set(normalizeComparable(a).split(' ').filter(Boolean));
  const setB = new Set(normalizeComparable(b).split(' ').filter(Boolean));
  if (!setA.size || !setB.size) return 0;
  let intersection = 0;
  for (const token of setA) if (setB.has(token)) intersection += 1;
  const union = setA.size + setB.size - intersection;
  return union > 0 ? intersection / union : 0;
}

function namesEquivalent(a, b) {
  const ca = normalizeComparable(a);
  const cb = normalizeComparable(b);
  if (!ca || !cb) return false;
  if (ca === cb) return true;
  const sortedA = ca.split(' ').sort().join(' ');
  const sortedB = cb.split(' ').sort().join(' ');
  return sortedA === sortedB;
}

function compareTextField(savedValue, sriValue, { similarThreshold = 0, orderInsensitive = false } = {}) {
  const saved = String(savedValue || '').trim();
  const sri = String(sriValue || '').trim();
  if (!sri) {
    return {
      status: 'unavailable',
      saved: saved || null,
      sri: null,
      note: 'El SRI no devolvió este dato.',
    };
  }
  if (!saved) {
    return {
      status: 'missing',
      saved: null,
      sri,
      note: 'Sin dato guardado en la aplicación.',
    };
  }
  const equal = orderInsensitive
    ? namesEquivalent(saved, sri)
    : normalizeComparable(saved) === normalizeComparable(sri);
  if (equal) return { status: 'match', saved, sri, note: '' };
  if (similarThreshold > 0 && tokenSetSimilarity(saved, sri) >= similarThreshold) {
    return {
      status: 'similar',
      saved,
      sri,
      note: 'Coincidencia parcial: revisa el formato antes de reemplazarlo.',
    };
  }
  return { status: 'mismatch', saved, sri, note: '' };
}

function deriveRegimen(catastro) {
  if (!catastro) return null;
  const raw = normalizeText(catastro.regimen || '');
  if (/RISE/.test(raw)) return 'rise';
  if (catastro.isRimpe) {
    return catastro.rimpeType === 'negocio_popular'
      ? 'rimpe_negocio_popular'
      : 'rimpe_emprendedor';
  }
  if (/RIMPE|EMPRENDEDOR|POPULAR/.test(raw)) {
    return /POPULAR/.test(raw) ? 'rimpe_negocio_popular' : 'rimpe_emprendedor';
  }
  return 'general';
}

function buildBooleanField({
  key,
  label,
  saved,
  sri,
  editable = false,
  mismatchNote = '',
}) {
  const savedBool = Boolean(saved);
  if (sri === null || sri === undefined) {
    return {
      key,
      label,
      saved: savedBool ? 'Sí' : 'No',
      sri: null,
      status: 'unavailable',
      note: 'El SRI no devolvió este dato.',
      editable: false,
      source: 'catastro',
    };
  }
  const sriBool = Boolean(sri);
  const status = savedBool === sriBool ? 'match' : 'mismatch';
  return {
    key,
    label,
    saved: savedBool ? 'Sí' : 'No',
    sri: sriBool ? 'Sí' : 'No',
    status,
    note: status === 'mismatch' ? mismatchNote : '',
    editable: Boolean(editable),
    ...(editable ? { updateValue: sriBool } : {}),
    source: 'catastro',
  };
}

function compararDatosSRI(company, { perfil, catastro } = {}) {
  const saved = company || {};
  const fields = [];

  // ── RUC ──
  const savedRuc = onlyDigits(saved.ruc);
  const perfilId = onlyDigits(perfil?.identificacion);
  const sriRuc = catastro?.ruc ? onlyDigits(catastro.ruc) : perfilId;
  {
    let status = 'unavailable';
    let note = '';
    if (sriRuc) {
      if (!savedRuc) {
        status = 'missing';
        note = 'Sin RUC guardado en la aplicación.';
      } else if (
        savedRuc === sriRuc ||
        (sriRuc.length === 10 && savedRuc.length === 13 && savedRuc.slice(0, 10) === sriRuc)
      ) {
        status = 'match';
        if (sriRuc.length === 10 && savedRuc.length === 13) {
          note = 'La cuenta corresponde a la cédula del titular; el RUC guardado es la cédula + establecimiento 001.';
        }
      } else {
        status = 'mismatch';
        note = 'La cuenta del SRI no coincide con el RUC de la empresa activa.';
      }
    }
    fields.push({
      key: 'ruc',
      label: 'RUC',
      saved: saved.ruc || null,
      sri: sriRuc || null,
      status,
      note,
      editable: false,
      source: catastro?.ruc ? 'catastro' : 'perfil',
    });
  }

  // ── Razón social ──
  {
    const sriRazon = catastro?.razonSocial || perfil?.nombre || '';
    const cmp = compareTextField(saved.razonSocial, sriRazon, {
      orderInsensitive: true,
      similarThreshold: 0.6,
    });
    fields.push({
      key: 'razonSocial',
      label: 'Razón social',
      ...cmp,
      editable: Boolean(catastro?.razonSocial),
      ...(catastro?.razonSocial ? { updateValue: sriRazon } : {}),
      source: catastro?.razonSocial ? 'catastro' : 'perfil',
      ...(catastro?.razonSocial
        ? {}
        : { note: 'Dato tomado del perfil del SRI; no se sugiere reemplazo automático sin el catastro.' }),
    });
  }

  // ── Nombre comercial ──
  {
    const sriValue = catastro?.nombreComercial || '';
    const cmp = compareTextField(saved.nombreComercial, sriValue);
    fields.push({
      key: 'nombreComercial',
      label: 'Nombre comercial',
      ...cmp,
      ...(sriValue ? {} : { note: 'El SRI no registra nombre comercial para este RUC.' }),
      editable: Boolean(sriValue),
      ...(sriValue ? { updateValue: sriValue } : {}),
      source: 'catastro',
    });
  }

  // ── Dirección de la matriz ──
  {
    const sriValue = catastro?.direccion || '';
    const cmp = compareTextField(saved.dirMatriz, sriValue, { similarThreshold: 0.6 });
    fields.push({
      key: 'dirMatriz',
      label: 'Dirección de la matriz',
      ...cmp,
      editable: Boolean(sriValue),
      ...(sriValue ? { updateValue: sriValue } : {}),
      source: 'catastro',
    });
  }

  // ── Actividad económica (descripción) ──
  {
    const sriValue = catastro?.actividadEconomica || '';
    const cmp = compareTextField(saved.activityDescription, sriValue, {
      similarThreshold: 0.7,
    });
    fields.push({
      key: 'activityDescription',
      label: 'Actividad económica',
      ...cmp,
      editable: Boolean(sriValue),
      ...(sriValue ? { updateValue: sriValue } : {}),
      source: 'catastro',
    });
  }

  // ── Régimen tributario ──
  {
    const derived = deriveRegimen(catastro);
    const savedRegimen = saved.regimen || 'general';
    if (!derived) {
      fields.push({
        key: 'regimen',
        label: 'Régimen tributario',
        saved: REGIMEN_LABELS[savedRegimen] || savedRegimen,
        sri: null,
        status: 'unavailable',
        note: 'El SRI no devolvió este dato.',
        editable: false,
        source: 'catastro',
      });
    } else {
      const status = savedRegimen === derived ? 'match' : 'mismatch';
      fields.push({
        key: 'regimen',
        label: 'Régimen tributario',
        saved: REGIMEN_LABELS[savedRegimen] || savedRegimen,
        sri: REGIMEN_LABELS[derived] || derived,
        status,
        note: status === 'mismatch' ? 'El régimen guardado no coincide con el que registra el SRI.' : '',
        editable: true,
        updateValue: derived,
        source: 'catastro',
      });
    }
  }

  // ── Obligado a llevar contabilidad ──
  fields.push(
    buildBooleanField({
      key: 'obligadoContabilidad',
      label: 'Obligado a llevar contabilidad',
      saved: saved.obligadoContabilidad !== false,
      sri: catastro ? Boolean(catastro.obligadoContabilidad) : null,
      editable: true,
      mismatchNote: 'La obligación de llevar contabilidad guardada no coincide con el SRI.',
    })
  );

  // ── Contribuyente especial (resolución vs indicador SRI) ──
  {
    const savedText = String(saved.contribuyenteEspecial || '').trim();
    const sriFlag = Boolean(catastro?.contribuyenteEspecial || perfil?.contribuyenteEspecial);
    const savedFlag = savedText.length > 0;
    const status = savedFlag === sriFlag ? 'match' : 'mismatch';
    let note = '';
    if (sriFlag && !savedFlag) {
      note = 'El SRI lo registra como contribuyente especial, pero no has guardado el número de resolución.';
    } else if (!sriFlag && savedFlag) {
      note = 'Guardas una resolución de contribuyente especial, pero el SRI no lo registra.';
    }
    fields.push({
      key: 'contribuyenteEspecial',
      label: 'Contribuyente especial',
      saved: savedText || 'No',
      sri: sriFlag ? 'Sí (según SRI)' : 'No',
      status,
      note,
      editable: false,
      source: catastro ? 'catastro' : 'perfil',
    });
  }

  // ── Agente de retención (resolución vs indicador SRI) ──
  {
    const savedText = String(saved.agenteRetencion || '').trim();
    if (!catastro) {
      fields.push({
        key: 'agenteRetencion',
        label: 'Agente de retención',
        saved: savedText || 'No',
        sri: null,
        status: 'unavailable',
        note: 'El SRI no devolvió este dato.',
        editable: false,
        source: 'catastro',
      });
    } else {
      const sriFlag = Boolean(catastro.agenteRetencion);
      const savedFlag = savedText.length > 0;
      const status = savedFlag === sriFlag ? 'match' : 'mismatch';
      let note = '';
      if (sriFlag && !savedFlag) {
        note = 'El SRI lo registra como agente de retención, pero no has guardado el número de resolución.';
      } else if (!sriFlag && savedFlag) {
        note = 'Guardas una resolución de agente de retención, pero el SRI no lo registra.';
      }
      fields.push({
        key: 'agenteRetencion',
        label: 'Agente de retención',
        saved: savedText || 'No',
        sri: sriFlag ? 'Sí (según SRI)' : 'No',
        status,
        note,
        editable: false,
        source: 'catastro',
      });
    }
  }

  const counts = { match: 0, mismatch: 0, similar: 0, missing: 0, unavailable: 0 };
  for (const field of fields) counts[field.status] = (counts[field.status] || 0) + 1;

  const identidadCoincide = fields[0]?.status !== 'mismatch';
  const actualizacionesSugeridas = {};
  if (identidadCoincide) {
    for (const field of fields) {
      if (
        field.editable &&
        (field.status === 'mismatch' || field.status === 'missing') &&
        field.updateValue !== undefined
      ) {
        actualizacionesSugeridas[field.key] = field.updateValue;
      }
    }
  }

  return {
    identidadCoincide,
    totalCampos: fields.length,
    coincidencias: counts.match,
    diferencias: counts.mismatch + counts.missing,
    coincidenciasParciales: counts.similar,
    sinDatoSri: counts.unavailable,
    campos: fields,
    actualizacionesSugeridas,
    hayActualizaciones: Object.keys(actualizacionesSugeridas).length > 0,
  };
}

// ─── Servicio principal ──────────────────────────────
async function verificarCuentaSriPortal({ identificacion, password, company } = {}) {
  const id = onlyDigits(identificacion);
  if (!/^\d{10}$/.test(id) && !/^\d{13}$/.test(id)) {
    throw new SriPortalError('Ingresa un RUC de 13 dígitos o una cédula de 10 dígitos.', {
      status: 400,
      code: 'INVALID_IDENTIFICACION',
    });
  }
  if (typeof password !== 'string' || password.length === 0) {
    throw new SriPortalError('Ingresa la clave de tu cuenta del SRI.', {
      status: 400,
      code: 'INVALID_PASSWORD',
    });
  }
  if (password.length > 64) {
    throw new SriPortalError('La clave del SRI no puede superar los 64 caracteres.', {
      status: 400,
      code: 'INVALID_PASSWORD',
    });
  }

  const deadline = Date.now() + OVERALL_TIMEOUT_MS;
  const { code, jar } = await loginKeycloak({ identificacion: id, password }, deadline);
  const token = await exchangeCodeForToken(code, jar, deadline);
  // El token solo se usa en cabeceras en memoria a partir de aquí.
  const perfil = await fetchPerfil({ token, jar, deadline });

  const perfilId = onlyDigits(perfil.identificacion);
  let rucCatastro = null;
  if (/^\d{13}$/.test(perfilId)) rucCatastro = perfilId;
  else if (/^\d{10}$/.test(perfilId) && isValidCedulaEC(perfilId)) rucCatastro = `${perfilId}001`;

  const privateOpts = { token, jar, deadline };
  const [obligacionesRes, alertasRes, deudaRes, catastroRes] = await Promise.allSettled([
    fetchObligaciones(privateOpts),
    fetchAlertas(privateOpts),
    fetchDeudaFirme(perfilId || perfil.identificacion, privateOpts),
    rucCatastro
      ? (async () => {
          const ms = remainingTimeout(deadline, CATASTRO_TIMEOUT_MS);
          return withTimeout(consultarRucSRI(rucCatastro), ms);
        })()
      : Promise.resolve(null),
  ]);

  const pick = (result, name) => {
    if (result.status === 'fulfilled') return result.value ?? null;
    const code = result.reason?.code || 'ERROR';
    log('warn', `No se pudo obtener ${name} del SRI (${code})`);
    return null;
  };

  const obligaciones = pick(obligacionesRes, 'obligaciones tributarias');
  const alertas = pick(alertasRes, 'alertas de vencimiento');
  const deudaFirme = pick(deudaRes, 'deuda firme');
  const catastroRaw = pick(catastroRes, 'catastro público');

  const advertencias = [];
  if (!catastroRaw && rucCatastro) {
    advertencias.push(
      'No se pudo consultar el catastro público del RUC; la comparación se limita al perfil del SRI.'
    );
  }
  if (!obligaciones) advertencias.push('No se pudieron consultar las obligaciones tributarias vigentes.');
  if (!alertas) advertencias.push('No se pudieron consultar las alertas de vencimiento.');
  if (deudaFirme === null) advertencias.push('No se pudo consultar si existe deuda firme pendiente.');

  const catastro = catastroRaw
    ? {
        ruc: catastroRaw.ruc || null,
        razonSocial: catastroRaw.razonSocial || null,
        nombreComercial: catastroRaw.nombreComercial || null,
        direccion: catastroRaw.direccion || null,
        estado: catastroRaw.estado || null,
        actividadEconomica: catastroRaw.actividadEconomica || null,
        tipoContribuyente: catastroRaw.tipoContribuyente || null,
        regimen: catastroRaw.regimen || null,
        isRimpe: Boolean(catastroRaw.isRimpe),
        rimpeType: catastroRaw.rimpeType || 'ninguno',
        obligadoContabilidad: Boolean(catastroRaw.obligadoContabilidad),
        agenteRetencion: Boolean(catastroRaw.agenteRetencion),
        contribuyenteEspecial: Boolean(catastroRaw.contribuyenteEspecial),
        representanteLegal: catastroRaw.representanteLegal || null,
        fechaInicioActividades: catastroRaw.fechaInicioActividades || null,
        provincia: catastroRaw.provincia || null,
        canton: catastroRaw.canton || null,
        parroquia: catastroRaw.parroquia || null,
        calle: catastroRaw.calle || null,
      }
    : null;

  const comparacion = compararDatosSRI(company, { perfil, catastro });

  return {
    verificadoEn: new Date().toISOString(),
    perfil,
    catastro,
    obligaciones,
    alertas,
    deudaFirme,
    comparacion,
    advertencias,
  };
}

module.exports = {
  SriPortalError,
  hashSriPassword,
  assertAllowedSriUrl,
  extractLoginFormAction,
  extractLoginFeedback,
  parseRedirectParams,
  normalizePerfil,
  normalizeObligaciones,
  normalizeAlertas,
  normalizeLooseBoolean,
  deriveRegimen,
  compararDatosSRI,
  verificarCuentaSriPortal,
  REGIMEN_LABELS,
};
