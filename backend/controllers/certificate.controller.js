// controllers/certificate.controller.js
const { encryptBuffer } = require('../services/encryption.service');
const Company = require('../models/Company');
const forge = require('node-forge');

// ─── Constantes ─────────────────────────────────────
const MAX_P12_SIZE = 5 * 1024 * 1024;        // 5 MB
const MIN_PASSWORD_LENGTH = 4;
const MAX_PASSWORD_LENGTH = 200;
const EXPIRING_SOON_DAYS = 30;

// ─── Parsear certificado PKCS#12 y validar contraseña ───
function parseCertificate(p12Buffer, password) {
  try {
    const p12Asn1 = forge.asn1.fromDer(p12Buffer.toString('binary'));
    const p12 = forge.pkcs12.pkcs12FromAsn1(p12Asn1, password);

    // Extraer certificados X.509 del bundle
    const certBags = p12.getBags({ bagType: forge.pki.oids.certBag });
    const certs = certBags[forge.pki.oids.certBag] || [];

    if (certs.length === 0) {
      throw new Error('El archivo no contiene certificados X.509');
    }

    const cert = certs[0].cert;
    if (!cert) {
      throw new Error('Certificado inválido o corrupto');
    }

    const formatDN = (attrs) =>
      attrs.map((a) => `${a.shortName || a.name}=${a.value}`).join(', ');

    const commonName = cert.subject.getField('CN')?.value || null;
    const expiresAt = cert.validity.notAfter;
    const startDate = cert.validity.notBefore;
    const daysRemaining = Math.floor(
      (expiresAt.getTime() - Date.now()) / (1000 * 60 * 60 * 24)
    );

    return {
      subject: formatDN(cert.subject.attributes),
      issuer: formatDN(cert.issuer.attributes),
      commonName,
      expiresAt,
      startDate,
      daysRemaining,
    };
  } catch (err) {
    // Errores típicos: contraseña incorrecta, DER inválido, PKCS#12 no válido
    const msg = String(err.message || '').toLowerCase();
    if (msg.includes('invalid password') || msg.includes('mac could not be verified')) {
      throw new Error('Contraseña del certificado incorrecta');
    }
    if (msg.includes('too few bytes') || msg.includes('asn1')) {
      throw new Error('El archivo no es un certificado PKCS#12 válido');
    }
    throw new Error(`No se pudo abrir el certificado: ${err.message}`);
  }
}

// ─── POST /api/certificates/upload ──────────────────
exports.uploadCertificate = async (req, res, next) => {
  try {
    // 1. La empresa activa (multiempresa)
    const company = await Company.findById(req.company._id);
    if (!company) {
      return res.status(404).json({ message: 'Empresa no encontrada' });
    }

    // 2. Validar archivo
    if (!req.file) {
      return res.status(400).json({ message: 'No se ha subido ningún archivo .p12' });
    }
    if (req.file.size === 0) {
      return res.status(400).json({ message: 'El archivo está vacío' });
    }
    if (req.file.size > MAX_P12_SIZE) {
      return res.status(400).json({
        message: `El archivo excede el límite de ${MAX_P12_SIZE / 1024 / 1024} MB`,
      });
    }

    // 3. Validar extensión
    const filename = (req.file.originalname || '').toLowerCase();
    if (!filename.endsWith('.p12') && !filename.endsWith('.pfx')) {
      return res.status(400).json({
        message: 'El archivo debe tener extensión .p12 o .pfx',
      });
    }

    // 4. Validar magic bytes (PKCS#12 DER: SEQUENCE 0x30 0x82)
    const buf = req.file.buffer;
    if (buf.length < 2 || buf[0] !== 0x30 || buf[1] !== 0x82) {
      return res.status(400).json({
        message: 'El archivo no parece un certificado PKCS#12 válido',
      });
    }

    // 5. Validar contraseña
    const { p12Password } = req.body;
    if (!p12Password || typeof p12Password !== 'string') {
      return res.status(400).json({
        message: 'La contraseña del certificado es obligatoria',
      });
    }
    if (
      p12Password.length < MIN_PASSWORD_LENGTH ||
      p12Password.length > MAX_PASSWORD_LENGTH
    ) {
      return res.status(400).json({
        message: `La contraseña debe tener entre ${MIN_PASSWORD_LENGTH} y ${MAX_PASSWORD_LENGTH} caracteres`,
      });
    }

    // 6. Validar que el certificado se abra con la contraseña + extraer metadata
    let metadata;
    try {
      metadata = parseCertificate(buf, p12Password);
    } catch (err) {
      return res.status(400).json({ message: err.message });
    }

    // 7. Rechazar si ya está vencido
    if (metadata.daysRemaining < 0) {
      return res.status(400).json({
        message: `El certificado está vencido desde ${metadata.expiresAt.toLocaleDateString('es-EC')}`,
      });
    }

    // 8. Encriptar y guardar en la EMPRESA (no en el usuario)
    const p12Encrypted = encryptBuffer(buf);
    const p12PasswordEncrypted = encryptBuffer(Buffer.from(p12Password, 'utf-8'));

    company.certificado = {
      p12Encrypted,
      p12PasswordEncrypted,
      uploadedAt: new Date(),
      subject: metadata.commonName || metadata.subject,
      expiresAt: metadata.expiresAt,
    };
    await company.save();

    // 9. Limpieza de buffer en memoria (best effort)
    try { buf.fill(0); } catch (_) {}

    // 10. Responder con metadata (el frontend puede mostrarla)
    res.json({
      message: 'Certificado subido y almacenado de forma segura.',
      metadata: {
        commonName: metadata.commonName,
        subject: metadata.subject,
        issuer: metadata.issuer,
        expiresAt: metadata.expiresAt,
        daysRemaining: metadata.daysRemaining,
        isExpiringSoon: metadata.daysRemaining < EXPIRING_SOON_DAYS,
      },
    });
  } catch (error) {
    next(error);
  }
};

// ─── GET /api/certificates/status ───────────────────
exports.getCertificateStatus = async (req, res, next) => {
  try {
    const company = await Company.findById(req.company._id).select('certificado');
    if (!company) {
      return res.status(404).json({ message: 'Empresa no encontrada' });
    }

    const hasCertificate = !!company.certificado?.uploadedAt;
    const expiresAt = company.certificado?.expiresAt || null;
    const daysRemaining = expiresAt
      ? Math.floor((new Date(expiresAt).getTime() - Date.now()) / (1000 * 60 * 60 * 24))
      : null;

    res.json({
      hasCertificate,
      subject: company.certificado?.subject || null,
      uploadedAt: company.certificado?.uploadedAt || null,
      expiresAt,
      daysRemaining,
      isExpired: daysRemaining !== null && daysRemaining < 0,
      isExpiringSoon:
        daysRemaining !== null && daysRemaining >= 0 && daysRemaining < EXPIRING_SOON_DAYS,
    });
  } catch (error) {
    next(error);
  }
};

// ─── DELETE /api/certificates ───────────────────────
exports.deleteCertificate = async (req, res, next) => {
  try {
    const company = await Company.findById(req.company._id);
    if (!company) {
      return res.status(404).json({ message: 'Empresa no encontrada' });
    }
    if (!company.certificado?.uploadedAt) {
      return res.status(400).json({ message: 'No hay certificado configurado' });
    }

    company.certificado = {
      p12Encrypted: undefined,
      p12PasswordEncrypted: undefined,
      uploadedAt: undefined,
      subject: undefined,
      expiresAt: undefined,
    };
    await company.save();

    res.json({ message: 'Certificado eliminado correctamente' });
  } catch (error) {
    next(error);
  }
};