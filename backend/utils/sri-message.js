// Normaliza los mensajes devueltos por el SRI (o por la librería) al esquema
// interno: tipo en minúsculas ('error' | 'warning' | 'info') y código en `codigo`.

const SRI_MESSAGE_TYPES = new Set(['error', 'warning', 'info']);

function normalizeSriMessageType(tipo) {
  const value = String(tipo ?? '').trim().toLowerCase();
  if (SRI_MESSAGE_TYPES.has(value)) return value;
  if (value.startsWith('advert') || value === 'warn' || value === 'warning') return 'warning';
  if (value.startsWith('inform')) return 'info';
  return 'error';
}

function mapSriMessage(m) {
  if (typeof m === 'string') {
    return {
      codigo: null,
      mensaje: m,
      informacionAdicional: null,
      tipo: 'error',
      identificador: null,
    };
  }
  const item = m || {};
  return {
    codigo: item.codigo || item.code || item.identificador || null,
    mensaje: item.mensaje || item.message || String(item),
    informacionAdicional: item.informacionAdicional || item.info || null,
    tipo: normalizeSriMessageType(item.tipo),
    identificador: item.identificador || null,
  };
}

function mapSriMessages(messages = []) {
  if (!Array.isArray(messages)) {
    return [mapSriMessage(String(messages))];
  }
  return messages.map(mapSriMessage);
}

module.exports = {
  normalizeSriMessageType,
  mapSriMessage,
  mapSriMessages,
};
