import React, { useEffect, useState } from 'react';
import { FullScreenLoading, Spinner } from '../components/ui';

/**
 * Carga diferida con precarga explícita.
 * Si la ruta ya fue precargada (hover, foco o antes de navegar), el componente
 * se renderiza sincrónicamente sin pasar por un estado de carga, lo que permite
 * que las transiciones entre páginas sean completamente fluidas.
 */
export function lazyRoute(loader, { fullScreen = false } = {}) {
  let Loaded = null;
  let loadPromise = null;

  const load = () => {
    if (!loadPromise) {
      loadPromise = loader()
        .then((mod) => {
          Loaded = mod?.default || mod;
          return Loaded;
        })
        .catch((error) => {
          loadPromise = null;
          throw error;
        });
    }
    return loadPromise;
  };

  function RouteComponent(props) {
    const [Component, setComponent] = useState(() => Loaded);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
      if (Component || failed) return undefined;
      let alive = true;
      load()
        .then((Comp) => {
          if (alive) setComponent(() => Comp);
        })
        .catch(() => {
          if (alive) setFailed(true);
        });
      return () => {
        alive = false;
      };
    }, [Component, failed]);

    if (failed) {
      return (
        <div className={fullScreen ? 'loading-screen' : 'loading-inline'} role="alert">
          No se pudo cargar la pantalla. Recarga la página para intentarlo de nuevo.
        </div>
      );
    }

    if (!Component) {
      if (fullScreen) return <FullScreenLoading label="Cargando…" />;
      return (
        <div className="loading-inline" role="status" aria-live="polite">
          <Spinner /> Cargando pantalla…
        </div>
      );
    }

    return <Component {...props} />;
  }

  RouteComponent.displayName = 'LazyRoute';
  RouteComponent.preload = load;
  return RouteComponent;
}
