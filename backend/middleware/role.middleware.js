/**
 * Verifica que el usuario tenga uno de los roles permitidos en la empresa activa.
 */
const requireRole = (...roles) => {
  return (req, res, next) => {
    if (!req.company) return res.status(403).json({ message: 'Empresa no configurada' });

    const member = req.company.members.find(m => m.user.toString() === req.user._id.toString());
    const isOwner = req.company.owner.toString() === req.user._id.toString();

    if (isOwner) return next(); // Owner tiene todos los permisos
    if (!member) return res.status(403).json({ message: 'No eres miembro de esta empresa' });
    if (!roles.includes(member.role)) {
      return res.status(403).json({ message: `Requiere rol: ${roles.join(' o ')}` });
    }
    next();
  };
};

module.exports = { requireRole };