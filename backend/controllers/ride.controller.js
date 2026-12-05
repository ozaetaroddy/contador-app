const { generateRidePdf } = require('factura-electronica-ec-ride');
const Invoice = require('../models/Invoice'); // Asumiendo que guardas el xmlFirmado en tu modelo

exports.generarRide = async (req, res, next) => {
  try {
    const { id } = req.params;
    const invoice = await Invoice.findOne({ _id: id, user: req.user._id });

    if (!invoice || !invoice.xmlFirmado) {
      return res.status(404).json({ message: 'Factura no encontrada o sin XML autorizado.' });
    }

    // Genera el PDF a partir del XML autorizado
    const { pdf } = await generateRidePdf({
      authorizedXml: invoice.xmlFirmado,
      logo: 'assets/logo.png', // Opcional: ruta o Buffer de tu logo
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="RIDE-${invoice.numero || 'factura'}.pdf"`);
    res.send(pdf);
  } catch (error) {
    next(error);
  }
};