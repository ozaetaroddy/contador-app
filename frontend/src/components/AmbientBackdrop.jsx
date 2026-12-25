import React from 'react';

/**
 * Fondo ambiental con degradados y luces suaves en movimiento.
 * Es la base que se percibe a través de las superficies translúcidas.
 */
export default function AmbientBackdrop() {
  return (
    <div className="app-ambient" aria-hidden="true">
      <span className="ambient-blob blob-a" />
      <span className="ambient-blob blob-b" />
      <span className="ambient-blob blob-c" />
      <span className="ambient-blob blob-d" />
      <span className="ambient-sheen" />
    </div>
  );
}
