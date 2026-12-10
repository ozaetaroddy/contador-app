const nodemailer = require('nodemailer');

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST || 'smtp.gmail.com',
  port: parseInt(process.env.SMTP_PORT || '587'),
  secure: false,
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
});

async function sendEmail({ to, subject, html, attachments }) {
  if (!process.env.SMTP_USER) {
    console.warn('⚠️ SMTP no configurado. Email no enviado a', to);
    return { skipped: true };
  }
  return await transporter.sendMail({
    from: `"ContadorApp" <${process.env.SMTP_USER}>`,
    to, subject, html, attachments,
  });
}

async function sendOverdueInvoiceEmail(invoice, company) {
  const html = `
    <div style="font-family: Arial; max-width: 600px; margin: 0 auto;">
      <h2 style="color: #1e40af;">Factura vencida</h2>
      <p>Estimado/a <strong>${invoice.contact?.name}</strong>,</p>
      <p>Le recordamos que la factura <strong>${invoice.number}</strong> por <strong>$${invoice.total?.toFixed(2)}</strong> 
      venció el <strong>${new Date(invoice.dueDate).toLocaleDateString('es-EC')}</strong>.</p>
      <p>Por favor, realice el pago a la brevedad.</p>
      <hr>
      <p style="font-size: 12px; color: #666;">${company.razonSocial} · RUC: ${company.ruc}</p>
      <p style="font-size: 11px; color: #999;">Generado por ContadorApp</p>
    </div>
  `;
  return await sendEmail({
    to: invoice.contact?.email,
    subject: `Factura vencida ${invoice.number}`,
    html,
  });
}

module.exports = { sendEmail, sendOverdueInvoiceEmail };