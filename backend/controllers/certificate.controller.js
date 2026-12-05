// controllers/certificate.controller.js
const { encryptBuffer } = require('../services/encryption.service');
const User = require('../models/User');

exports.uploadCertificate = async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ message: 'No se ha subido ningún archivo .p12' });
    }
    const { p12Password } = req.body;
    if (!p12Password) {
      return res.status(400).json({ message: 'La contraseña del certificado es obligatoria' });
    }

    const p12Encrypted = encryptBuffer(req.file.buffer);
    const p12PasswordEncrypted = encryptBuffer(Buffer.from(p12Password));

    await User.findByIdAndUpdate(req.user._id, {
      p12Encrypted,
      p12PasswordEncrypted,
    });

    res.json({ message: 'Certificado subido y almacenado de forma segura.' });
  } catch (error) {
    next(error);
  }
};