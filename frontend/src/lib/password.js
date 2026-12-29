// lib/password.js
// Misma política que el backend: longitud mínima + complejidad.

export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 200;
const PASSWORD_COMPLEXITY_REGEX = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).+$/;

export const PASSWORD_HINT =
  'Mínimo 10 caracteres e incluir una letra mayúscula, una minúscula, un número y un símbolo.';

export function validatePassword(password) {
  if (typeof password !== 'string' || password.length === 0) {
    return 'La contraseña es obligatoria.';
  }
  if (password.length < PASSWORD_MIN_LENGTH) {
    return `La contraseña debe tener al menos ${PASSWORD_MIN_LENGTH} caracteres.`;
  }
  if (password.length > PASSWORD_MAX_LENGTH) {
    return `La contraseña no puede superar los ${PASSWORD_MAX_LENGTH} caracteres.`;
  }
  if (!PASSWORD_COMPLEXITY_REGEX.test(password)) {
    return 'La contraseña debe incluir al menos una letra mayúscula, una minúscula, un número y un símbolo.';
  }
  return null;
}
