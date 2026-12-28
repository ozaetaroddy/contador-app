const { test, describe, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const sri = require('../services/sri-consulta.service');

const {
  SriConsultaError,
  normalizeRuc,
  normalizeIdentificacion,
  isValidCedulaEC,
  normalizeClaveAcceso,
  parseSriDate,
  mapearDatosRuc,
  parsearComprobanteXml,
  parsearRespuestaAutorizacion,
  consultarRucSRI,
  consultarIdentificacionSRI,
  consultarComprobanteSRI,
  clearCache,
} = sri;

const makeClave = (ambiente = '2') => {
  const fecha = '15012026'; // 8
  const tipo = '01'; // 2
  const ruc = '1791251237001'; // 13
  const resto = '0010020000001231234567815'; // 25
  const clave = `${fecha}${tipo}${ruc}${ambiente}${resto}`;
  assert.strictEqual(clave.length, 49);
  return clave;
};

const SAMPLE_INVOICE_XML = `<?xml version="1.0" encoding="UTF-8"?>
<factura id="comprobante" version="1.1.0">
  <infoTributaria>
    <ambiente>2</ambiente>
    <tipoEmision>1</tipoEmision>
    <razonSocial>PROVEEDOR PRUEBA S.A.</razonSocial>
    <nombreComercial>PROVEEDOR</nombreComercial>
    <ruc>1791251237001</ruc>
    <claveAcceso>${makeClave('2')}</claveAcceso>
    <docSustento>01</docSustento>
    <estab>001</estab>
    <ptoEmi>002</ptoEmi>
    <secuencial>000000123</secuencial>
    <dirMatriz>GUAYAQUIL</dirMatriz>
  </infoTributaria>
  <infoFactura>
    <fechaEmision>15/01/2026</fechaEmision>
    <tipoIdentificacionComprador>04</tipoIdentificacionComprador>
    <razonSocialComprador>EMPRESA PRUEBA S.A.</razonSocialComprador>
    <identificacionComprador>1710034065001</identificacionComprador>
    <direccionComprador>Quito</direccionComprador>
    <totalSinImpuestos>100.00</totalSinImpuestos>
    <totalDescuento>0.00</totalDescuento>
    <totalConImpuestos>
      <totalImpuesto>
        <codigo>2</codigo>
        <codigoPorcentaje>4</codigoPorcentaje>
        <baseImponible>100</baseImponible>
        <tarifa>15</tarifa>
        <valor>15</valor>
      </totalImpuesto>
    </totalConImpuestos>
    <importeTotal>115.00</importeTotal>
    <moneda>DOLAR</moneda>
    <pagos>
      <pago>
        <formaPago>20</formaPago>
        <total>115.00</total>
      </pago>
    </pagos>
  </infoFactura>
  <detalles>
    <detalle>
      <codigoPrincipal>P001</codigoPrincipal>
      <descripcion>Servicio de prueba</descripcion>
      <cantidad>2</cantidad>
      <precioUnitario>50</precioUnitario>
      <descuento>0</descuento>
      <precioTotalSinImpuesto>100</precioTotalSinImpuesto>
      <impuestos>
        <impuesto>
          <codigo>2</codigo>
          <codigoPorcentaje>4</codigoPorcentaje>
          <tarifa>15</tarifa>
          <baseImponible>100</baseImponible>
          <valor>15</valor>
        </impuesto>
      </impuestos>
    </detalle>
  </detalles>
</factura>`;

const escapeXml = (str) =>
  str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

const buildSoapAuthorized = (clave, comprobanteXml = SAMPLE_INVOICE_XML) => `
<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">
  <soap:Body>
    <ns2:autorizacionComprobanteResponse xmlns:ns2="http://ec.gob.sri.ws.autorizacion">
      <RespuestaAutorizacionComprobante>
        <claveAccesoConsultada>${clave}</claveAccesoConsultada>
        <numeroComprobantes>1</numeroComprobantes>
        <autorizaciones>
          <autorizacion>
            <estado>AUTORIZADO</estado>
            <numeroAutorizacion>${clave}</numeroAutorizacion>
            <fechaAutorizacion>2026-01-15T10:00:00-05:00</fechaAutorizacion>
            <ambiente>PRODUCCION</ambiente>
            <comprobante>${escapeXml(comprobanteXml)}</comprobante>
          </autorizacion>
        </autorizaciones>
      </RespuestaAutorizacionComprobante>
    </ns2:autorizacionComprobanteResponse>
  </soap:Body>
</soap:Envelope>`;

const buildSoapRejected = (clave) => `
<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">
  <soap:Body>
    <ns2:autorizacionComprobanteResponse xmlns:ns2="http://ec.gob.sri.ws.autorizacion">
      <RespuestaAutorizacionComprobante>
        <claveAccesoConsultada>${clave}</claveAccesoConsultada>
        <numeroComprobantes>1</numeroComprobantes>
        <autorizaciones>
          <autorizacion>
            <estado>RECHAZADA</estado>
            <mensajes>
              <mensaje>
                <identificador>35</identificador>
                <mensaje>ERROR EN LA CLAVE DE ACCESO</mensaje>
                <informacionAdicional>La clave no es válida</informacionAdicional>
                <tipo>ERROR</tipo>
              </mensaje>
            </mensajes>
          </autorizacion>
        </autorizaciones>
      </RespuestaAutorizacionComprobante>
    </ns2:autorizacionComprobanteResponse>
  </soap:Body>
</soap:Envelope>`;

const CONTRIBUYENTE = {
  numeroRuc: '1791251237001',
  razonSocial: 'CONSORCIO ECUATORIANO DE TELECOMUNICACIONES S.A. CONECEL',
  estadoContribuyenteRuc: 'ACTIVO',
  actividadEconomicaPrincipal: 'TELEFONÍA MÓVIL',
  tipoContribuyente: 'SOCIEDAD',
  regimen: 'GENERAL',
  obligadoLlevarContabilidad: 'SI',
  agenteRetencion: 'SI',
  contribuyenteEspecial: 'SI',
  representantesLegales: [{ nombre: 'REPRESENTANTE PRUEBA' }],
  informacionFechasContribuyente: { fechaInicioActividades: '2000-01-01' },
};

const ESTABLECIMIENTOS = [
  {
    matriz: 'SI',
    direccionCompleta: 'GUAYAS / GUAYAQUIL / TARQUI / AV. FRANCISCO DE ORELLANA',
    nombreFantasiaComercial: 'CLARO',
  },
];

const jsonResponse = (body, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
  text: async () => JSON.stringify(body),
});

const textResponse = (body, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => JSON.parse(body),
  text: async () => body,
});

const originalFetch = global.fetch;

beforeEach(() => clearCache());
afterEach(() => {
  global.fetch = originalFetch;
  clearCache();
});

describe('Servicio de consultas SRI', () => {
  test('normaliza RUC y clave de acceso y rechaza entradas inválidas en español', () => {
    assert.strictEqual(normalizeRuc('1791251237001'), '1791251237001');
    assert.strictEqual(normalizeRuc('179-125-123-7001'), '1791251237001');
    assert.throws(() => normalizeRuc('123'), (err) => {
      assert.ok(err instanceof SriConsultaError);
      assert.strictEqual(err.status, 400);
      assert.strictEqual(err.code, 'INVALID_RUC');
      assert.match(err.message, /RUC válido de 13 dígitos/);
      return true;
    });

    const clave = makeClave('2');
    assert.strictEqual(normalizeClaveAcceso(clave), clave);
    assert.throws(() => normalizeClaveAcceso('12345'), (err) => {
      assert.ok(err instanceof SriConsultaError);
      assert.strictEqual(err.status, 400);
      assert.strictEqual(err.code, 'INVALID_CLAVE');
      assert.match(err.message, /49 dígitos/);
      return true;
    });
  });

  test('parsea fechas del SRI en formato dd/mm/yyyy y texto', () => {
    assert.strictEqual(parseSriDate('15/01/2026'), '2026-01-15');
    assert.strictEqual(parseSriDate('2026-01-15T10:00:00-05:00'), '2026-01-15');
    assert.strictEqual(parseSriDate(''), null);
    assert.strictEqual(parseSriDate('fecha inválida'), null);
  });

  test('mapea datos de RUC y establecimiento matriz', () => {
    const mapped = mapearDatosRuc(CONTRIBUYENTE, ESTABLECIMIENTOS);
    assert.strictEqual(mapped.ruc, '1791251237001');
    assert.strictEqual(mapped.razonSocial, CONTRIBUYENTE.razonSocial);
    assert.strictEqual(mapped.nombreComercial, 'CLARO');
    assert.strictEqual(mapped.estado, 'ACTIVO');
    assert.strictEqual(mapped.provincia, '09');
    assert.strictEqual(mapped.canton, 'GUAYAQUIL');
    assert.strictEqual(mapped.parroquia, 'TARQUI');
    assert.strictEqual(mapped.calle, 'AV. FRANCISCO DE ORELLANA');
    assert.strictEqual(mapped.obligadoContabilidad, true);
    assert.strictEqual(mapped.agenteRetencion, true);
    assert.strictEqual(mapped.contribuyenteEspecial, true);
    assert.strictEqual(mapped.isRimpe, false);
    assert.strictEqual(mapped.rimpeType, 'ninguno');
    assert.strictEqual(mapped.representanteLegal, 'REPRESENTANTE PRUEBA');
  });

  test('detecta RIMPE negocio popular en el régimen', () => {
    const mapped = mapearDatosRuc(
      { ...CONTRIBUYENTE, regimen: 'RÉGIMEN RIMPE NEGOCIO POPULAR' },
      ESTABLECIMIENTOS
    );
    assert.strictEqual(mapped.isRimpe, true);
    assert.strictEqual(mapped.rimpeType, 'negocio_popular');
  });

  test('parsea el XML de una factura autorizada', () => {
    const comp = parsearComprobanteXml(SAMPLE_INVOICE_XML);
    assert.strictEqual(comp.numero, '001-002-000000123');
    assert.strictEqual(comp.fechaEmision, '2026-01-15');
    assert.strictEqual(comp.subtotal, 100);
    assert.strictEqual(comp.iva, 15);
    assert.strictEqual(comp.total, 115);
    assert.strictEqual(comp.formaPago, 'transfer');
    assert.strictEqual(comp.emisor.ruc, '1791251237001');
    assert.strictEqual(comp.emisor.razonSocial, 'PROVEEDOR PRUEBA S.A.');
    assert.strictEqual(comp.items.length, 1);
    assert.strictEqual(comp.items[0].productCode, 'P001');
    assert.strictEqual(comp.items[0].description, 'Servicio de prueba');
    assert.strictEqual(comp.items[0].quantity, 2);
    assert.strictEqual(comp.items[0].unitPrice, 50);
    assert.strictEqual(comp.items[0].taxRate, 15);
    assert.strictEqual(comp.comprador.identificacion, '1710034065001');
  });

  test('rechaza XML que no corresponde a una factura de compra', () => {
    assert.throws(
      () => parsearComprobanteXml('<notaCredito><infoTributaria/></notaCredito>'),
      (err) => {
        assert.ok(err instanceof SriConsultaError);
        assert.strictEqual(err.status, 422);
        assert.strictEqual(err.code, 'SRI_NOT_INVOICE');
        assert.match(err.message, /nota de crédito/);
        return true;
      }
    );
  });

  test('parsea respuesta SOAP autorizada y rechazada', () => {
    const clave = makeClave('2');
    const ok = parsearRespuestaAutorizacion(buildSoapAuthorized(clave));
    assert.strictEqual(ok.encontrado, true);
    assert.strictEqual(ok.estado, 'AUTORIZADO');
    assert.strictEqual(ok.numeroAutorizacion, clave);
    assert.match(ok.comprobante, /<factura/);

    const rechazada = parsearRespuestaAutorizacion(buildSoapRejected(clave));
    assert.strictEqual(rechazada.estado, 'RECHAZADA');
    assert.strictEqual(rechazada.mensajes.length, 1);
    assert.strictEqual(rechazada.mensajes[0].identificador, '35');
    assert.strictEqual(rechazada.mensajes[0].mensaje, 'ERROR EN LA CLAVE DE ACCESO');
    assert.strictEqual(rechazada.mensajes[0].tipo, 'ERROR');
  });

  test('consulta RUC al SRI con catastro y establecimientos', async () => {
    const calls = [];
    global.fetch = async (url, options = {}) => {
      calls.push({ url, options });
      if (String(url).includes('ConsultaRuc')) {
        return jsonResponse({ contribuyentes: [CONTRIBUYENTE] });
      }
      if (String(url).includes('Establecimiento')) {
        return jsonResponse(ESTABLECIMIENTOS);
      }
      return new Response('', { status: 500 });
    };

    const data = await consultarRucSRI('1791251237001');
    assert.strictEqual(data.razonSocial, CONTRIBUYENTE.razonSocial);
    assert.strictEqual(data.nombreComercial, 'CLARO');
    assert.strictEqual(calls.length, 2);
    assert.match(calls[0].url, /ConsultaRuc\/obtenerPorNumerosRuc\?\&ruc=1791251237001/);
    assert.ok(calls[0].options.headers['User-Agent']);
    assert.strictEqual(calls[0].options.headers.Origin, undefined);
    assert.match(calls[1].url, /Establecimiento\/consultarPorNumeroRuc\?numeroRuc=1791251237001/);

    // La segunda vez usa caché y no vuelve a llamar al SRI.
    const again = await consultarRucSRI('1791251237001');
    assert.strictEqual(again.ruc, data.ruc);
    assert.strictEqual(calls.length, 2);
  });

  test('RUC inexistente (HTTP 204) devuelve error 404 en español', async () => {
    global.fetch = async () => ({ ok: true, status: 204, json: async () => null });
    await assert.rejects(
      () => consultarRucSRI('1710034065001'),
      (err) => {
        assert.ok(err instanceof SriConsultaError);
        assert.strictEqual(err.status, 404);
        assert.strictEqual(err.code, 'RUC_NOT_FOUND');
        assert.match(err.message, /No se encontraron datos en el SRI/);
        return true;
      }
    );
  });

  test('normaliza identificación: RUC 13 dígitos y cédula 10 dígitos válida', () => {
    assert.deepStrictEqual(normalizeIdentificacion('1791251237001'), {
      tipo: '04',
      identificacion: '1791251237001',
      ruc: '1791251237001',
    });
    assert.deepStrictEqual(normalizeIdentificacion('1710034065'), {
      tipo: '05',
      identificacion: '1710034065',
      ruc: '1710034065001',
    });
    assert.strictEqual(isValidCedulaEC('1710034065'), true);
    assert.strictEqual(isValidCedulaEC('1710034066'), false);
    assert.throws(() => normalizeIdentificacion('1710034066'), (err) => {
      assert.ok(err instanceof SriConsultaError);
      assert.strictEqual(err.status, 400);
      assert.strictEqual(err.code, 'INVALID_CEDULA');
      assert.match(err.message, /cédula válida de 10 dígitos/);
      return true;
    });
    assert.throws(() => normalizeIdentificacion('12345'), (err) => {
      assert.strictEqual(err.status, 400);
      assert.strictEqual(err.code, 'INVALID_IDENTIFICACION');
      return true;
    });
  });

  test('consulta cédula al SRI usando cédula + 001 y conserva la identificación original', async () => {
    const calls = [];
    const persona = {
      ...CONTRIBUYENTE,
      numeroRuc: '1710034065001',
      razonSocial: 'ESPINOSA FLORES DORA MARGARITA',
      tipoContribuyente: 'PERSONA NATURAL',
    };
    global.fetch = async (url) => {
      calls.push(String(url));
      if (String(url).includes('ConsultaRuc')) {
        return jsonResponse({ contribuyentes: [persona] });
      }
      return jsonResponse(ESTABLECIMIENTOS);
    };

    const data = await consultarIdentificacionSRI('1710034065');
    assert.strictEqual(calls[0].includes('ruc=1710034065001'), true);
    assert.strictEqual(data.razonSocial, 'ESPINOSA FLORES DORA MARGARITA');
    assert.strictEqual(data.identificacion, '1710034065');
    assert.strictEqual(data.tipoIdentificacion, '05');
    assert.strictEqual(data.ruc, '1710034065001');
  });

  test('consulta RUC por endpoint de identificación y devuelve tipo 04', async () => {
    global.fetch = async (url) => {
      if (String(url).includes('ConsultaRuc')) {
        return jsonResponse({ contribuyentes: [CONTRIBUYENTE] });
      }
      return jsonResponse(ESTABLECIMIENTOS);
    };
    const data = await consultarIdentificacionSRI('1791251237001');
    assert.strictEqual(data.identificacion, '1791251237001');
    assert.strictEqual(data.tipoIdentificacion, '04');
    assert.strictEqual(data.razonSocial, CONTRIBUYENTE.razonSocial);
  });

  test('cédula sin datos en el SRI devuelve 404 con mensaje de cédula', async () => {
    global.fetch = async () => ({ ok: true, status: 204, json: async () => null });
    await assert.rejects(
      () => consultarIdentificacionSRI('1710034065'),
      (err) => {
        assert.ok(err instanceof SriConsultaError);
        assert.strictEqual(err.status, 404);
        assert.strictEqual(err.code, 'CEDULA_NOT_FOUND');
        assert.match(err.message, /cédula 1710034065/);
        return true;
      }
    );
  });

  test('consulta comprobante autorizado en producción y enriquece proveedor', async () => {
    const clave = makeClave('2');
    const calls = [];
    global.fetch = async (url, options = {}) => {
      calls.push({ url: String(url), options });
      if (String(url).includes('ConsultaRuc')) {
        return jsonResponse({ contribuyentes: [CONTRIBUYENTE] });
      }
      if (String(url).includes('Establecimiento')) {
        return jsonResponse(ESTABLECIMIENTOS);
      }
      return textResponse(buildSoapAuthorized(clave));
    };

    const result = await consultarComprobanteSRI(clave);
    assert.strictEqual(result.estado, 'AUTORIZADO');
    assert.strictEqual(result.ambiente, '2');
    assert.strictEqual(result.claveAcceso, clave);
    assert.strictEqual(result.numeroAutorizacion, clave);
    assert.strictEqual(result.comprobante.numero, '001-002-000000123');
    assert.strictEqual(result.comprobante.total, 115);
    assert.strictEqual(result.proveedor.razonSocial, CONTRIBUYENTE.razonSocial);
    assert.match(calls[0].url, /^https:\/\/cel\.sri\.gob\.ec\//);
    assert.match(calls[0].options.body, new RegExp(`<claveAccesoComprobante>${clave}`));
  });

  test('consulta comprobante en ambiente de pruebas cuando la clave lo indica', async () => {
    const clave = makeClave('1');
    const calls = [];
    global.fetch = async (url) => {
      calls.push(String(url));
      if (String(url).includes('ConsultaRuc')) {
        return jsonResponse({ contribuyentes: [CONTRIBUYENTE] });
      }
      if (String(url).includes('Establecimiento')) {
        return jsonResponse(ESTABLECIMIENTOS);
      }
      return textResponse(buildSoapAuthorized(clave));
    };

    const result = await consultarComprobanteSRI(clave);
    assert.strictEqual(result.ambiente, '1');
    assert.match(calls[0], /^https:\/\/celcer\.sri\.gob\.ec\//);
  });

  test('comprobante rechazado por el SRI devuelve error 422 con mensaje', async () => {
    const clave = makeClave('2');
    global.fetch = async () => textResponse(buildSoapRejected(clave));
    await assert.rejects(
      () => consultarComprobanteSRI(clave),
      (err) => {
        assert.ok(err instanceof SriConsultaError);
        assert.strictEqual(err.status, 422);
        assert.strictEqual(err.code, 'SRI_NOT_AUTHORIZED');
        assert.match(err.message, /no está autorizado/);
        assert.match(err.message, /ERROR EN LA CLAVE DE ACCESO/);
        assert.strictEqual(err.details.estado, 'RECHAZADA');
        return true;
      }
    );
  });
});
