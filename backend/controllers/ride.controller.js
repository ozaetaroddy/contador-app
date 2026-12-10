const { generateRide } = require('../services/ride.service');
const Invoice = require('../models/Invoice');
const Company = require('../models/Company');

exports.downloadRide = async (req, res, next) => {
  try {
    const invoice = await Invoice.findOne({ _id: req.params.id, company: req.company._id }).populate('contact');
    if (!invoice) return res.status(404).json({ message: 'Factura no encontrada' });

    const company = await Company.findById(req.company._id);
    if (!company) return res.status(404).json({ message: 'Empresa no encontrada' });

    const pdf = await generateRide(invoice, company);

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="RIDE-${invoice.number}.pdf"`);
    res.send(pdf);
  } catch (error) { next(error); }
};

exports.downloadXml = async (req, res, next) => {
  try {
    const invoice = await Invoice.findOne({ _id: req.params.id, company: req.company._id });
    if (!invoice || !invoice.xmlFirmado) {
      return res.status(404).json({ message: 'XML no disponible' });
    }
    res.setHeader('Content-Type', 'application/xml');
    res.setHeader('Content-Disposition', `attachment; filename="${invoice.claveAcceso || invoice.number}.xml"`);
    res.send(invoice.xmlFirmado);
  } catch (error) { next(error); }
};