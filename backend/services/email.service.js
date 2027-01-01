const nodemailer = require('nodemailer');

// ═══════════════════════════════════════════════════
// Configuración
// ═══════════════════════════════════════════════════
const firstEnv = (...names) => names
  .map((name) => process.env[name])
  .find((value) => typeof value === 'string' && value.trim() !== '');

const smtpUser = firstEnv('SMTP_USER', 'SMTP_USERNAME', 'BREVO_SMTP_USER', 'BREVO_SMTP_LOGIN');
const smtpPass = firstEnv('SMTP_PASS', 'SMTP_PASSWORD', 'BREVO_SMTP_PASS', 'BREVO_SMTP_KEY');
const smtpHost = firstEnv('SMTP_HOST', 'MAIL_HOST');
const smtpPortRaw = firstEnv('SMTP_PORT', 'MAIL_PORT');
const smtpFromEmail = firstEnv(
  'SMTP_FROM_EMAIL',
  'SMTP_FROM',
  'MAIL_FROM',
  'EMAIL_FROM',
  'BREVO_FROM_EMAIL',
  smtpUser
);
const looksLikeBrevo =
  Boolean(
    process.env.BREVO_SMTP_USER ||
    process.env.BREVO_SMTP_PASS ||
    process.env.BREVO_SMTP_KEY ||
    process.env.BREVO_API_KEY ||
    process.env.BREVO_FROM_EMAIL
  ) ||
  /@smtp-brevo\.com$/i.test(smtpUser || '') ||
  /brevo/i.test(smtpHost || '');
const resolvedHost = smtpHost || (looksLikeBrevo ? 'smtp-relay.brevo.com' : 'smtp.gmail.com');
const resolvedPort = parseInt(smtpPortRaw || (looksLikeBrevo ? '2525' : '587'), 10);
const isRender = Boolean(
  process.env.RENDER || process.env.RENDER_SERVICE_ID || process.env.RENDER_EXTERNAL_URL
);

const CONFIG = {
  host: resolvedHost,
  port: resolvedPort,
  // 🔧 FIX 9: secure debe ser true si port === 465 (SMTPS)
  secure: (process.env.SMTP_SECURE === 'true') || resolvedPort === 465,
  user: smtpUser,
  pass: smtpPass,
  fromName: firstEnv('SMTP_FROM_NAME', 'MAIL_FROM_NAME') || 'ContadorApp',
  fromEmail: smtpFromEmail,
  replyTo: firstEnv('SMTP_REPLY_TO', 'MAIL_REPLY_TO', 'SMTP_USER', 'SMTP_USERNAME', 'BREVO_SMTP_USER', 'BREVO_SMTP_LOGIN'),
  // 🔧 FIX 12: timeouts cortos para no colgar la ejecución del cron
  connectionTimeout: parseInt(process.env.SMTP_CONNECTION_TIMEOUT || '10000', 10),
  greetingTimeout: parseInt(process.env.SMTP_GREETING_TIMEOUT || '10000', 10),
  socketTimeout: parseInt(process.env.SMTP_SOCKET_TIMEOUT || '20000', 10),
  // 🔧 FIX 11: connection pooling
  poolSize: parseInt(process.env.SMTP_POOL_SIZE || '3', 10),
  // 🔧 FIX 10: reintentos ante fallos transitorios
  maxRetries: parseInt(process.env.SMTP_MAX_RETRIES || '3', 10),
  retryDelayMs: parseInt(process.env.SMTP_RETRY_DELAY_MS || '2000', 10),
  // 🔧 FIX 17: rate limit por destinatario (evita spam por bug)
  throttleMs: parseInt(process.env.SMTP_THROTTLE_MS || String(60 * 1000), 10), // 1 min
  // 🔧 FIX 25: BCC de auditoría opcional
  auditBcc: process.env.SMTP_AUDIT_BCC || null,
  // App info
  appName: 'ContadorApp',
  appDeveloper: 'Roddy Ismael Ozaeta Cedeño',
  appDeveloperRUC: '1314899178001',
  appCompany: "Ozaeta's Electronics",
  appYear: '2027',
};

// ─── Logger ──────────────────────────────────────────
const log = (level, msg) => {
  const prefix = { info: '📘', warn: '⚠️', error: '❌', success: '✅' }[level] || '•';
  console[level === 'error' ? 'error' : 'log'](`[${new Date().toISOString()}] ${prefix} [email] ${msg}`);
};

// ─── Detectar si SMTP está configurado ───────────────
const isConfigured = () => Boolean(CONFIG.user && CONFIG.pass);

if (!isConfigured()) {
  log('warn', 'SMTP no configurado. Los emails no se enviarán (falta SMTP_USER o SMTP_PASS).');
} else {
  // En Render los servicios gratuitos bloquean los puertos SMTP 25, 465 y 587.
  // Brevo permite el puerto 2525 con STARTTLS, así que lo usamos como fallback.
  const isBrevoHost = /brevo/i.test(CONFIG.host || '');
  if (isRender && isBrevoHost && (CONFIG.port === 465 || CONFIG.port === 587)) {
    log('warn', `Render bloquea el puerto SMTP ${CONFIG.port}; usando el puerto 2525 de Brevo.`);
    CONFIG.port = 2525;
    CONFIG.secure = false;
  }
  log(
    'info',
    `SMTP configurado: host=${CONFIG.host} port=${CONFIG.port} secure=${CONFIG.secure} from=${CONFIG.fromEmail || '(vacío)'}`
  );
  if (/@smtp-brevo\.com$/i.test(CONFIG.fromEmail || '')) {
    log(
      'warn',
      'Brevo requiere un remitente verificado: define SMTP_FROM_EMAIL con un correo o dominio autenticado en Brevo.'
    );
  }
}

// ─── Transporter (singleton) ─────────────────────────
let transporter = null;

function getTransporter() {
  if (!transporter && isConfigured()) {
    transporter = nodemailer.createTransport({
      host: CONFIG.host,
      port: CONFIG.port,
      secure: CONFIG.secure,
      auth: { user: CONFIG.user, pass: CONFIG.pass },
      // 🔧 FIX 11 + 12: pooling y timeouts
      pool: CONFIG.poolSize > 1,
      maxConnections: CONFIG.poolSize,
      maxMessages: Infinity,
      connectionTimeout: CONFIG.connectionTimeout,
      greetingTimeout: CONFIG.greetingTimeout,
      socketTimeout: CONFIG.socketTimeout,
      // TLS: rechazar certificados inválidos (seguridad)
      tls: {
        rejectUnauthorized: process.env.SMTP_TLS_REJECT_UNAUTHORIZED !== 'false',
      },
    });

    // 🔧 FIX 16: logging de eventos del transporter
    transporter.on('idle', () => log('info', 'SMTP connection pool idle'));
    transporter.on('error', (err) => log('error', `SMTP transporter error: ${err.message}`));
  }
  return transporter;
}

// ═══════════════════════════════════════════════════
// Helpers de sanitización
// ═══════════════════════════════════════════════════

/**
 * 🔧 FIX 2: escapa HTML para prevenir XSS.
 * Nunca inyectar strings de usuario sin escapar en templates HTML.
 */
function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * 🔧 FIX 18: sanitiza el asunto (evita header injection con `\r\n`).
 */
function sanitizeSubject(subject) {
  if (!subject) return '(sin asunto)';
  return String(subject)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}

/**
 * 🔧 FIX 27: valida formato de email básico.
 */
function isValidEmail(email) {
  if (!email || typeof email !== 'string') return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());
}

/**
 * 🔧 FIX 1: fecha UTC-safe (independiente del locale del servidor).
 */
function formatDate(date) {
  if (!date) return '—';
  const d = new Date(date);
  if (isNaN(d.getTime())) return '—';
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${d.getUTCFullYear()}`;
}

/**
 * Formatea monto con 2 decimales y símbolo.
 */
function money(n) {
  const num = Number(n);
  if (!Number.isFinite(num)) return '$0.00';
  return `$${num.toFixed(2)}`;
}

// ═══════════════════════════════════════════════════
// Throttle por destinatario (anti-spam)
// ═══════════════════════════════════════════════════
// 🔧 FIX 17: mapa de último envío por (destinatario + subject normalizado).
// Si un bug intenta enviar 100 veces el mismo email en poco tiempo, solo se envía 1.
const recentSends = new Map();

function isThrottled(to, subjectKey) {
  const key = `${to}|${subjectKey}`;
  const last = recentSends.get(key);
  return !!(last && (Date.now() - last) < CONFIG.throttleMs);
}

// Solo se registra el envío cuando SMTP confirmó el envío: un fallo no bloquea reintentos.
function markSent(to, subjectKey) {
  const key = `${to}|${subjectKey}`;
  recentSends.set(key, Date.now());
  // Limpiar entradas viejas (>1h) para no crecer indefinidamente
  if (recentSends.size > 1000) {
    const cutoff = Date.now() - 60 * 60 * 1000;
    for (const [k, v] of recentSends.entries()) {
      if (v < cutoff) recentSends.delete(k);
    }
  }
}

// Valida listas de destinatarios cc/bcc y neutraliza inyección de cabeceras.
function sanitizeAddressList(value) {
  if (!value) return null;
  const items = Array.isArray(value) ? value : String(value).split(',');
  const valid = [];
  for (const raw of items) {
    const email = String(raw || '').trim();
    if (!email) continue;
    if (/[\r\n]/.test(email)) continue;
    if (!isValidEmail(email)) continue;
    valid.push(email);
  }
  return valid.length > 0 ? valid.join(', ') : null;
}

// ═══════════════════════════════════════════════════
// Envío con retry
// ═══════════════════════════════════════════════════
/**
 * 🔧 FIX 10: clasifica errores de SMTP como transitorios o permanentes.
 * Los transitorios (4xx) se reintentan; los permanentes (5xx) no.
 */
function isTransientSmtpError(err) {
  const code = err.responseCode || err.code || '';
  const msg = String(err.message || '').toLowerCase();

  // Códigos SMTP 4xx = temporales
  if (typeof code === 'number' && code >= 400 && code < 500) return true;
  if (String(code).startsWith('4')) return true;

  // Errores de red/conexión = temporales.
  // EAUTH (credenciales) y EENVELOPE (destinatario rechazado) son permanentes.
  const transientCodes = [
    'ECONNECTION', 'ESOCKET', 'ETIMEDOUT', 'ECONNRESET', 'EDNS',
  ];
  if (transientCodes.includes(code)) return true;

  // Mensajes típicos transitorios
  if (msg.includes('try again') || msg.includes('temporary') || msg.includes('timeout')) {
    return true;
  }

  // 5xx = permanente
  return false;
}

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ═══════════════════════════════════════════════════
// sendEmail — función principal con retry
// ═══════════════════════════════════════════════════
/**
 * Envía un email con retry ante fallos transitorios.
 *
 * @param {Object} opts
 * @param {string|string[]|Object|Object[]} opts.to - Destinatario(s)
 * @param {string} opts.subject
 * @param {string} opts.html - HTML (requerido si no hay `text`)
 * @param {string} [opts.text] - Versión texto plano (recomendado, se genera si no viene)
 * @param {Array} [opts.attachments]
 * @param {string} [opts.replyTo]
 * @param {string} [opts.from] - Override del remitente (ej: empresa específica)
 * @param {string} [opts.fromName]
 * @param {string} [opts.bcc]
 * @param {string} [opts.cc]
 * @returns {Promise<{ success, skipped?, messageId?, error?, attempts?, durationMs? }>}
 */
async function sendEmail({ to, subject, html, text, attachments, replyTo, from, fromName, bcc, cc }) {
  const startTime = Date.now();

  // 1. Validar SMTP configurado
  if (!isConfigured()) {
    log('warn', `SMTP no configurado. Email omitido a: ${Array.isArray(to) ? to.join(',') : to}`);
    return { success: false, skipped: true, reason: 'SMTP_NOT_CONFIGURED' };
  }

  // 2. Normalizar y validar destinatarios
  const recipients = Array.isArray(to) ? to : [to];
  const validRecipients = [];

  for (const r of recipients) {
    const email = typeof r === 'string' ? r.trim() : r?.address?.trim();
    if (!isValidEmail(email)) {
      log('warn', `Destinatario inválido ignorado: "${email}"`);
      continue;
    }
    validRecipients.push(
      typeof r === 'string'
        ? email
        : { name: String(r.name || '').replace(/[\r\n]/g, '').trim(), address: email }
    );
  }

  if (validRecipients.length === 0) {
    log('warn', `Ningún destinatario válido. Email omitido. Subject: "${subject}"`);
    return { success: false, skipped: true, reason: 'NO_VALID_RECIPIENTS' };
  }

  // 3. Throttle anti-spam (usar primer destinatario + subject como clave)
  const firstRecipient = typeof validRecipients[0] === 'string'
    ? validRecipients[0]
    : validRecipients[0].address;
  if (isThrottled(firstRecipient, sanitizeSubject(subject))) {
    log('warn', `Email throttled (${CONFIG.throttleMs}ms) → ${firstRecipient} · ${subject}`);
    return { success: false, skipped: true, reason: 'THROTTLED' };
  }

  // 4. Sanitizar
  const safeSubject = sanitizeSubject(subject);
  const safeFromName = (fromName || CONFIG.fromName).replace(/["\r\n]/g, '').trim();
  const safeFromEmail = from || CONFIG.fromEmail;
  const safeReplyTo = replyTo || CONFIG.replyTo;

  // 🔧 FIX 3: generar plain text si no viene
  const safeText = text || htmlToText(html || '');

  // 5. Preparar mensaje
  const mailOptions = {
    from: `"${safeFromName}" <${safeFromEmail}>`,
    to: validRecipients.length === 1 ? validRecipients[0] : validRecipients.join(', '),
    subject: safeSubject,
    html: html || undefined,
    text: safeText,
    attachments: attachments || [],
    headers: {
      'X-Mailer': `${CONFIG.appName} v1.0`,
      'X-Auto-Response-Suppress': 'OOF, AutoReply', // no respond emails automáticos
    },
  };

  if (safeReplyTo) mailOptions.replyTo = safeReplyTo;
  const safeBcc = sanitizeAddressList(bcc) || sanitizeAddressList(CONFIG.auditBcc);
  const safeCc = sanitizeAddressList(cc);
  if (safeBcc) mailOptions.bcc = safeBcc;
  if (safeCc) mailOptions.cc = safeCc;

  // 6. Envío con retry
  const maxAttempts = CONFIG.maxRetries;
  let lastError = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const info = await getTransporter().sendMail(mailOptions);

      // Registrar throttle SOLO tras envío exitoso
      markSent(firstRecipient, safeSubject);

      const durationMs = Date.now() - startTime;
      log('success', `Email enviado · to=${firstRecipient} · subject="${safeSubject}" · attempts=${attempt} · ${durationMs}ms · id=${info.messageId}`);

      return {
        success: true,
        messageId: info.messageId,
        response: info.response,
        accepted: info.accepted,
        rejected: info.rejected,
        attempts: attempt,
        durationMs,
      };
    } catch (err) {
      lastError = err;
      const isTransient = isTransientSmtpError(err);

      log('error', `Intento ${attempt}/${maxAttempts} fallido · ${err.message} · transient=${isTransient}`);

      if (!isTransient) {
        // Error permanente: no reintentar
        break;
      }

      if (attempt < maxAttempts) {
        const delay = CONFIG.retryDelayMs * Math.pow(2, attempt - 1); // backoff exponencial
        log('info', `Reintentando en ${delay}ms...`);
        await sleep(delay);
      }
    }
  }

  const durationMs = Date.now() - startTime;
  log('error', `Email falló tras ${maxAttempts} intentos · to=${firstRecipient} · subject="${safeSubject}" · error=${lastError?.message}`);

  return {
    success: false,
    error: lastError?.message || 'Unknown error',
    errorCode: lastError?.code || lastError?.responseCode,
    attempts: maxAttempts,
    durationMs,
  };
}

// ═══════════════════════════════════════════════════
// HTML → texto plano (fallback)
// ═══════════════════════════════════════════════════
/**
 * 🔧 FIX 3: convierte HTML a texto plano para clientes sin HTML.
 * No es perfecto pero cubre casos comunes.
 */
function htmlToText(html) {
  if (!html) return '';
  return String(html)
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<\/div>/gi, '\n')
    .replace(/<\/h[1-6]>/gi, '\n\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<\/li>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// ═══════════════════════════════════════════════════
// Plantilla base (layout común)
// ═══════════════════════════════════════════════════
/**
 * Envuelve el contenido del email en un layout común.
 */
function wrapLayout({ title, bodyHtml, company }) {
  const safeTitle = escapeHtml(title);
  const safeBody = bodyHtml || '';
  const companyName = escapeHtml(company?.razonSocial || '');
  const companyRuc = escapeHtml(company?.ruc || '');
  const footerCompany = companyName
    ? `<p style="font-size:12px;color:#666;margin:4px 0;">${companyName}${companyRuc ? ` · RUC: ${companyRuc}` : ''}</p>`
    : '';

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${safeTitle}</title>
</head>
<body style="margin:0;padding:20px 10px;font-family:Arial,Helvetica,sans-serif;background-color:#f8fafc;">
  <table role="presentation" cellpadding="0" cellspacing="0" style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:8px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,0.06);">
    <tr>
      <td style="padding:24px;border-bottom:1px solid #e2e8f0;">
        <h1 style="margin:0;font-size:18px;color:#1e293b;">${safeTitle}</h1>
      </td>
    </tr>
    <tr>
      <td style="padding:24px;color:#334155;font-size:14px;line-height:1.6;">
        ${safeBody}
      </td>
    </tr>
    <tr>
      <td style="padding:16px 24px;background:#f1f5f9;color:#64748b;font-size:11px;line-height:1.5;">
        ${footerCompany}
        <p style="font-size:11px;color:#94a3b8;margin:4px 0;">
          Generado por ${escapeHtml(CONFIG.appName)} · Creado por ${escapeHtml(CONFIG.appDeveloper)} · RUC: ${escapeHtml(CONFIG.appDeveloperRUC)} · ${escapeHtml(CONFIG.appCompany)} · ${escapeHtml(CONFIG.appYear)}
        </p>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

// ═══════════════════════════════════════════════════
// Plantilla: factura vencida
// ═══════════════════════════════════════════════════
async function sendOverdueInvoiceEmail(invoice, company) {
  // 🔧 FIX 5 + 6 + 7: guards contra null/undefined
  if (!invoice || !invoice.contact) {
    log('warn', 'sendOverdueInvoiceEmail: invoice o contact faltante');
    return { success: false, skipped: true, reason: 'MISSING_DATA' };
  }
  if (!invoice.contact.email) {
    log('warn', `Factura ${invoice.number} sin email de contacto`);
    return { success: false, skipped: true, reason: 'NO_EMAIL' };
  }
  if (!company) {
    log('warn', `Factura ${invoice.number} sin company`);
    return { success: false, skipped: true, reason: 'NO_COMPANY' };
  }

  const contactName = escapeHtml(invoice.contact.name || 'cliente');
  const invoiceNumber = escapeHtml(invoice.number || '—');
  const total = money(invoice.total);
  const dueDate = formatDate(invoice.dueDate);
  const paidAmount = money(invoice.paidAmount || 0);
  const pendingAmount = money((invoice.total || 0) - (invoice.paidAmount || 0));
  const hasPartialPayment = (invoice.paidAmount || 0) > 0;

  // Calcular días vencidos
  let daysOverdue = 0;
  if (invoice.dueDate) {
    daysOverdue = Math.floor((Date.now() - new Date(invoice.dueDate).getTime()) / (1000 * 60 * 60 * 24));
  }
  const daysOverdueText = daysOverdue > 0 ? ` (hace ${daysOverdue} día${daysOverdue !== 1 ? 's' : ''})` : '';

  const bodyHtml = `
    <p>Estimado/a <strong>${contactName}</strong>,</p>
    <p>
      Le recordamos que la factura <strong>${invoiceNumber}</strong> por <strong>${total}</strong>
      venció el <strong>${dueDate}</strong>${daysOverdueText}.
    </p>
    ${hasPartialPayment ? `
      <p style="background:#fef3c7;border-left:4px solid #f59e0b;padding:12px 16px;margin:16px 0;">
        <strong>Nota:</strong> Ya hemos recibido un pago de <strong>${paidAmount}</strong>.
        El saldo pendiente es <strong>${pendingAmount}</strong>.
      </p>
    ` : ''}
    <p>Por favor, realice el pago a la brevedad.</p>
    <p style="margin-top:24px;">
      Si ya realizó el pago, por favor ignore este mensaje y envíenos el comprobante para actualizar nuestros registros.
    </p>
  `;

  const html = wrapLayout({
    title: 'Factura vencida',
    bodyHtml,
    company,
  });

  // 🔧 FIX 3: plain text generado con datos clave
  const text = [
    `Estimado/a ${invoice.contact.name || 'cliente'},`,
    '',
    `Le recordamos que la factura ${invoice.number || '—'} por ${total} venció el ${dueDate}${daysOverdueText}.`,
    hasPartialPayment ? `Ya hemos recibido un pago de ${paidAmount}. Saldo pendiente: ${pendingAmount}.` : '',
    '',
    'Por favor, realice el pago a la brevedad.',
    'Si ya realizó el pago, por favor ignore este mensaje.',
    '',
    '---',
    company.razonSocial ? `${company.razonSocial} · RUC: ${company.ruc || ''}` : '',
    `Generado por ${CONFIG.appName} · Creado por ${CONFIG.appDeveloper} · RUC: ${CONFIG.appDeveloperRUC} · ${CONFIG.appCompany} · ${CONFIG.appYear}`,
  ].filter(Boolean).join('\n');

  return await sendEmail({
    to: invoice.contact.email,
    subject: `Factura vencida ${invoice.number || ''}`.trim(),
    html,
    text,
    // 🔧 FIX 15: reply-to hacia la empresa si tiene email, si no el global
    replyTo: company.email || CONFIG.replyTo,
    // 🔧 FIX 14: from name configurable por empresa
    fromName: company.nombreComercial || company.razonSocial || CONFIG.fromName,
  });
}

// ═══════════════════════════════════════════════════
// Plantilla: bienvenida (usuario nuevo)
// ═══════════════════════════════════════════════════
async function sendWelcomeEmail(user, tempPassword = null) {
  if (!user?.email) {
    return { success: false, skipped: true, reason: 'NO_EMAIL' };
  }

  const userName = escapeHtml(user.name || 'usuario');
  const email = escapeHtml(user.email);
  const passwordBlock = tempPassword ? `
    <p style="background:#eff6ff;border-left:4px solid #3b82f6;padding:12px 16px;margin:16px 0;">
      <strong>Credenciales de acceso:</strong><br>
      Email: <code>${email}</code><br>
      Contraseña temporal: <code>${escapeHtml(tempPassword)}</code>
    </p>
    <p style="color:#dc2626;font-size:12px;">
      ⚠️ Por seguridad, cambia tu contraseña en el primer inicio de sesión.
    </p>
  ` : '';

  const pendingPlan = !user.plan && user.upgradeRequestedPlan;
  const pendingPlanLabel = pendingPlan === 'business' ? 'Business' : 'Pro';
  const nextStepHtml = pendingPlan
    ? `<p>Tu solicitud para el plan <strong>${pendingPlanLabel}</strong> quedó registrada. Un administrador se comunicará contigo para coordinar el pago y activar tu cuenta. Todos los planes de ${escapeHtml(CONFIG.appName)} son de pago y la activación es manual.</p>`
    : '<p>Ya puedes iniciar sesión y comenzar a gestionar tu contabilidad.</p>';

  const bodyHtml = `
    <p>Hola <strong>${userName}</strong>,</p>
    <p>Tu cuenta en <strong>${escapeHtml(CONFIG.appName)}</strong> ha sido creada correctamente.</p>
    ${passwordBlock}
    ${nextStepHtml}
  `;

  const html = wrapLayout({
    title: `Bienvenido a ${CONFIG.appName}`,
    bodyHtml,
  });

  const text = [
    `Hola ${user.name || 'usuario'},`,
    '',
    `Tu cuenta en ${CONFIG.appName} ha sido creada.`,
    tempPassword ? `Email: ${user.email}\nContraseña temporal: ${tempPassword}\n\nPor seguridad, cambia tu contraseña en el primer inicio de sesión.` : '',
    pendingPlan
      ? `Solicitud registrada para el plan ${pendingPlanLabel}. Un administrador se comunicará contigo para coordinar el pago y activar tu cuenta. Todos los planes son de pago y la activación es manual.`
      : 'Ya puedes iniciar sesión y comenzar a gestionar tu contabilidad.',
    '',
    `Generado por ${CONFIG.appName} · Creado por ${CONFIG.appDeveloper} · RUC: ${CONFIG.appDeveloperRUC} · ${CONFIG.appCompany} · ${CONFIG.appYear}`,
  ].filter(Boolean).join('\n');

  return await sendEmail({
    to: user.email,
    subject: `Bienvenido a ${CONFIG.appName}`,
    html,
    text,
  });
}

// ═══════════════════════════════════════════════════
// Plantilla: recuperación de contraseña
// ═══════════════════════════════════════════════════
async function sendPasswordResetEmail(user, resetToken, resetUrl) {
  if (!user?.email || !resetToken) {
    return { success: false, skipped: true, reason: 'MISSING_DATA' };
  }

  const userName = escapeHtml(user.name || 'usuario');
  const safeResetUrl = resetUrl ? escapeHtml(resetUrl) : null;
  const expiryMinutes = 60;

  const bodyHtml = `
    <p>Hola <strong>${userName}</strong>,</p>
    <p>Recibimos una solicitud para restablecer tu contraseña en ${escapeHtml(CONFIG.appName)}.</p>
    ${safeResetUrl ? `
      <p style="text-align:center;margin:24px 0;">
        <a href="${safeResetUrl}" style="background:#2563eb;color:#ffffff;padding:12px 24px;text-decoration:none;border-radius:6px;display:inline-block;font-weight:bold;">
          Restablecer contraseña
        </a>
      </p>
      <p style="font-size:12px;color:#64748b;">
        O copia y pega este enlace en tu navegador:<br>
        <code style="word-break:break-all;">${safeResetUrl}</code>
      </p>
    ` : `
      <p style="background:#eff6ff;padding:12px 16px;margin:16px 0;">
        Tu código de recuperación: <code>${escapeHtml(resetToken)}</code>
      </p>
    `}
    <p style="color:#dc2626;font-size:12px;">
      ⚠️ Este enlace expira en ${expiryMinutes} minutos. Si no solicitaste este cambio, ignora este mensaje.
    </p>
  `;

  const html = wrapLayout({
    title: 'Recuperar contraseña',
    bodyHtml,
  });

  const text = [
    `Hola ${user.name || 'usuario'},`,
    '',
    'Recibimos una solicitud para restablecer tu contraseña.',
    safeResetUrl ? `Enlace: ${resetUrl}` : `Código: ${resetToken}`,
    '',
    `Este enlace expira en ${expiryMinutes} minutos.`,
    'Si no solicitaste este cambio, ignora este mensaje.',
    '',
    `Generado por ${CONFIG.appName} · Creado por ${CONFIG.appDeveloper} · RUC: ${CONFIG.appDeveloperRUC} · ${CONFIG.appCompany} · ${CONFIG.appYear}`,
  ].join('\n');

  return await sendEmail({
    to: user.email,
    subject: 'Recuperar contraseña',
    html,
    text,
  });
}

// ═══════════════════════════════════════════════════
// Plantilla: solicitud de plan (aviso a administradores)
// ═══════════════════════════════════════════════════
async function sendUpgradeRequestEmail(user, plan, note = '', to = null) {
  const recipient = to || process.env.UPGRADE_NOTIFY_EMAIL || CONFIG.replyTo;
  if (!recipient || !user?.email) {
    return { success: false, skipped: true, reason: 'MISSING_DATA' };
  }
  const planLabel = plan === 'business' ? 'Business' : 'Pro';
  const userName = escapeHtml(user.name || 'Contador');
  const userEmail = escapeHtml(user.email);
  const safeNote = note ? escapeHtml(note) : '';

  const bodyHtml = `
    <p>Hola,</p>
    <p><strong>${userName}</strong> (<a href="mailto:${userEmail}">${userEmail}</a>) solicitó el plan <strong>${planLabel}</strong>.</p>
    ${safeNote ? `<p style="background:#eff6ff;border-left:4px solid #2563eb;padding:12px 16px;margin:16px 0;"><strong>Mensaje:</strong><br>${safeNote}</p>` : ''}
    <p>Para activarlo, entra a Configuración → Usuarios como administrador global y cambia el plan de esta cuenta. La activación es manual; no se ha realizado ningún cobro.</p>
  `;

  const html = wrapLayout({
    title: `Solicitud de plan ${planLabel}`,
    bodyHtml,
  });

  const text = [
    'Hola,',
    '',
    `${user.name || 'Contador'} (${user.email}) solicitó el plan ${planLabel}.`,
    note ? `Mensaje: ${note}` : '',
    '',
    'Actívalo manualmente desde Configuración → Usuarios (rol admin global). No se ha realizado ningún cobro.',
  ].filter(Boolean).join('\n');

  return await sendEmail({
    to: recipient,
    replyTo: user.email,
    subject: `Solicitud de plan ${planLabel} · ${user.email}`,
    html,
    text,
  });
}

// ═══════════════════════════════════════════════════
// Plantilla: agradecimiento por compra + comprobantes (RIDE/XML)
// ═══════════════════════════════════════════════════
function buildInvoiceAttachments(invoice, { ridePdfBuffer = null, xmlFirmado = null } = {}) {
  const attachments = [];
  if (ridePdfBuffer) {
    attachments.push({
      filename: `RIDE-${invoice?.number || 'factura'}.pdf`,
      content: ridePdfBuffer,
      contentType: 'application/pdf',
    });
  }
  if (xmlFirmado) {
    attachments.push({
      filename: `${invoice?.claveAcceso || invoice?.number || 'factura'}.xml`,
      content: Buffer.isBuffer(xmlFirmado) ? xmlFirmado : Buffer.from(String(xmlFirmado), 'utf8'),
      contentType: 'application/xml',
    });
  }
  return attachments;
}

async function sendInvoiceThankYouEmail(invoice, company, options = {}) {
  if (!invoice) {
    log('warn', 'sendInvoiceThankYouEmail: factura faltante');
    return { success: false, skipped: true, reason: 'MISSING_DATA' };
  }

  const recipient = String(
    invoice.contact?.email || invoice.buyerSnapshot?.email || ''
  ).trim();
  if (!recipient) {
    log('warn', `Factura ${invoice.number || '—'} sin email de cliente`);
    return { success: false, skipped: true, reason: 'NO_EMAIL' };
  }
  if (!isValidEmail(recipient)) {
    log('warn', `Factura ${invoice.number || '—'} con email inválido: ${recipient}`);
    return { success: false, skipped: true, reason: 'INVALID_EMAIL' };
  }

  const ridePdfBuffer = options.ridePdfBuffer || null;
  const xmlFirmado = options.xmlFirmado || null;
  const attachments = buildInvoiceAttachments(invoice, { ridePdfBuffer, xmlFirmado });
  if (attachments.length === 0) {
    log('warn', `Factura ${invoice.number || '—'} sin adjuntos para el correo`);
    return { success: false, skipped: true, reason: 'NO_ATTACHMENTS' };
  }

  const contactName = invoice.contact?.name || invoice.buyerSnapshot?.name || 'cliente';
  const safeContactName = escapeHtml(contactName);
  const companyName = company?.nombreComercial || company?.razonSocial || CONFIG.fromName;
  const safeCompanyName = escapeHtml(companyName);
  const invoiceNumber = escapeHtml(invoice.number || '—');
  const invoiceDate = formatDate(invoice.date);
  const total = money(invoice.total);
  const authorization = escapeHtml(invoice.numeroAutorizacion || '');
  const claveAcceso = escapeHtml(invoice.claveAcceso || '');
  const isAuthorized = invoice.sriStatus === 'authorized' || Boolean(authorization);
  const notes = invoice.notes ? escapeHtml(invoice.notes) : '';

  const attachmentNames = [];
  if (ridePdfBuffer) attachmentNames.push('el RIDE en PDF');
  if (xmlFirmado) attachmentNames.push('el XML de la factura');

  const bodyHtml = `
    <p>Estimado/a <strong>${safeContactName}</strong>:</p>
    <p>¡Gracias por su compra en <strong>${safeCompanyName}</strong>!</p>
    <p>Adjuntamos ${escapeHtml(attachmentNames.join(' y '))} correspondiente${attachmentNames.length > 1 ? 's' : ''} a su factura${isAuthorized ? ' electrónica autorizada por el SRI' : ''}.</p>
    <table role="presentation" style="width:100%;border-collapse:collapse;margin:16px 0;">
      <tr>
        <td style="padding:8px 0;border-bottom:1px solid #e2e8f0;color:#64748b;">Número:</td>
        <td style="padding:8px 0;border-bottom:1px solid #e2e8f0;text-align:right;"><strong>${invoiceNumber}</strong></td>
      </tr>
      <tr>
        <td style="padding:8px 0;border-bottom:1px solid #e2e8f0;color:#64748b;">Fecha de emisión:</td>
        <td style="padding:8px 0;border-bottom:1px solid #e2e8f0;text-align:right;">${invoiceDate}</td>
      </tr>
      <tr>
        <td style="padding:8px 0;border-bottom:1px solid #e2e8f0;color:#64748b;">Total:</td>
        <td style="padding:8px 0;border-bottom:1px solid #e2e8f0;text-align:right;"><strong>${total}</strong></td>
      </tr>
      ${authorization ? `
        <tr>
          <td style="padding:8px 0;border-bottom:1px solid #e2e8f0;color:#64748b;">N° Autorización SRI:</td>
          <td style="padding:8px 0;border-bottom:1px solid #e2e8f0;text-align:right;font-family:monospace;font-size:11px;">${authorization}</td>
        </tr>
      ` : ''}
      ${claveAcceso ? `
        <tr>
          <td style="padding:8px 0;color:#64748b;vertical-align:top;">Clave de acceso:</td>
          <td style="padding:8px 0;text-align:right;font-family:monospace;font-size:10px;word-break:break-all;">${claveAcceso}</td>
        </tr>
      ` : ''}
    </table>
    ${notes ? `<p style="background:#f8fafc;border-left:4px solid #3b82f6;padding:12px 16px;margin:16px 0;"><strong>Notas:</strong><br>${notes.replace(/\n/g, '<br>')}</p>` : ''}
    <p>Si tiene alguna pregunta sobre esta compra, puede responder a este correo.</p>
    ${isAuthorized || claveAcceso ? `<p>Puede verificar la autenticidad de este documento en <a href="https://www.sri.gob.ec" style="color:#2563eb;">www.sri.gob.ec</a>.</p>` : ''}
  `;

  const html = wrapLayout({
    title: '¡Gracias por su compra!',
    bodyHtml,
    company,
  });

  const text = [
    `Estimado/a ${contactName}:`,
    '',
    `¡Gracias por su compra en ${companyName}!`,
    `Adjuntamos ${attachmentNames.join(' y ')} de su factura ${invoice.number || '—'} por ${total}, emitida el ${invoiceDate}.`,
    authorization ? `N° Autorización SRI: ${invoice.numeroAutorizacion}` : '',
    claveAcceso ? `Clave de acceso: ${invoice.claveAcceso}` : '',
    invoice.notes ? `Notas: ${invoice.notes}` : '',
    '',
    'Si tiene alguna pregunta sobre esta compra, puede responder a este correo.',
    isAuthorized || claveAcceso ? 'Verifique la validez de este documento en www.sri.gob.ec' : '',
    '',
    company?.razonSocial ? `${company.razonSocial} · RUC: ${company.ruc || ''}` : '',
    `Generado por ${CONFIG.appName} · Creado por ${CONFIG.appDeveloper} · RUC: ${CONFIG.appDeveloperRUC} · ${CONFIG.appCompany} · ${CONFIG.appYear}`,
  ].filter(Boolean).join('\n');

  return await sendEmail({
    to: recipient,
    subject: `¡Gracias por su compra! Factura ${invoice.number || ''}`.trim(),
    html,
    text,
    replyTo: company?.email || CONFIG.replyTo,
    fromName: companyName,
    attachments,
  });
}

// Compatibilidad con el nombre anterior: envía los comprobantes disponibles
// con el mensaje de agradecimiento por la compra.
async function sendInvoiceAuthorizedEmail(invoice, company, ridePdfBuffer = null) {
  return sendInvoiceThankYouEmail(invoice, company, { ridePdfBuffer, xmlFirmado: null });
}

// ═══════════════════════════════════════════════════
// Test de conexión SMTP (para diagnóstico)
// ═══════════════════════════════════════════════════
/**
 * 🔧 FIX 19: verifica que el SMTP esté funcionando al arrancar.
 * Útil para diagnosticar problemas de configuración.
 */
async function testConnection() {
  if (!isConfigured()) {
    return { ok: false, error: 'SMTP no configurado' };
  }
  try {
    await getTransporter().verify();
    log('success', 'SMTP connection verified');
    return { ok: true, host: CONFIG.host, port: CONFIG.port };
  } catch (err) {
    log('error', `SMTP verify failed: ${err.message}`);
    return { ok: false, error: err.message };
  }
}

// ═══════════════════════════════════════════════════
// Limpieza de recursos
// ═══════════════════════════════════════════════════
async function closeTransporter() {
  if (transporter) {
    try {
      transporter.close();
      transporter = null;
      log('info', 'SMTP transporter closed');
    } catch (err) {
      log('warn', `Error closing transporter: ${err.message}`);
    }
  }
}

// ─── Exports ─────────────────────────────────────────
module.exports = {
  sendEmail,
  sendOverdueInvoiceEmail,
  sendWelcomeEmail,
  sendPasswordResetEmail,
  sendUpgradeRequestEmail,
  sendInvoiceAuthorizedEmail,
  sendInvoiceThankYouEmail,
  testConnection,
  closeTransporter,
  // Utilidades expuestas para testing
  escapeHtml,
  isValidEmail,
  formatDate,
};