const cron = require('node-cron');
const Invoice = require('../models/Invoice');
const Company = require('../models/Company');
const { sendOverdueInvoiceEmail } = require('./email.service');

function startCronJobs() {
  // Cada día a las 8:00 AM — marcar vencidas y enviar recordatorio
  cron.schedule('0 8 * * *', async () => {
    console.log('⏰ Ejecutando cron: facturas vencidas');
    try {
      const now = new Date();
      const overdue = await Invoice.find({
        type: 'sale',
        status: { $in: ['sent', 'draft'] },
        dueDate: { $lt: now, $ne: null },
      }).populate('contact');

      for (const inv of overdue) {
        if (inv.status !== 'overdue') {
          inv.status = 'overdue';
          await inv.save();
        }
        if (inv.contact?.email) {
          const company = await Company.findById(inv.company);
          try {
            await sendOverdueInvoiceEmail(inv, company);
            console.log(`📧 Recordatorio enviado: ${inv.number} → ${inv.contact.email}`);
          } catch (e) {
            console.error(`Error enviando email ${inv.number}:`, e.message);
          }
        }
      }
      console.log(`✅ ${overdue.length} facturas procesadas`);
    } catch (error) {
      console.error('❌ Cron error:', error.message);
    }
  });

  console.log('✅ Cron jobs iniciados');
}

module.exports = { startCronJobs };