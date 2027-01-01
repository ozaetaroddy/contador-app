import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import './index.css';
import './refined.css';
import './public.css';

if (typeof document !== 'undefined' && typeof document.startViewTransition !== 'function') {
  document.documentElement.classList.add('no-view-transition');
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
