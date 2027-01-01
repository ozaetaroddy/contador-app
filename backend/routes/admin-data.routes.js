const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');

const { protect } = require('../middleware/auth.middleware');
const { requireAdmin } = require('../middleware/admin.middleware');
const {
  getOverview,
  buildBackup,
  purgeCompanies,
} = require('../services/backup.service');

const log = (level, msg) => {
  const prefix = { info: 'ℹ️', warn: '⚠️', error: '❌' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](`${prefix} [admin-data] ${msg}`);
};

router.use(protect);
router.use(requireAdmin);

const PURGE_PHRASE = 'ELIMINAR TODO';

function normalizeIds(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.map((id) => String(id)).filter((id) => mongoose.Types.ObjectId.isValid(id));
}

// GET /api/admin/data/overview — Empresas con conteos de registros por colección.
router.get('/overview', async (req, res, next) => {
  try {
    const overview = await getOverview();
    res.json({ ...overview, purgePhrase: PURGE_PHRASE });
  } catch (error) {
    next(error);
  }
});

// GET /api/admin/data/backup — Respaldo JSON completo (o de empresas seleccionadas).
router.get('/backup', async (req, res, next) => {
  try {
    const companyIds = req.query.companyId
      ? normalizeIds([req.query.companyId])
      : req.query.companyIds
        ? normalizeIds(String(req.query.companyIds).split(','))
        : null;
    const backup = await buildBackup({ companyIds: companyIds || undefined });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="contadorapp-respaldo-${stamp}.json"`
    );
    res.setHeader('X-Backup-Checksum', backup.checksum);
    log('info', `Respaldo generado por ${req.user.email}: ${backup.companies.length} empresa(s), ${backup.companies.reduce((sum, c) => sum + Object.values(c.counts).reduce((a, b) => a + b, 0), 0)} registro(s)`);
    res.json(backup);
  } catch (error) {
    next(error);
  }
});

// POST /api/admin/data/purge — Eliminación irreversible con respaldo verificado.
// Body: { confirm: 'ELIMINAR TODO', checksum: '<sha256 del respaldo>', companyIds?: [] }
router.post('/purge', async (req, res, next) => {
  try {
    const { confirm, checksum, companyIds: rawIds } = req.body || {};
    if (String(confirm || '').trim().toUpperCase() !== PURGE_PHRASE) {
      return res.status(400).json({
        message: `Debes escribir exactamente "${PURGE_PHRASE}" para confirmar la eliminación.`,
        code: 'CONFIRMATION_REQUIRED',
      });
    }
    if (!checksum || typeof checksum !== 'string' || !/^[a-f0-9]{64}$/i.test(checksum)) {
      return res.status(400).json({
        message: 'Primero descarga el respaldo JSON. Se requiere el checksum del respaldo para continuar.',
        code: 'BACKUP_REQUIRED',
      });
    }

    let scopeIds = null;
    if (Array.isArray(rawIds) && rawIds.length) {
      scopeIds = normalizeIds(rawIds);
      if (!scopeIds.length) {
        return res.status(400).json({ message: 'Las empresas indicadas no son válidas.', code: 'INVALID_COMPANY_IDS' });
      }
    }

    // Verifica que el respaldo corresponda exactamente a los datos actuales.
    const current = await buildBackup({ companyIds: scopeIds || undefined });
    if (String(checksum).toLowerCase() !== current.checksum) {
      return res.status(409).json({
        message: 'El respaldo ya no coincide con los datos actuales. Descarga un respaldo nuevo antes de eliminar.',
        code: 'BACKUP_STALE',
      });
    }

    const result = await purgeCompanies({ companyIds: scopeIds || undefined });
    result.backupChecksum = current.checksum;
    result.backupGeneratedAt = current.generatedAt;
    result.purgedBy = { _id: req.user._id, email: req.user.email };

    log(
      'warn',
      `Purga ejecutada por ${req.user.email}: ${result.companiesDeleted} empresa(s), ${result.totalDeleted} registro(s), ${result.usersRemaining} usuario(s) conservados`
    );
    res.json({
      message: `Eliminación completada: ${result.companiesDeleted} empresa(s) y ${result.totalDeleted} registro(s) eliminados. Se conservaron ${result.usersRemaining} usuario(s).`,
      ...result,
    });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
