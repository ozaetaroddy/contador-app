import { useCallback } from 'react';
import { useLocation as useRouterLocation, useNavigate as useRouterNavigate } from 'react-router-dom';
import { flushSync } from 'react-dom';
import { preloadRoute, routePathOf } from '../routes';

const prefersReducedMotion = () => {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
};

const supportsViewTransitions = () =>
  typeof document !== 'undefined' && typeof document.startViewTransition === 'function';

const disablePageEnterAnimation = () => {
  document.querySelectorAll('.page-transition').forEach((el) => {
    el.style.animation = 'none';
  });
};

/**
 * Reemplazo de useNavigate con transiciones de vista fluidas.
 * Usa la View Transitions API cuando el navegador la soporta, precarga el
 * código de la ruta destino y deja un fallback con animación CSS si no.
 * Acepta la opción personalizada { motion: false } para navegar sin animación
 * (por ejemplo, cuando una capa de sesión ya cubre la pantalla).
 */
export function useAppNavigate() {
  const routerNavigate = useRouterNavigate();
  const location = useRouterLocation();

  return useCallback(
    (to, options = {}) => {
      const { motion, ...routerOptions } = options || {};
      const targetPath = routePathOf(to);

      if (typeof to === 'number' || motion === false) {
        if (targetPath) preloadRoute(targetPath);
        return routerNavigate(to, routerOptions);
      }

      // Cambios solo de query/hash en la misma pantalla no deben animar la página.
      if (targetPath && targetPath === location.pathname) {
        return routerNavigate(to, routerOptions);
      }

      const loadPromise = targetPath ? preloadRoute(targetPath) : Promise.resolve();

      if (!supportsViewTransitions() || prefersReducedMotion()) {
        if (targetPath) preloadRoute(targetPath);
        return routerNavigate(to, routerOptions);
      }

      const update = async () => {
        await loadPromise;
        flushSync(() => routerNavigate(to, routerOptions));
        disablePageEnterAnimation();
      };

      try {
        const transition = document.startViewTransition(update);
        transition?.ready?.catch?.(() => {});
        transition?.updateCallbackDone?.catch?.(() => {});
        transition?.finished?.catch?.(() => {});
      } catch {
        update();
      }
      return undefined;
    },
    [routerNavigate, location.pathname]
  );
}

export default useAppNavigate;
