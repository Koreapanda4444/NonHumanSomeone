import { applyTheme } from './Theme.js';
import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.js';
import './style.css';
applyTheme();
createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
