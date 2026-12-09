const Company = require('../models/Company');

const requireCompany = async (req, res, next) => {
  try {
    const companyId = req.headers['x-company-id'];
    if (!companyId) {
      return res.status(400).json({ message: 'Falta el header X-Company-Id' });
    }
    const company = await Company.findOne({
      _id: companyId,
      $or: [{ owner: req.user._id }, { 'members.user': req.user._id }],
    });
    if (!company) {
      return res.status(403).json({ message: 'No tienes acceso a esta empresa' });
    }
    req.company = company;
    next();
  } catch (error) {
    next(error);
  }
};

module.exports = { requireCompany };