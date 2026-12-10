const { FacturacionElectronicaEC } = require('facturacion-electronica-ec');
const MongoSequenceProvider = require('./MongoSequenceProvider');
const { decryptBuffer } = require('./encryption.service');

function createSriClient(company) {
  const sequenceProvider = new MongoSequenceProvider(company._id);
  const p12Buffer = decryptBuffer(company.certificado.p12Encrypted);
  const p12Password = decryptBuffer(company.certificado.p12PasswordEncrypted).toString();

  return new FacturacionElectronicaEC({
    emisor: {
      ruc: company.ruc,
      razonSocial: company.razonSocial,
      nombreComercial: company.nombreComercial || company.razonSocial,
      dirMatriz: company.dirMatriz,
      establecimiento: company.establecimiento || '001',
      puntoEmision: company.puntoEmision || '001',
      direccionEstablecimiento: company.direccionEstablecimiento || company.dirMatriz,
      obligadoContabilidad: company.obligadoContabilidad !== false,
      ambiente: company.ambienteSRI || '1',
    },
    p12: p12Buffer,
    p12Password,
    sequenceProvider,
  });
}

async function emitirFactura(sriClient, facturaData) {
  return await sriClient.emitirFactura(facturaData);
}

async function emitirRetencion(sriClient, retentionData) {
  return await sriClient.emitirRetencion(retentionData);
}

async function emitirNotaCredito(sriClient, notaData) {
  return await sriClient.emitirNotaCredito(notaData);
}

module.exports = { createSriClient, emitirFactura, emitirRetencion, emitirNotaCredito };