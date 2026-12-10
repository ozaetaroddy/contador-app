const { FacturacionElectronicaEC } = require('facturacion-electronica-ec');
const MongoSequenceProvider = require('./MongoSequenceProvider');
const { decryptBuffer } = require('./encryption.service');

/**
 * Crea una instancia de FacturacionElectronicaEC para un usuario.
 * @param {Object} user - Documento de usuario (debe incluir p12Encrypted y p12PasswordEncrypted)
 */
function createSriClient(user) {
  const sequenceProvider = new MongoSequenceProvider(user._id);

  const p12Buffer = decryptBuffer(user.p12Encrypted);
  const p12Password = decryptBuffer(user.p12PasswordEncrypted).toString();

  return new FacturacionElectronicaEC({
    emisor: {
      ruc: user.ruc,
      razonSocial: user.razonSocial,
      nombreComercial: user.nombreComercial,
      dirMatriz: user.dirMatriz,
      establecimiento: user.establecimiento,
      puntoEmision: user.puntoEmision,
      direccionEstablecimiento: user.direccionEstablecimiento || user.dirMatriz,
      obligadoContabilidad: user.obligadoContabilidad,
      ambiente: '1', // '1' = PRUEBAS. Cambiar a '2' para producción.
    },
    p12: p12Buffer,
    p12Password,
    sequenceProvider, // OBLIGATORIO
  });
}

/**
 * Emite una factura y devuelve el resultado (XML firmado, estado, etc.).
 */
async function emitirFactura(sriClient, facturaData) {
  return await sriClient.emitirFactura(facturaData);
}

/**
 * Emite un comprobante de retención al SRI.
 * @param {Object} sriClient - Instancia de FacturacionElectronicaEC
 * @param {Object} retentionData - Datos de la retención en formato FacturaData
 */
async function emitirRetencion(sriClient, retentionData) {
  return await sriClient.emitirRetencion(retentionData);
}

module.exports = { createSriClient, emitirFactura, emitirRetencion };
