import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './index.css';
import { captureInstallPrompt, registerServiceWorker } from './lib/pwa.js';

// Capture the browser install prompt before React renders so the
// Install App buttons can use it, then register the offline shell.
captureInstallPrompt();
registerServiceWorker();

createRoot(document.getElementById('root')).render(<React.StrictMode><App /></React.StrictMode>);
