import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { installGlobalStorageQuotaShield } from './utils/safeStorage.ts';
import './index.css';

// Install defensive storage quota shield before rendering
installGlobalStorageQuotaShield();

createRoot(document.getElementById('root')!, {
  onRecoverableError(error, errorInfo) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes('concurrent rendering')) {
      console.warn('React concurrent rendering recovery (handled):', msg);
      return;
    }
    console.error('React recoverable error:', error, errorInfo);
  },
}).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
