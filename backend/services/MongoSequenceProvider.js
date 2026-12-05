const Sequence = require('../models/Sequence');

class MongoSequenceProvider {
  constructor(userId) {
    this.userId = userId;
  }

  /**
   * Incrementa y devuelve el siguiente secuencial como string de 9 dígitos.
   * Usa findOneAndUpdate con $inc para garantizar atomicidad.
   */
  async next(establecimiento, puntoEmision, documentType) {
    const doc = await Sequence.findOneAndUpdate(
      {
        user: this.userId,
        establecimiento,
        puntoEmision,
        documentType,
      },
      { $inc: { value: 1 } },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    );

    return doc.value.toString().padStart(9, '0');
  }
}

module.exports = MongoSequenceProvider;