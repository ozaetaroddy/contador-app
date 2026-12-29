const { test, describe, beforeEach, afterEach, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const portal = require('../services/sri-portal.service');
const { clearCache } = require('../services/sri-consulta.service');

const originalFetch = global.fetch;

// ─── Utilidades de simulación de respuestas HTTP ────────
function makeHeaders(obj = {}) {
  const map = {};
  const cookies = [];
  for (const [key, value] of Object.entries(obj)) {
    const k = key.toLowerCase();
    if (k === 'set-cookie') {
      cookies.push(...(Array.isArray(value) ? value : [value]));
    } else {
      map[k] = value;
    }
  }
  return {
    get: (name) => map[String(name).toLowerCase()] ?? null,
    getSetCookie: () => cookies,
    has: (name) => Object.prototype.hasOwnProperty.call(map, String(name).toLowerCase()),
  };
}

function makeRes(body, { status = 200, headers = {} } = {}) {
  const asText =
    typeof body === 'string' ? body : body === undefined || body === null ? '' : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: makeHeaders(headers),
    text: async () => asText,
    json: async () => {
      if (typeof body === 'string') return JSON.parse(body);
      return body;
    },
  };
}

const AUTH_FORM_HTML = (action) => `<html><body>
  <form id="kc-form-login" action="${String(action).replace(/&/g, '&amp;')}" method="post">
    <input id="username" name="username" type="hidden" value=""/>
    <input id="password" name="password" type="password"/>
  </form>
</body></html>`;

const LOGIN_ERROR_HTML = `<html><body>
  <form id="kc-form-login" action="https://srienlinea.sri.gob.ec/auth/realms/Internet/login-actions/authenticate?session_code=x" method="post">
    <span id="input-error" class="kc-feedback-text">Clave inválida / inactiva.</span>
  </form>
</body></html>`;

const DEFAULT_PERFIL = {
  codigo: 'OK',
  mensaje: null,
  tipoContribuyente: 'SCD',
  claseContribuyente: 'OTR',
  identificacion: '1710034065001',
  nombreCompleto: 'OZAETA TECH STORE',
  genero: null,
  representanteLegal: { identificacion: '1710034065', nombre: 'RODDY OZAETA' },
  usuarioAdicional: null,
};

const DEFAULT_OBLIGACIONES = [
  {
    descripcionObligacion: 'IVA mensual',
    descripcionPeriodicidad: 'Mensual',
    fechaInicio: '01/01/2020',
    identificadorAdicional: '123',
  },
  {
    descripcionObligacion: 'Anexo transaccional',
    descripcionPeriodicidad: 'Mensual',
    fechaInicio: '',
    identificadorAdicional: null,
  },
];

const DEFAULT_ALERTAS = {
  error: false,
  obligacionesVencidas: [
    {
      descripcionObligacionTributaria: 'IVA mensual',
      descripcionPeriodo: '11/2026',
      fechaVencimiento: '14/12/2026',
    },
  ],
  obligacionesPorVencerDia: [],
  obligacionesPorVencerQuincena: [
    {
      descripcionObligacionTributaria: 'ATS',
      descripcionPeriodo: '12/2026',
      fechaVencimiento: '19/01/2027',
    },
  ],
  obligacionesPorVencerMes: [],
};

const DEFAULT_CATASTRO = {
  numeroRuc: '1710034065001',
  razonSocial: 'OZAETA TECH STORE S.A.',
  actividadEconomicaPrincipal: 'VENTA AL POR MENOR DE EQUIPOS DE TELECOMUNICACIONES',
  tipoContribuyente: 'SOCIEDAD',
  regimen: 'GENERAL',
  obligadoLlevarContabilidad: 'SI',
  agenteRetencion: 'NO',
  contribuyenteEspecial: 'NO',
  estadoContribuyenteRuc: 'ACTIVO',
  representantesLegales: [{ nombre: 'RODDY OZAETA' }],
  informacionFechasContribuyente: { fechaInicioActividades: '2019-05-01' },
};

const DEFAULT_ESTABLECIMIENTOS = [
  {
    matriz: 'SI',
    direccionCompleta: 'PICHINCHA / QUITO / IÑAQUITO / AV. PRINCIPAL 123',
    nombreFantasiaComercial: 'OZAETA TECH',
  },
];

/**
 * Instala un fetch simulado que reproduce el flujo Keycloak + APIs privadas
 * + catastro público del SRI. Las llamadas a 127.0.0.1 se dejan pasar.
 */
function installMockFetch(options = {}) {
  const {
    perfil = DEFAULT_PERFIL,
    perfilStatus = 200,
    obligaciones = DEFAULT_OBLIGACIONES,
    alertas = DEFAULT_ALERTAS,
    deuda = 'NO',
    catastro = DEFAULT_CATASTRO,
    establecimientos = DEFAULT_ESTABLECIMIENTOS,
    optionalFail = false,
    loginHtml = null,
    authStatus = 200,
    authThrow = null,
    returnedState = undefined,
    tokenStatus = 200,
    tokenBody = { access_token: 'TOKEN_SECRETO_SRI', token_type: 'bearer' },
    actionUrl = 'https://srienlinea.sri.gob.ec/auth/realms/Internet/login-actions/authenticate?session_code=abc&execution=def&client_id=app-sri-claves-angular&tab_id=ghi',
    redirectHost = 'https://srienlinea.sri.gob.ec',
  } = options;

  const calls = [];
  global.fetch = async (url, init = {}) => {
    const urlStr = String(url);
    const method = (init.method || 'GET').toUpperCase();
    calls.push({ url: urlStr, method, headers: init.headers || {}, body: init.body || null });

    if (urlStr.startsWith('http://127.0.0.1')) return originalFetch(url, init);

    if (urlStr.startsWith('https://srienlinea.sri.gob.ec/auth/realms/Internet/protocol/openid-connect/auth')) {
      if (authThrow === 'network') throw new Error('fetch failed');
      if (authThrow === 'timeout') {
        const err = new Error('This operation was aborted');
        err.name = 'AbortError';
        throw err;
      }
      if (authStatus !== 200) {
        return makeRes('error', { status: authStatus, headers: { 'content-type': 'text/html' } });
      }
      return makeRes(AUTH_FORM_HTML(actionUrl), {
        status: 200,
        headers: {
          'content-type': 'text/html',
          'set-cookie': [
            'AUTH_SESSION_ID=sesion-abc; Path=/auth/realms/Internet; HttpOnly',
            'KC_RESTART=xyz; Path=/auth/realms/Internet',
          ],
        },
      });
    }

    if (urlStr.includes('/login-actions/authenticate')) {
      if (loginHtml !== null) {
        return makeRes(loginHtml, {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      }
      const authCall = calls.find((c) => c.url.includes('/protocol/openid-connect/auth'));
      const state = authCall ? new URL(authCall.url).searchParams.get('state') : '';
      const finalState = returnedState !== undefined ? returnedState : state;
      return makeRes('', {
        status: 302,
        headers: {
          location: `${redirectHost}/sri-en-linea/#code=CODE_123&state=${finalState}`,
          'set-cookie': ['AUTH_SESSION_ID=; Path=/auth/realms/Internet; Max-Age=0'],
        },
      });
    }

    if (urlStr.includes('/protocol/openid-connect/token')) {
      if (tokenStatus !== 200) {
        return makeRes({ error: 'invalid_grant', error_description: 'Code not valid' }, { status: tokenStatus });
      }
      return makeRes(tokenBody, { status: 200 });
    }

    if (urlStr.includes('/rest/privado/contribuyente/perfil')) {
      if (perfilStatus !== 200) return makeRes({ message: 'error' }, { status: perfilStatus });
      return makeRes(perfil, { status: 200 });
    }

    if (urlStr.includes('/rest/privado/obligaciones/tributarias/vigentes')) {
      if (optionalFail) return makeRes('error', { status: 500 });
      return makeRes(obligaciones, { status: 200 });
    }

    if (urlStr.includes('/rest/privado/alertas/vencimiento')) {
      if (optionalFail) return makeRes('error', { status: 500 });
      return makeRes(alertas, { status: 200 });
    }

    if (urlStr.includes('/rest/privado/consultaDeuda/existeDeudaFirme')) {
      if (optionalFail) return makeRes('error', { status: 500 });
      return makeRes(deuda, { status: 200 });
    }

    if (urlStr.includes('/ConsultaRuc/obtenerPorNumerosRuc')) {
      if (optionalFail) return makeRes({ error: true }, { status: 500 });
      return makeRes({ contribuyentes: [catastro] }, { status: 200 });
    }

    if (urlStr.includes('/Establecimiento/consultarPorNumeroRuc')) {
      if (optionalFail) return makeRes([], { status: 500 });
      return makeRes(establecimientos, { status: 200 });
    }

    throw new Error(`URL no simulada en la prueba: ${urlStr}`);
  };

  return calls;
}

const COMPANY_BASE = {
  ruc: '1710034065001',
  razonSocial: 'OZAETA TECH STORE S.A.',
  nombreComercial: 'OZAETA TECH',
  dirMatriz: 'PICHINCHA / QUITO / IÑAQUITO / AV. PRINCIPAL 123',
  regimen: 'general',
  obligadoContabilidad: true,
  activityDescription: 'VENTA AL POR MENOR DE EQUIPOS DE TELECOMUNICACIONES',
  contribuyenteEspecial: '',
  agenteRetencion: '',
};

beforeEach(() => {
  clearCache();
});

afterEach(() => {
  global.fetch = originalFetch;
});

// ════════════════════════════════════════════════════════
describe('Verificación SRI en Línea — utilidades', () => {
  test('hashSriPassword replica md5(clave) + sha512(clave) del portal', () => {
    const clave = 'ClaveSRI2026*';
    const md5 = crypto.createHash('md5').update(clave, 'utf8').digest('hex');
    const sha512 = crypto.createHash('sha512').update(clave, 'utf8').digest('hex');
    assert.strictEqual(portal.hashSriPassword(clave), md5 + sha512);
    assert.strictEqual(portal.hashSriPassword(clave).length, 32 + 128);
  });

  test('extractLoginFormAction decodifica entidades y devuelve null si no existe', () => {
    const html = AUTH_FORM_HTML(
      'https://srienlinea.sri.gob.ec/auth/realms/Internet/login-actions/authenticate?session_code=abc&execution=def'
    );
    const action = portal.extractLoginFormAction(html);
    assert.strictEqual(
      action,
      'https://srienlinea.sri.gob.ec/auth/realms/Internet/login-actions/authenticate?session_code=abc&execution=def'
    );
    assert.strictEqual(portal.extractLoginFormAction('<html>sin formulario</html>'), null);
    assert.strictEqual(portal.extractLoginFormAction(''), null);
  });

  test('extractLoginFeedback lee el texto de error de Keycloak', () => {
    assert.strictEqual(portal.extractLoginFeedback(LOGIN_ERROR_HTML), 'Clave inválida / inactiva.');
    assert.strictEqual(portal.extractLoginFeedback('<html></html>'), '');
  });

  test('normalizePerfil identifica sociedad, contribuyente especial y representante', () => {
    const perfil = portal.normalizePerfil({
      tipoContribuyente: 'SCD',
      claseContribuyente: 'ESP',
      identificacion: '1710034065001',
      nombreCompleto: 'OZAETA TECH STORE',
      genero: 'M',
      representanteLegal: { identificacion: '1710034065', nombre: 'RODDY OZAETA' },
      usuarioAdicional: { nombre: 'CONTADOR' },
    });
    assert.strictEqual(perfil.identificacion, '1710034065001');
    assert.strictEqual(perfil.nombre, 'OZAETA TECH STORE');
    assert.strictEqual(perfil.tipoContribuyenteLabel, 'Sociedad');
    assert.strictEqual(perfil.contribuyenteEspecial, true);
    assert.strictEqual(perfil.representanteLegal.nombre, 'RODDY OZAETA');
    assert.strictEqual(perfil.usuarioAdicional.nombre, 'CONTADOR');

    const persona = portal.normalizePerfil({
      tipoContribuyente: 'NAT',
      claseContribuyente: 'OTR',
      identificacion: '1710034065',
      nombreCompleto: 'PERSONA PRUEBA',
    });
    assert.strictEqual(persona.tipoContribuyenteLabel, 'Persona natural');
    assert.strictEqual(persona.contribuyenteEspecial, false);
    assert.strictEqual(persona.representanteLegal, null);
  });

  test('normalizeObligaciones y normalizeAlertas normalizan listas y fechas', () => {
    const obls = portal.normalizeObligaciones(DEFAULT_OBLIGACIONES);
    assert.strictEqual(obls.length, 2);
    assert.strictEqual(obls[0].descripcion, 'IVA mensual');
    assert.strictEqual(obls[0].fechaInicio, '2020-01-01');
    assert.strictEqual(obls[0].identificadorAdicional, '123');
    assert.strictEqual(obls[1].fechaInicio, null);

    const alertas = portal.normalizeAlertas({
      ...DEFAULT_ALERTAS,
      obligacionesPorVencerQuincena: [
        ...DEFAULT_ALERTAS.obligacionesPorVencerQuincena,
        // duplicado exacto que debe quitarse
        ...DEFAULT_ALERTAS.obligacionesPorVencerQuincena,
      ],
    });
    assert.strictEqual(alertas.totalVencidas, 1);
    assert.strictEqual(alertas.totalPorVencer, 1);
    assert.strictEqual(alertas.vencidas[0].fechaVencimiento, '2026-12-14');
    assert.strictEqual(alertas.porVencer[0].descripcion, 'ATS');
  });

  test('normalizeLooseBoolean entiende booleanos, textos y objetos del SRI', () => {
    assert.strictEqual(portal.normalizeLooseBoolean('SI'), true);
    assert.strictEqual(portal.normalizeLooseBoolean('NO'), false);
    assert.strictEqual(portal.normalizeLooseBoolean({ existeDeudaFirme: 'SI' }), true);
    assert.strictEqual(portal.normalizeLooseBoolean({ objeto: { ver: 'NO' } }), false);
    assert.strictEqual(portal.normalizeLooseBoolean(null), null);
    assert.strictEqual(portal.normalizeLooseBoolean('texto raro'), null);
  });

  test('deriveRegimen traduce RISE, RIMPE y régimen general', () => {
    assert.strictEqual(portal.deriveRegimen({ regimen: 'GENERAL' }), 'general');
    assert.strictEqual(portal.deriveRegimen({ regimen: 'RIMPE - EMPRENDEDOR', isRimpe: true, rimpeType: 'emprendedor' }), 'rimpe_emprendedor');
    assert.strictEqual(
      portal.deriveRegimen({ regimen: 'RIMPE NEGOCIO POPULAR', isRimpe: true, rimpeType: 'negocio_popular' }),
      'rimpe_negocio_popular'
    );
    assert.strictEqual(portal.deriveRegimen({ regimen: 'RISE' }), 'rise');
    assert.strictEqual(portal.deriveRegimen(null), null);
  });
});

// ════════════════════════════════════════════════════════
describe('Comparación de datos SRI vs empresa', () => {
  test('detecta coincidencias y sugerencias de actualización', () => {
    const company = {
      ...COMPANY_BASE,
      razonSocial: 'OZAETA TECH STORE',
      nombreComercial: 'OZAETA TECH',
      regimen: 'general',
      obligadoContabilidad: true,
      activityDescription: 'VENTA AL POR MENOR DE EQUIPOS',
    };
    const perfil = portal.normalizePerfil(DEFAULT_PERFIL);
    const catastro = {
      ruc: '1710034065001',
      razonSocial: 'OZAETA TECH STORE S.A.',
      nombreComercial: 'OZAETA TECH',
      direccion: 'PICHINCHA / QUITO / IÑAQUITO / AV. PRINCIPAL 123',
      regimen: 'GENERAL',
      isRimpe: false,
      rimpeType: 'ninguno',
      obligadoContabilidad: true,
      agenteRetencion: false,
      contribuyenteEspecial: false,
      actividadEconomica: 'VENTA AL POR MENOR DE EQUIPOS DE TELECOMUNICACIONES',
    };
    const comp = portal.compararDatosSRI(company, { perfil, catastro });
    const byKey = Object.fromEntries(comp.campos.map((f) => [f.key, f]));

    assert.strictEqual(comp.identidadCoincide, true);
    assert.strictEqual(byKey.ruc.status, 'match');
    // "OZAETA TECH STORE" vs "OZAETA TECH STORE S.A." → coincidencia parcial
    assert.strictEqual(byKey.razonSocial.status, 'similar');
    assert.strictEqual(byKey.nombreComercial.status, 'match');
    assert.strictEqual(byKey.dirMatriz.status, 'match');
    assert.strictEqual(byKey.regimen.status, 'match');
    assert.strictEqual(byKey.obligadoContabilidad.status, 'match');
    assert.strictEqual(byKey.activityDescription.status, 'similar');
    assert.strictEqual(byKey.contribuyenteEspecial.status, 'match');
    assert.strictEqual(byKey.agenteRetencion.status, 'match');
    // Solo los campos en estado mismatch/missing generan actualización automática.
    assert.strictEqual(comp.actualizacionesSugeridas.razonSocial, undefined);
    assert.strictEqual(comp.actualizacionesSugeridas.activityDescription, undefined);
    assert.strictEqual(comp.hayActualizaciones, false);
  });

  test('propone actualizaciones cuando la identidad coincide y hay diferencias', () => {
    const company = {
      ...COMPANY_BASE,
      razonSocial: 'RAZON DISTINTA',
      regimen: 'rimpe_emprendedor',
      obligadoContabilidad: false,
      nombreComercial: '',
      dirMatriz: 'OTRA DIRECCION',
      activityDescription: '',
    };
    const perfil = portal.normalizePerfil(DEFAULT_PERFIL);
    const catastro = {
      ruc: '1710034065001',
      razonSocial: 'OZAETA TECH STORE S.A.',
      nombreComercial: 'OZAETA TECH',
      direccion: 'PICHINCHA / QUITO / IÑAQUITO / AV. PRINCIPAL 123',
      regimen: 'GENERAL',
      isRimpe: false,
      rimpeType: 'ninguno',
      obligadoContabilidad: true,
      agenteRetencion: false,
      contribuyenteEspecial: false,
      actividadEconomica: 'VENTA AL POR MENOR DE EQUIPOS DE TELECOMUNICACIONES',
    };
    const comp = portal.compararDatosSRI(company, { perfil, catastro });
    const byKey = Object.fromEntries(comp.campos.map((f) => [f.key, f]));
    assert.strictEqual(byKey.razonSocial.status, 'mismatch');
    assert.strictEqual(byKey.regimen.status, 'mismatch');
    assert.strictEqual(byKey.obligadoContabilidad.status, 'mismatch');
    assert.strictEqual(byKey.nombreComercial.status, 'missing');
    assert.strictEqual(byKey.activityDescription.status, 'missing');
    assert.strictEqual(comp.actualizacionesSugeridas.razonSocial, 'OZAETA TECH STORE S.A.');
    assert.strictEqual(comp.actualizacionesSugeridas.nombreComercial, 'OZAETA TECH');
    assert.strictEqual(comp.actualizacionesSugeridas.regimen, 'general');
    assert.strictEqual(comp.actualizacionesSugeridas.obligadoContabilidad, true);
    assert.strictEqual(comp.actualizacionesSugeridas.dirMatriz, 'PICHINCHA / QUITO / IÑAQUITO / AV. PRINCIPAL 123');
    assert.strictEqual(comp.actualizacionesSugeridas.activityDescription, 'VENTA AL POR MENOR DE EQUIPOS DE TELECOMUNICACIONES');
    assert.strictEqual(comp.hayActualizaciones, true);
  });

  test('si el RUC no coincide no sugiere actualizaciones', () => {
    const company = { ...COMPANY_BASE, ruc: '1791251237001', razonSocial: 'OTRA EMPRESA' };
    const perfil = portal.normalizePerfil(DEFAULT_PERFIL);
    const comp = portal.compararDatosSRI(company, {
      perfil,
      catastro: {
        ruc: '1710034065001',
        razonSocial: 'OZAETA TECH STORE S.A.',
        regimen: 'GENERAL',
        obligadoContabilidad: true,
        agenteRetencion: false,
        contribuyenteEspecial: false,
      },
    });
    const byKey = Object.fromEntries(comp.campos.map((f) => [f.key, f]));
    assert.strictEqual(byKey.ruc.status, 'mismatch');
    assert.strictEqual(comp.identidadCoincide, false);
    assert.strictEqual(comp.hayActualizaciones, false);
    assert.deepStrictEqual(comp.actualizacionesSugeridas, {});
  });

  test('sin catastro marca los campos no disponibles y avisa sobre el perfil', () => {
    const perfil = portal.normalizePerfil(DEFAULT_PERFIL);
    const comp = portal.compararDatosSRI(COMPANY_BASE, { perfil, catastro: null });
    const byKey = Object.fromEntries(comp.campos.map((f) => [f.key, f]));
    assert.strictEqual(byKey.ruc.status, 'match'); // coincide por identificación del perfil
    assert.strictEqual(byKey.nombreComercial.status, 'unavailable');
    assert.strictEqual(byKey.regimen.status, 'unavailable');
    assert.strictEqual(byKey.obligadoContabilidad.status, 'unavailable');
    assert.strictEqual(byKey.agenteRetencion.status, 'unavailable');
    assert.strictEqual(byKey.razonSocial.status, 'similar');
    assert.strictEqual(comp.hayActualizaciones, false);
  });

  test('cédula del perfil equivale al RUC con establecimiento 001', () => {
    const perfil = {
      identificacion: '1710034065',
      nombre: 'PERSONA PRUEBA',
      contribuyenteEspecial: false,
    };
    const comp = portal.compararDatosSRI(
      { ...COMPANY_BASE, ruc: '1710034065001' },
      { perfil, catastro: null }
    );
    const rucField = comp.campos.find((f) => f.key === 'ruc');
    assert.strictEqual(rucField.status, 'match');
    assert.match(rucField.note, /cédula/);
  });

  test('indicadores de contribuyente especial y agente de retención son informativos', () => {
    const perfil = { ...portal.normalizePerfil(DEFAULT_PERFIL), contribuyenteEspecial: true };
    const catastro = {
      ruc: '1710034065001',
      razonSocial: 'OZAETA TECH STORE S.A.',
      direccion: 'PICHINCHA / QUITO / IÑAQUITO / AV. PRINCIPAL 123',
      regimen: 'GENERAL',
      isRimpe: false,
      rimpeType: 'ninguno',
      obligadoContabilidad: true,
      agenteRetencion: true,
      contribuyenteEspecial: true,
      actividadEconomica: 'VENTA',
    };
    const comp = portal.compararDatosSRI(COMPANY_BASE, { perfil, catastro });
    const byKey = Object.fromEntries(comp.campos.map((f) => [f.key, f]));
    assert.strictEqual(byKey.contribuyenteEspecial.status, 'mismatch');
    assert.strictEqual(byKey.contribuyenteEspecial.editable, false);
    assert.match(byKey.contribuyenteEspecial.note, /no has guardado el número de resolución/);
    assert.strictEqual(byKey.agenteRetencion.status, 'mismatch');
    assert.strictEqual(byKey.agenteRetencion.editable, false);
    assert.strictEqual(comp.actualizacionesSugeridas.contribuyenteEspecial, undefined);
    assert.strictEqual(comp.actualizacionesSugeridas.agenteRetencion, undefined);
  });
});

// ════════════════════════════════════════════════════════
describe('verificarCuentaSriPortal — flujo completo', () => {
  test('inicia sesión, consulta APIs privadas y catastro, y compara', async () => {
    const calls = installMockFetch();
    const data = await portal.verificarCuentaSriPortal({
      identificacion: '1710034065001',
      password: 'ClaveSecretaSRI*',
      company: COMPANY_BASE,
    });

    // Login con clave transformada y sin texto plano
    const loginPost = calls.find((c) => c.method === 'POST' && c.url.includes('/login-actions/authenticate'));
    assert.ok(loginPost, 'debe hacer POST al formulario de Keycloak');
    const params = new URLSearchParams(loginPost.body);
    assert.strictEqual(params.get('username'), '1710034065001');
    assert.strictEqual(params.get('password'), portal.hashSriPassword('ClaveSecretaSRI*'));
    assert.ok(!String(loginPost.body).includes('ClaveSecretaSRI*'));
    assert.match(loginPost.headers.Cookie, /AUTH_SESSION_ID=sesion-abc/);

    // Intercambio de token
    const tokenPost = calls.find((c) => c.url.includes('/protocol/openid-connect/token'));
    assert.ok(tokenPost);
    const tokenParams = new URLSearchParams(tokenPost.body);
    assert.strictEqual(tokenParams.get('grant_type'), 'authorization_code');
    assert.strictEqual(tokenParams.get('code'), 'CODE_123');
    assert.strictEqual(tokenParams.get('client_id'), 'app-sri-claves-angular');

    // APIs privadas usan el token enmascarado con el esquema del portal
    const perfilCall = calls.find((c) => c.url.includes('/rest/privado/contribuyente/perfil'));
    assert.strictEqual(perfilCall.headers.Authorization, 'bearer TOKEN_SECRETO_SRI');
    const deudaCall = calls.find((c) => c.url.includes('/existeDeudaFirme'));
    assert.ok(deudaCall.url.includes('identificacion=1710034065001'));

    // Resultado normalizado
    assert.ok(data.verificadoEn);
    assert.strictEqual(data.perfil.identificacion, '1710034065001');
    assert.strictEqual(data.catastro.ruc, '1710034065001');
    assert.strictEqual(data.catastro.nombreComercial, 'OZAETA TECH');
    assert.strictEqual(data.catastro.obligadoContabilidad, true);
    assert.strictEqual(data.obligaciones.total, 2);
    assert.strictEqual(data.obligaciones.items[0].descripcion, 'IVA mensual');
    assert.strictEqual(data.alertas.totalVencidas, 1);
    assert.strictEqual(data.alertas.totalPorVencer, 1);
    assert.strictEqual(data.deudaFirme, false);
    assert.deepStrictEqual(data.advertencias, []);
    assert.strictEqual(data.comparacion.identidadCoincide, true);
    assert.ok(data.comparacion.campos.length >= 8);

    // La respuesta nunca devuelve token ni clave
    const serialized = JSON.stringify(data);
    assert.ok(!serialized.includes('TOKEN_SECRETO_SRI'));
    assert.ok(!serialized.includes('ClaveSecretaSRI*'));
    assert.ok(!serialized.includes(portal.hashSriPassword('ClaveSecretaSRI*')));
  });

  test('rechaza clave inválida con mensaje en español', async () => {
    installMockFetch({ loginHtml: LOGIN_ERROR_HTML });
    await assert.rejects(
      () =>
        portal.verificarCuentaSriPortal({
          identificacion: '1710034065001',
          password: 'incorrecta',
          company: COMPANY_BASE,
        }),
      (err) => {
        assert.ok(err instanceof portal.SriPortalError);
        assert.strictEqual(err.status, 422);
        assert.strictEqual(err.code, 'SRI_INVALID_CREDENTIALS');
        assert.match(err.message, /clave del SRI es incorrecta o la cuenta está inactiva/i);
        return true;
      }
    );
  });

  test('detecta cuenta bloqueada temporalmente', async () => {
    installMockFetch({
      loginHtml:
        '<html><body><form id="kc-form-login" action="/x"><span id="input-error" class="kc-feedback-text">Cuenta bloqueada por demasiados intentos fallidos.</span></form></body></html>',
    });
    await assert.rejects(
      () =>
        portal.verificarCuentaSriPortal({
          identificacion: '1710034065001',
          password: 'incorrecta',
          company: COMPANY_BASE,
        }),
      (err) => err.code === 'SRI_ACCOUNT_LOCKED' && err.status === 423
    );
  });

  test('valida state en la redirección de autorización', async () => {
    installMockFetch({ returnedState: 'estado-distinto' });
    await assert.rejects(
      () =>
        portal.verificarCuentaSriPortal({
          identificacion: '1710034065001',
          password: 'ClaveSecretaSRI*',
          company: COMPANY_BASE,
        }),
      (err) => err.code === 'SRI_STATE_MISMATCH' && err.status === 502
    );
  });

  test('bloquea action y redirecciones fuera del dominio oficial del SRI (anti-SSRF)', async () => {
    assert.strictEqual(
      portal.assertAllowedSriUrl('https://srienlinea.sri.gob.ec/auth/realms/Internet'),
      'https://srienlinea.sri.gob.ec/auth/realms/Internet'
    );
    const unsafeUrls = [
      'http://srienlinea.sri.gob.ec/auth',
      'https://evil.example/steal',
      'https://srienlinea.sri.gob.ec.evil.example/steal',
      'https://srienlinea.sri.gob.ec:8443/steal',
      'https://user:pass@srienlinea.sri.gob.ec/steal',
      'not-a-url',
    ];
    for (const url of unsafeUrls) {
      assert.throws(
        () => portal.assertAllowedSriUrl(url),
        (err) => err instanceof portal.SriPortalError && err.status === 502
      );
    }

    // Formulario de login con action hacia un host ajeno
    installMockFetch({ actionUrl: 'https://evil.example/steal' });
    let calledEvil = false;
    const baseFetch = global.fetch;
    global.fetch = async (url, init) => {
      if (String(url).includes('evil.example')) calledEvil = true;
      return baseFetch(url, init);
    };
    await assert.rejects(
      () =>
        portal.verificarCuentaSriPortal({
          identificacion: '1710034065001',
          password: 'ClaveSecretaSRI*',
          company: COMPANY_BASE,
        }),
      (err) => err instanceof portal.SriPortalError && err.code === 'SRI_UNSAFE_REDIRECT'
    );
    assert.strictEqual(calledEvil, false);

    // Redirección de autorización hacia un host ajeno
    const calls = installMockFetch({ redirectHost: 'https://evil.example' });
    await assert.rejects(
      () =>
        portal.verificarCuentaSriPortal({
          identificacion: '1710034065001',
          password: 'ClaveSecretaSRI*',
          company: COMPANY_BASE,
        }),
      (err) => err instanceof portal.SriPortalError && err.code === 'SRI_UNSAFE_REDIRECT'
    );
    assert.ok(calls.every((c) => !c.url.includes('evil.example')));
  });

  test('traduce error de red y timeout a mensajes en español', async () => {
    installMockFetch({ authThrow: 'network' });
    await assert.rejects(
      () =>
        portal.verificarCuentaSriPortal({
          identificacion: '1710034065001',
          password: 'ClaveSecretaSRI*',
          company: COMPANY_BASE,
        }),
      (err) => err.code === 'SRI_NETWORK_ERROR' && err.status === 502
    );

    installMockFetch({ authThrow: 'timeout' });
    await assert.rejects(
      () =>
        portal.verificarCuentaSriPortal({
          identificacion: '1710034065001',
          password: 'ClaveSecretaSRI*',
          company: COMPANY_BASE,
        }),
      (err) => err.code === 'SRI_TIMEOUT' && err.status === 504
    );
  });

  test('falla si el catastro o el login no tienen el formato esperado', async () => {
    installMockFetch({ authStatus: 503 });
    await assert.rejects(
      () =>
        portal.verificarCuentaSriPortal({
          identificacion: '1710034065001',
          password: 'x',
          company: COMPANY_BASE,
        }),
      (err) => err.code === 'SRI_HTTP_ERROR'
    );

    installMockFetch({ loginHtml: '<html><body>Sin formulario</body></html>' });
    await assert.rejects(
      () =>
        portal.verificarCuentaSriPortal({
          identificacion: '1710034065001',
          password: 'x',
          company: COMPANY_BASE,
        }),
      (err) => err.code === 'SRI_ADDITIONAL_ACTION_REQUIRED'
    );
  });

  test('rechaza token inválido y perfil no autorizado', async () => {
    installMockFetch({ tokenStatus: 400 });
    await assert.rejects(
      () =>
        portal.verificarCuentaSriPortal({
          identificacion: '1710034065001',
          password: 'x',
          company: COMPANY_BASE,
        }),
      (err) => err.code === 'SRI_TOKEN_ERROR' && err.status === 502
    );

    installMockFetch({ perfilStatus: 401 });
    await assert.rejects(
      () =>
        portal.verificarCuentaSriPortal({
          identificacion: '1710034065001',
          password: 'x',
          company: COMPANY_BASE,
        }),
      (err) => err.code === 'SRI_SESSION_REJECTED'
    );
  });

  test('si las APIs opcionales fallan igual devuelve el perfil con advertencias', async () => {
    installMockFetch({ optionalFail: true });
    const data = await portal.verificarCuentaSriPortal({
      identificacion: '1710034065001',
      password: 'x',
      company: COMPANY_BASE,
    });
    assert.strictEqual(data.perfil.identificacion, '1710034065001');
    assert.strictEqual(data.catastro, null);
    assert.strictEqual(data.obligaciones, null);
    assert.strictEqual(data.alertas, null);
    assert.strictEqual(data.deudaFirme, null);
    assert.strictEqual(data.advertencias.length, 4);
    assert.ok(data.advertencias.some((a) => /catastro público/.test(a)));
    assert.ok(data.advertencias.some((a) => /obligaciones/.test(a)));
    assert.ok(data.advertencias.some((a) => /alertas/.test(a)));
    assert.ok(data.advertencias.some((a) => /deuda firme/.test(a)));
    // Sin catastro, campos como régimen quedan sin dato del SRI
    const regimen = data.comparacion.campos.find((f) => f.key === 'regimen');
    assert.strictEqual(regimen.status, 'unavailable');
  });

  test('valida identificación y clave antes de contactar al SRI', async () => {
    let called = false;
    global.fetch = async () => {
      called = true;
      throw new Error('no debería llamarse');
    };
    await assert.rejects(
      () =>
        portal.verificarCuentaSriPortal({
          identificacion: '123',
          password: 'x',
          company: COMPANY_BASE,
        }),
      (err) => err.code === 'INVALID_IDENTIFICACION' && err.status === 400
    );
    await assert.rejects(
      () =>
        portal.verificarCuentaSriPortal({
          identificacion: '1710034065001',
          password: '',
          company: COMPANY_BASE,
        }),
      (err) => err.code === 'INVALID_PASSWORD' && err.status === 400
    );
    await assert.rejects(
      () =>
        portal.verificarCuentaSriPortal({
          identificacion: '1710034065001',
          password: 'a'.repeat(65),
          company: COMPANY_BASE,
        }),
      (err) => err.code === 'INVALID_PASSWORD' && err.status === 400
    );
    assert.strictEqual(called, false);
  });

  test('consulta catastro con cédula + 001 cuando el perfil es persona natural', async () => {
    // Cédula ecuatoriana válida (la misma de la empresa de prueba: 1710034065)
    const calls = installMockFetch({
      perfil: {
        ...DEFAULT_PERFIL,
        tipoContribuyente: 'NAT',
        identificacion: '1710034065',
        nombreCompleto: 'RODDY OZAETA',
      },
      catastro: { ...DEFAULT_CATASTRO, numeroRuc: '1710034065001' },
    });
    const data = await portal.verificarCuentaSriPortal({
      identificacion: '1710034065',
      password: 'ClaveSecretaSRI*',
      company: COMPANY_BASE,
    });
    const catastroCall = calls.find((c) => c.url.includes('/ConsultaRuc/obtenerPorNumerosRuc'));
    assert.ok(catastroCall.url.includes('ruc=1710034065001'));
    assert.strictEqual(data.perfil.tipoContribuyenteLabel, 'Persona natural');
    const rucField = data.comparacion.campos.find((f) => f.key === 'ruc');
    assert.strictEqual(rucField.status, 'match');
  });
});

// ════════════════════════════════════════════════════════
describe('POST /api/sri/portal/verify', () => {
  let db;
  let server;
  let user;
  let company;
  let token;
  let sriRoutes;

  before(async () => {
    const { startTestDb } = require('./helpers/test-env');
    const { startTestServer, apiRequest } = require('./helpers/http');
    const { createTestCompany } = require('./helpers/fixtures');
    const { signToken } = require('../middleware/auth.middleware');
    const User = require('../models/User');
    sriRoutes = require('../routes/sri.routes');

    db = await startTestDb();
    server = await startTestServer('/api/sri', sriRoutes);
    ({ user, company } = await createTestCompany({
      ruc: '1710034065001',
      razonSocial: 'OZAETA TECH STORE S.A.',
      nombreComercial: 'OZAETA TECH',
      dirMatriz: 'PICHINCHA / QUITO / IÑAQUITO / AV. PRINCIPAL 123',
      regimen: 'general',
      obligadoContabilidad: true,
      activityDescription: 'VENTA AL POR MENOR DE EQUIPOS DE TELECOMUNICACIONES',
    }));
    await User.updateOne(
      { _id: user._id },
      { $set: { passwordChangedAt: new Date(Date.now() - 10000) } }
    );
    token = signToken(user._id);
    global.__apiRequest = apiRequest;
  });

  after(async () => {
    if (server) await server.close();
    if (db) await db.stop();
    delete global.__apiRequest;
  });

  test('valida el cuerpo, exige autenticación y devuelve no-store', async () => {
    const apiRequest = global.__apiRequest;
    const unauth = await apiRequest(server.baseUrl, 'POST', '/api/sri/portal/verify', {
      companyId: company._id,
      body: { identificacion: '1710034065001', password: 'x' },
    });
    assert.strictEqual(unauth.status, 401);

    const invalid = await apiRequest(server.baseUrl, 'POST', '/api/sri/portal/verify', {
      token,
      companyId: company._id,
      body: { identificacion: 'abc', password: '' },
    });
    assert.strictEqual(invalid.status, 400);
    assert.strictEqual(invalid.body.code, 'VALIDATION_ERROR');
    assert.strictEqual(invalid.headers.get('cache-control'), 'no-store');
    assert.match(invalid.body.message, /RUC de 13 dígitos o una cédula de 10 dígitos/);
  });

  test('verifica la cuenta y responde la comparación sin credenciales', async () => {
    const apiRequest = global.__apiRequest;
    installMockFetch();
    const res = await apiRequest(server.baseUrl, 'POST', '/api/sri/portal/verify', {
      token,
      companyId: company._id,
      body: { identificacion: '1710034065001', password: 'ClaveSecretaSRI*' },
    });
    assert.strictEqual(res.status, 200, res.body?.message);
    assert.strictEqual(res.headers.get('cache-control'), 'no-store');
    assert.strictEqual(res.headers.get('pragma'), 'no-cache');
    assert.strictEqual(res.body.perfil.identificacion, '1710034065001');
    assert.strictEqual(res.body.catastro.razonSocial, 'OZAETA TECH STORE S.A.');
    assert.strictEqual(res.body.comparacion.identidadCoincide, true);
    assert.strictEqual(res.body.comparacion.campos.find((f) => f.key === 'regimen').status, 'match');

    const serialized = JSON.stringify(res.body);
    assert.ok(!serialized.includes('ClaveSecretaSRI*'));
    assert.ok(!serialized.includes('TOKEN_SECRETO_SRI'));
  });

  test('devuelve 422 con mensaje en español si la clave SRI es inválida', async () => {
    const apiRequest = global.__apiRequest;
    installMockFetch({ loginHtml: LOGIN_ERROR_HTML });
    const res = await apiRequest(server.baseUrl, 'POST', '/api/sri/portal/verify', {
      token,
      companyId: company._id,
      body: { identificacion: '1710034065001', password: 'mala' },
    });
    assert.strictEqual(res.status, 422);
    assert.strictEqual(res.body.code, 'SRI_INVALID_CREDENTIALS');
    assert.match(res.body.message, /clave del SRI es incorrecta o la cuenta está inactiva/i);
    assert.strictEqual(res.headers.get('cache-control'), 'no-store');
  });
});
