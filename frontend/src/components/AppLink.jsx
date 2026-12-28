import React from 'react';
import { useAppNavigate } from '../hooks/useAppNavigate';
import { preloadRoute } from '../routes';

function hrefOf(to) {
  if (typeof to === 'string') return to;
  if (to && typeof to === 'object') {
    return `${to.pathname || ''}${to.search || ''}${to.hash || ''}` || '#';
  }
  return '#';
}

/**
 * Enlace interno que navega con la misma transición fluida que useAppNavigate.
 */
export default function AppLink({ to, onClick, children, replace, ...rest }) {
  const navigate = useAppNavigate();

  const handleClick = (event) => {
    onClick?.(event);
    if (event.defaultPrevented) return;
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (rest.target && rest.target !== '_self') return;
    if (rest.download) return;
    event.preventDefault();
    navigate(to, { replace });
  };

  return (
    <a
      href={hrefOf(to)}
      {...rest}
      onClick={handleClick}
      onMouseEnter={(event) => {
        rest.onMouseEnter?.(event);
        if (to) preloadRoute(to);
      }}
      onFocus={(event) => {
        rest.onFocus?.(event);
        if (to) preloadRoute(to);
      }}
    >
      {children}
    </a>
  );
}
