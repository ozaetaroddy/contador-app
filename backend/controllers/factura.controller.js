const { createSriClient, emitirFactura, emitirRetencion } = require('../services/sri.service');
const User = require('../models/User');
const Company = require('../models/Company');
const Retention = require('../models/Retention');

// ─── Emitir factura al SRI ───────────────────────────
exports.emitir = async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id).select('+p12Encrypted +p12PasswordEncrypted');
    if (!user || !user.p12Encrypted) {
      return res.status(400).json({
        message: 'No hay certificado configurado. Súbelo primero en /api/certificates/upload',
      });
    }
    if (!user.ruc || !user.razonSocial || !user.dirMatriz) {
      return res.status(400).json({
        message: 'Faltan datos del emisor (RUC, razón social, dirección matriz)',
      });
    }

    const sriClient = createSriClient(user);
    const resultado = await emitirFactura(sriClient, req.body);

    res.json({
      estado: resultado.estado,
      claveAcceso: resultado.claveAcceso,
      numeroAutorizacion: resultado.numeroAutorizacion,
      xmlFirmado: resultado.xmlFirmado,
      mensajes: resultado.mensajes,
    });
  } catch (error) { next(error); }
};

// ─── Emitir retención al SRI ─────────────────────────
exports.emitirRetencionSRI = async (req, res, next) => {
  try {
    const { id } = req.params;

    const retention = await Retention.findOne({
      _id: id,
      company: req.company._id,
    }).populate('contact');

    if (!retention) return res.status(404).json({ message: 'Retención no encontrada' });

    // La empresa es la que tiene el certificado ahora (modelo multiempresa)
    const company = await Company.findById(req.company._id)
      .select('+certificado.p12Encrypted +certificado.p12PasswordEncrypted');

    if (!company?.certificado?.p12Encrypted) {
      return res.status(400).json({
        message: 'La empresa no tiene certificado configurado. Súbelo primero en /api/certificates/upload',
      });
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
      fechaEmisionComprobante: new Date(
        retention.invoiceRef?.date || retention.date
      ).toLocaleDateString('es-EC'),
      impuestos: [
        ...(retention.rentRetentions || []).map((r) => ({
          codigo: '1',
          codigoRetencion: r.codigo,
          baseImponible: r.baseImponible,
          porcentajeRetener: r.porcentaje,
          valorRetenido: r.valor,
          codigoDocSustento: '01',
          numDocSustento: retention.invoiceRef?.number,
          fechaEmisionDocSustento: new Date(
            retention.invoiceRef?.date || retention.date
          ).toLocaleDateString('es-EC'),
        })),
        ...(retention.ivaRetentions || []).map((r) => ({
          codigo: '2',
          codigoRetencion: r.codigo,
          baseImponible: r.baseImponible,
          porcentajeRetener: r.porcentaje,
          valorRetenido: r.valor,
          codigoDocSustento: '01',
          numDocSustento: retention.invoiceRef?.number,
          fechaEmisionDocSustento: new Date(
            retention.invoiceRef?.date || retention.date
          ).toLocaleDateString('es-EC'),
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