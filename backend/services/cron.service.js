const cron = require('node-cron');
const Invoice = require('../models/Invoice');
const Company = require('../models/Company');
const { sendOverdueInvoiceEmail } = require('./email.service');

// ─── Configuración (vía env vars) ────────────────────
const CRON_ENABLED = process.env.CRON_ENABLED !== 'false'; // default: true
const CRON_SCHEDULE = process.env.CRON_SCHEDULE || '0 8 * * *'; // 8 AM
const CRON_TIMEZONE = process.env.CRON_TIMEZONE || 'America/Guayaquil';
const EMAIL_THROTTLE_HOURS = Number(process.env.EMAIL_THROTTLE_HOURS || 24); // 1 email/día por factura
const OVERDUE_GRACE_DAYS = Number(process.env.OVERDUE_GRACE_DAYS || 0); // días después del vencimiento
const MAX_ERROR_DETAILS = 20; // tope de errores detallados en el log

// ─── Estado interno ──────────────────────────────────
let isRunning = false;

// ─── Logger ──────────────────────────────────────────
const log = (level, msg) => {
  const prefix = { info: '📘', warn: '⚠️', error: '❌', success: '✅' }[level] || '•';
  const ts = new Date().toISOString();
  console[level === 'error' ? 'error' : 'log'](`[${ts}] ${prefix} [cron] ${msg}`);
};

// ─── Cache de empresas (evita N queries) ────────────
const companyCache = new Map();

async function getCompany(companyId) {
  const key = String(companyId);
  if (companyCache.has(key)) return companyCache.get(key);
  const company = await Company.findById(companyId)
    .select('razonSocial nombreComercial ruc email settings')
    .lean();
  if (company) companyCache.set(key, company);
  return company;
}

// ─── Filtro de facturas vencidas ────────────────────
/**
 * Facturas que deben marcarse como vencidas y notificarse:
 *
 * - `type: 'sale'` → solo ventas (compras no se "cobran")
 * - `sriStatus: 'authorized'` → solo facturas con validez legal
 * - `status` en `['sent', 'authorized', 'partial', 'overdue']` → no pagadas, no canceladas
 * - `dueDate` pasada (con grace period)
 * - `deletedAt: null` → no eliminadas
 * - `paidAmount < total` → con saldo pendiente
 */
function buildOverdueFilter(now) {
  const graceMs = OVERDUE_GRACE_DAYS * 24 * 60 * 60 * 1000;
  const cutoff = new Date(now.getTime() - graceMs);

  return {
    type: 'sale',
    sriStatus: 'authorized',
    status: { $in: ['sent', 'authorized', 'partial', 'overdue'] },
    dueDate: { $lt: cutoff, $ne: null },
    deletedAt: null,
    $expr: { $lt: ['$paidAmount', '$total'] },
  };
}

// ─── Proceso principal ──────────────────────────────
async function processOverdueInvoices() {
  // Guard: evitar solapamiento
  if (isRunning) {
    log('warn', 'Ejecución previa aún en curso. Saltando.');
    return;
  }
  isRunning = true;

  const startTime = Date.now();
  const stats = {
    scanned: 0,
    markedOverdue: 0,
    emailsSent: 0,
    emailsSkippedThrottle: 0,
    emailsSkippedNoEmail: 0,
    emailsSkippedDisabled: 0,
    emailsSkippedOther: 0,
    emailErrors: 0,
    errorDetails: [],
    durationMs: 0,
  };

  try {
    const now = new Date();
    const throttleCutoff = new Date(now.getTime() - EMAIL_THROTTLE_HOURS * 60 * 60 * 1000);
    const filter = buildOverdueFilter(now);

    log('info', `Iniciando proceso · filter=${JSON.stringify(filter)} · throttle=${EMAIL_THROTTLE_HOURS}h`);

    // Uso de cursor para evitar cargar todo en memoria
    const cursor = Invoice.find(filter)
      .populate('contact', 'name email')
      .cursor();

    for await (const inv of cursor) {
      stats.scanned++;
      try {
        // 1. Marcar como vencida solo si no tiene pagos parciales
        //    (las facturas parcialmente pagadas mantienen status "partial")
        const hasPayments = Number(inv.paidAmount || 0) > 0.01;
        if (!hasPayments && inv.status !== 'overdue') {
          inv.status = 'overdue';
          inv.updatedBy = null; // proceso automático del sistema
          await inv.save();
          stats.markedOverdue++;
          log('info', `Marcada vencida: ${inv.number} (${inv.status})`);
        }

        // 2. Determinar si corresponde enviar email
        if (!inv.contact?.email) {
          stats.emailsSkippedNoEmail++;
          continue;
        }

        // Throttle: no reenviar si ya se envió recientemente
        if (inv.emailSentAt && inv.emailSentAt > throttleCutoff) {
          stats.emailsSkippedThrottle++;
          continue;
        }

        // Respetar configuración de la empresa
        const company = await getCompany(inv.company);
        if (company?.settings?.sendOverdueEmail === false) {
          stats.emailsSkippedDisabled++;
          continue;
        }

        // 3. Intentar enviar email
        try {
          const result = await sendOverdueInvoiceEmail(inv, company);
          if (result?.success === true) {
            inv.emailSentAt = new Date();
            await inv.save();
            stats.emailsSent++;
            log('info', `Email enviado: ${inv.number} → ${inv.contact.email}`);
          } else if (result?.skipped) {
            const reason = result.reason || 'SKIPPED';
            if (reason === 'THROTTLED') stats.emailsSkippedThrottle++;
            else if (reason === 'NO_EMAIL' || reason === 'NO_VALID_RECIPIENTS') stats.emailsSkippedNoEmail++;
            else stats.emailsSkippedOther++;
            log('warn', `Email omitido ${inv.number}: ${reason}`);
          } else {
            stats.emailErrors++;
            const errMsg = result?.error || 'Error desconocido al enviar email';
            if (stats.errorDetails.length < MAX_ERROR_DETAILS) {
              stats.errorDetails.push({
                invoice: inv.number,
                type: 'email',
                error: errMsg,
              });
            }
            log('error', `Error email ${inv.number}: ${errMsg}`);
          }
        } catch (emailErr) {
          stats.emailErrors++;
          if (stats.errorDetails.length < MAX_ERROR_DETAILS) {
            stats.errorDetails.push({
              invoice: inv.number,
              type: 'email',
              error: emailErr.message,
            });
          }
          log('error', `Error email ${inv.number}: ${emailErr.message}`);
        }
      } catch (invErr) {
        // Error en save o procesamiento individual — no detiene el loop
        if (stats.errorDetails.length < MAX_ERROR_DETAILS) {
          stats.errorDetails.push({
            invoice: inv.number || String(inv._id),
            type: 'process',
            error: invErr.message,
          });
        }
        log('error', `Error procesando ${inv.number || inv._id}: ${invErr.message}`);
      }
    }

    stats.durationMs = Date.now() - startTime;
    log(
      'success',
      `Proceso completado · ${stats.durationMs}ms · ` +
      `scanned=${stats.scanned} · marked=${stats.markedOverdue} · ` +
      `emails=${stats.emailsSent} · skipped(noEmail=${stats.emailsSkippedNoEmail}, throttle=${stats.emailsSkippedThrottle}, disabled=${stats.emailsSkippedDisabled}, other=${stats.emailsSkippedOther}) · ` +
      `errors=${stats.emailErrors}`
    );

    return stats;
  } catch (error) {
    log('error', `Error fatal en proceso de vencidas: ${error.message}`);
    throw error;
  } finally {
    isRunning = false;
    // Limpiar caché de empresas al final de cada ejecución
    companyCache.clear();
  }
}

// ─── Arranque del cron ──────────────────────────────
function startCronJobs() {
  if (!CRON_ENABLED) {
    log('info', 'Cron deshabilitado por CRON_ENABLED=false');
    return;
  }

  try {
    // Validar expresión cron antes de registrar
    if (!cron.validate(CRON_SCHEDULE)) {
      log('error', `Expresión cron inválida: "${CRON_SCHEDULE}". Usando default "0 8 * * *"`);
      cron.schedule('0 8 * * *', processOverdueInvoices, {
        scheduled: true,
        timezone: CRON_TIMEZONE,
      });
    } else {
      cron.schedule(CRON_SCHEDULE, processOverdueInvoices, {
        scheduled: true,
        timezone: CRON_TIMEZONE,
      });
    }

    log(
      'success',
      `Cron iniciado · schedule="${CRON_SCHEDULE}" · TZ=${CRON_TIMEZONE} · ` +
      `throttle=${EMAIL_THROTTLE_HOURS}h · grace=${OVERDUE_GRACE_DAYS}d`
    );
  } catch (error) {
    log('error', `Error iniciando cron: ${error.message}`);
    throw error;
  }
}

// ─── Exports ─────────────────────────────────────────
module.exports = {
  startCronJobs,
  processOverdueInvoices, // 🔧 útil para invocar desde un endpoint admin o test
};