// utils/password.js
// Política centralizada de contraseñas para la API.
// Se exige longitud mínima y combinación de mayúscula, minúscula, número y símbolo.

const PASSWORD_MIN_LENGTH = 10;
const PASSWORD_MAX_LENGTH = 200;
const PASSWORD_COMPLEXITY_REGEX = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).+$/;

const PASSWORD_REQUIREMENTS_MESSAGE =
  'La contraseña debe tener al menos 10 caracteres e incluir una letra mayúscula, una minúscula, un número y un símbolo.';

function validatePasswordStrength(value) {
  if (typeof value !== 'string' || value.length === 0) {
    return 'La contraseña es obligatoria.';
  }
  if (value.length < PASSWORD_MIN_LENGTH) {
    return `La contraseña debe tener al menos ${PASSWORD_MIN_LENGTH} caracteres.`;
  }
  if (value.length > PASSWORD_MAX_LENGTH) {
    return `La contraseña no puede superar los ${PASSWORD_MAX_LENGTH} caracteres.`;
  }
  if (!PASSWORD_COMPLEXITY_REGEX.test(value)) {
    return 'La contraseña debe incluir al menos una letra mayúscula, una minúscula, un número y un símbolo.';
  }
  return null;
}

module.exports = {
  PASSWORD_MIN_LENGTH,
  PASSWORD_MAX_LENGTH,
  PASSWORD_COMPLEXITY_REGEX,
  PASSWORD_REQUIREMENTS_MESSAGE,
  validatePasswordStrength,
};
