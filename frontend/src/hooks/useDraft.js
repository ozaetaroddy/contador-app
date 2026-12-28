import { useCallback, useEffect, useRef, useState } from 'react';

// Persistencia local de borradores de formularios.
// Cada formulario usa una clave propia (empresa + tipo + modo) para no mezclar
// borradores entre empresas, modos de edición ni tipos de comprobante.

const PREFIX = 'contador:draft:v1:';
const MAX_DRAFT_BYTES = 900 * 1024; // límite prudente frente a localStorage

export function draftKey(...parts) {
  return (
    PREFIX +
    parts
      .filter((p) => p !== undefined && p !== null && p !== '')
      .map((p) => String(p).replace(/[^a-zA-Z0-9._-]/g, '_'))
      .join(':')
  );
}

export function loadDraft(key) {
  if (!key || typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || parsed.data === undefined) return null;
    return { data: parsed.data, savedAt: parsed.savedAt || 0 };
  } catch {
    return null;
  }
}

export function saveDraftNow(key, data) {
  if (!key || typeof window === 'undefined' || data === undefined) return false;
  try {
    const serialized = JSON.stringify({ data, savedAt: Date.now() });
    if (serialized.length > MAX_DRAFT_BYTES) return false;
    window.localStorage.setItem(key, serialized);
    return true;
  } catch {
    return false;
  }
}

export function removeDraft(key) {
  if (!key || typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    /* almacenamiento no disponible */
  }
}

/**
 * Guarda automáticamente `payload` en localStorage (con debounce y flush al
 * desmontar) y expone el borrador inicial restaurado si existía.
 *
 * @param {string|null} key
 * @param {unknown} payload - Datos serializables del formulario.
 * @param {{ enabled?: boolean, debounce?: number }} [options]
 */
const serializePayload = (value) => {
  try {
    return JSON.stringify(value);
  } catch {
    return '';
  }
};

export function useDraft(key, payload, { enabled = true, debounce = 500 } = {}) {
  const active = Boolean(enabled && key);
  const [initial] = useState(() => (active ? loadDraft(key) : null));
  const [restored, setRestored] = useState(Boolean(initial?.data));
  const [savedAt] = useState(initial?.savedAt || 0);

  const latestRef = useRef(payload);
  latestRef.current = payload;
  // Línea base para no guardar un "borrador" cuando el formulario no se ha editado.
  const baselineRef = useRef(serializePayload(payload));
  const hadDraftRef = useRef(Boolean(initial?.data));
  const initialDataRef = useRef(initial?.data);
  const wroteRef = useRef(false);
  const timerRef = useRef(null);
  const suppressRef = useRef(false);
  const stoppedRef = useRef(false);

  const persistLatest = () => {
    if (stoppedRef.current || suppressRef.current || latestRef.current === undefined) return;
    const serialized = serializePayload(latestRef.current);
    if (serialized === baselineRef.current) {
      if (!wroteRef.current) return;
      wroteRef.current = false;
      // Si el formulario venía con un borrador restaurado, al volver a sus
      // valores originales conservamos ese borrador; si era un formulario
      // nuevo, lo eliminamos para no dejar un borrador "vacío".
      if (hadDraftRef.current && initialDataRef.current !== undefined) {
        saveDraftNow(key, initialDataRef.current);
      } else {
        removeDraft(key);
      }
      return;
    }
    if (saveDraftNow(key, latestRef.current)) wroteRef.current = true;
  };

  useEffect(() => {
    if (!active) return undefined;
    if (stoppedRef.current) return undefined;
    if (suppressRef.current) {
      suppressRef.current = false;
      // Tras descartar, el formulario se reinicia a sus valores base: tomamos
      // ese nuevo estado como línea base para no volver a guardarlo.
      baselineRef.current = serializePayload(payload);
      wroteRef.current = false;
      return undefined;
    }
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      persistLatest();
    }, debounce);
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, key, debounce, payload]);

  // Al desmontar (cambiar de página/componente) se guarda el último estado
  // solo si realmente difiere de los valores iniciales.
  useEffect(() => {
    if (!active) return undefined;
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      persistLatest();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, key]);

  // Descartar: elimina el borrador guardado y evita reescribirlo en el reset.
  const discard = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    suppressRef.current = true;
    wroteRef.current = false;
    hadDraftRef.current = false;
    initialDataRef.current = undefined;
    removeDraft(key);
    setRestored(false);
  }, [key]);

  // Limpiar tras guardar con éxito: no vuelve a escribirse al desmontar.
  const clear = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    stoppedRef.current = true;
    suppressRef.current = false;
    wroteRef.current = false;
    hadDraftRef.current = false;
    initialDataRef.current = undefined;
    removeDraft(key);
    setRestored(false);
  }, [key]);

  // Reanudar el guardado (p. ej. al reabrir un modal tras haber guardado).
  const revive = useCallback(() => {
    stoppedRef.current = false;
    suppressRef.current = false;
    baselineRef.current = serializePayload(latestRef.current);
    wroteRef.current = false;
  }, []);

  return {
    restored,
    savedAt,
    restoredData: initial?.data ?? null,
    discard,
    clear,
    revive,
  };
}
