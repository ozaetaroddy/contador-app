const { createSriClient, emitirFactura } = require('../services/sri.service');
const User = require('../models/User');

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