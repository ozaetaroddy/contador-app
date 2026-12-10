const { createSriClient, emitirFactura } = require('../services/sri.service');
const User = require('../models/User');

const { emitirRetencion } = require('../services/sri.service');
const Retention = require('../models/Retention');

exports.emitirRetencionSRI = async (req, res, next) => {
  try {
    const { id } = req.params;
    const retention = await Retention.findOne({ _id: id, company: req.company._id }).populate('contact');
    if (!retention) return res.status(404).json({ message: 'Retención no encontrada' });

    const company = await require('../models/Company').findById(req.company._id).select('+certificado.p12Encrypted +certificado.p12PasswordEncrypted');
    if (!company?.certificado?.p12Encrypted) {
      return res.status(400).json({ message: 'La empresa no tiene certificado configurado' });
    }

    const sriClient = createSriClient(company);

    const retentionData = {
      fechaEmision: new Date(retention.date).toLocaleDateString('es-EC'),
      tipoIdentificacionSujetoRetenido: retention.contact?.taxType || '04',
      razonSocialSujetoRetenido: retention.contact?.name,
      identificacionSujetoRetenido: retention.contact?.taxId,
      periodoFiscal: `${new Date(retention.date).getMonth() + 1}/${new Date(retention.date).getFullYear()}`,
      tipoComprobante: retention.invoiceRef?.type || '01',
      numeroComprobante: retention.invoiceRef?.number,
      fechaEmisionComprobante: new Date(retention.invoiceRef?.date || retention.date).toLocaleDateString('es-EC'),
      impuestos: [
        ...(retention.rentRetentions || []).map(r => ({
          codigo: '1', codigoRetencion: r.codigo, baseImponible: r.baseImponible,
          porcentajeRetener: r.porcentaje, valorRetenido: r.valor, codigoDocSustento: '01',
          numDocSustento: retention.invoiceRef?.number, fechaEmisionDocSustento: new Date(retention.invoiceRef?.date || retention.date).toLocaleDateString('es-EC'),
        })),
        ...(retention.ivaRetentions || []).map(r => ({
          codigo: '2', codigoRetencion: r.codigo, baseImponible: r.baseImponible,
          porcentajeRetener: r.porcentaje, valorRetenido: r.valor, codigoDocSustento: '01',
          numDocSustento: retention.invoiceRef?.number, fechaEmisionDocSustento: new Date(retention.invoiceRef?.date || retention.date).toLocaleDateString('es-EC'),
        })),
      ],
    };

    const result = await emitirRetencion(sriClient, retentionData);

    retention.claveAcceso = result.claveAcceso;
    retention.numeroAutorizacion = result.numeroAutorizacion;
    retention.xmlFirmado = result.xmlFirmado;
    retention.sriStatus = result.estado === 'AUTORIZADO' ? 'authorized' : 'returned';
    await retention.save();

    res.json({
      estado: result.estado,
      claveAcceso: result.claveAcceso,
      numeroAutorizacion: result.numeroAutorizacion,
      mensajes: result.mensajes,
    });
  } catch (error) { next(error); }
};
exports.emitir = async (req, res, next) => {
  try {
    // 1. Obtener el usuario con los campos del certificado (select: false)
    const user = await User.findById(req.user._id).select('+p12Encrypted +p12PasswordEncrypted');
    if (!user || !user.p12Encrypted) {
      return res.status(400).json({
        message: 'El usuario no tiene un certificado de firma electrónica configurado. Súbelo primero.',
      });
    }

    // 2. Crear el cliente SRI (desencripta el certificado internamente)
    const sriClient = createSriClient(user);

    // 3. Emitir la factura (el cuerpo de la petición debe seguir el formato de FacturaData)
    const resultado = await emitirFactura(sriClient, req.body);

    // 4. Devolver el resultado al frontend
    res.json({
      estado: resultado.estado,
      claveAcceso: resultado.claveAcceso,
      numeroAutorizacion: resultado.numeroAutorizacion,
      xmlFirmado: resultado.xmlFirmado, // Puedes guardarlo en MongoDB para el RIDE
      mensajes: resultado.mensajes,
    });
  } catch (error) {
    next(error);
  }
};