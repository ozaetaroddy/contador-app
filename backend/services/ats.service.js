const { create } = require('xmlbuilder2');

/**
 * Genera el XML del Anexo Transaccional Simplificado (ATS) según el esquema del SRI.
 */
function generateAtsXml(company, data, year, month) {
  const root = create({ version: '1.0', encoding: 'UTF-8' })
    .ele('iva', {
      xmlns: 'http://www.sri.gob.ec/ats',
      version: '1.0.0',
    });

  root.ele('TipoIDInformante').txt('R').up();
  root.ele('IdInformante').txt(company.ruc).up();
  root.ele('razonSocial').txt(company.razonSocial).up();
  root.ele('Anio').txt(String(year)).up();
  root.ele('Mes').txt(String(month).padStart(2, '0')).up();
  root.ele('numEstabRuc').txt(company.establecimiento || '001').up();
  root.ele('totalVentas').txt(Number(data.ventas.total || 0).toFixed(2)).up();
  root.ele('codigoOperativo').txt('IVA').up();

  // ── COMPRAS ──
  const compras = root.ele('compras');
  (data.detalle?.compras || []).forEach((c) => {
    const det = compras.ele('detalleCompras');
    det.ele('codSustento').txt('01').up();
    det.ele('tpIdProv').txt(c.identificacion?.length === 13 ? '01' : '02').up();
    det.ele('idProv').txt(c.identificacion || '').up();
    det.ele('tipoComprobante').txt('01').up();
    det.ele('parteRel').txt('NO').up();
    det.ele('fechaRegistro').txt(new Date(c.fecha).toLocaleDateString('es-EC').replace(/\//g, '/')).up();
    det.ele('establecimiento').txt(company.establecimiento || '001').up();
    det.ele('puntoEmision').txt(company.puntoEmision || '001').up();
    det.ele('secuencial').txt(String(c.comprobante || '').split('-').pop() || '').up();
    det.ele('autorizacion').txt(c.autorizacion || '').up();
    det.ele('fechaEmision').txt(new Date(c.fecha).toLocaleDateString('es-EC')).up();
    det.ele('razonSocialProv').txt(c.razonSocial || '').up();
    det.ele('baseNoGraIva').txt('0.00').up();
    det.ele('baseImponible').txt(Number(c.base || 0).toFixed(2)).up();
    det.ele('baseImpGrav').txt(Number(c.base || 0).toFixed(2)).up();
    det.ele('baseImpExe').txt('0.00').up();
    det.ele('montoIce').txt('0.00').up();
    det.ele('montoIva').txt(Number(c.iva || 0).toFixed(2)).up();
    det.ele('valRetBien10').txt('0.00').up();
    det.ele('valRetServ20').txt('0.00').up();
    det.ele('valorRetBienes').txt('0.00').up();
    det.ele('valRetServ50').txt('0.00').up();
    det.ele('valorRetServicios').txt('0.00').up();
    det.ele('valRetServ100').txt('0.00').up();
    det.ele('pagoLocExt').txt('01').up();
    det.ele('paisEfecPago').txt('NA').up();
    det.ele('aplicConvDur').txt('NA').up();
    det.ele('paisConvDur').txt('NA').up();
    det.ele('denoProv').txt(c.razonSocial || '').up();
  });

  // ── VENTAS ──
  const ventas = root.ele('ventas');
  (data.detalle?.ventas || []).forEach((v) => {
    const det = ventas.ele('detalleVentas');
    det.ele('tpIdCliente').txt(v.identificacion?.length === 13 ? '04' : '05').up();
    det.ele('idCliente').txt(v.identificacion || '').up();
    det.ele('parteRelVtas').txt('NO').up();
    det.ele('tipoComprobante').txt('01').up();
    det.ele('tipoEmision').txt('E').up();
    det.ele('numeroComprobantes').txt('1').up();
    det.ele('baseNoGraIva').txt('0.00').up();
    det.ele('baseImponible').txt(Number(v.base || 0).toFixed(2)).up();
    det.ele('baseImpGrav').txt(Number(v.base || 0).toFixed(2)).up();
    det.ele('montoIva').txt(Number(v.iva || 0).toFixed(2)).up();
    det.ele('montoIce').txt('0.00').up();
    det.ele('valorRetIva').txt('0.00').up();
    det.ele('valorRetRenta').txt('0.00').up();
  });

  // ── VENTAS ESTABLECIMIENTO ──
  const ventasEstab = root.ele('ventasEstablecimiento');
  const ve = ventasEstab.ele('ventaEst');
  ve.ele('codEstab').txt(company.establecimiento || '001').up();
  ve.ele('ventasEstab').txt(Number(data.ventas.total || 0).toFixed(2)).up();
  ve.ele('ivaComp').txt('0.00').up();

  return root.end({ prettyPrint: true });
}

module.exports = { generateAtsXml };