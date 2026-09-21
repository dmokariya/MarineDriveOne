import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { installGlobalStorageQuotaShield } from './utils/safeStorage.ts';
import { recordPageLoad } from './utils/uiStability.ts';
import { reportRegressionError } from './utils/regressionLogger.ts';
import './index.css';

declare global {
  interface Window {
    __MARINEDRIVE_MOUNTED__?: boolean;
    __MARINEDRIVE_CANCEL_WATCHDOG__?: () => void;
    __MARINEDRIVE_DISMISS_CRASH__?: () => void;
    __MARINEDRIVE_BOOTSTRAP_STAGE__?: string;
  }
}

// Signal bootstrap progress as early as possible in this entry module, before
// any expensive app initialization. Static imports have already been evaluated
// at this point, so reaching here proves the bundle loaded and is executing.
// This cancels the pre-mount "bundle failed to mount" watchdog so slow app
// initialization is never mistaken for a bundle failure.
window.__MARINEDRIVE_BOOTSTRAP_STAGE__ = 'main-executing';
window.__MARINEDRIVE_CANCEL_WATCHDOG__?.();

// Install quota protection before React mounts (cheap, synchronous wrapper).
installGlobalStorageQuotaShield();

// Record this document load; a burst of reloads is the visible "flicker" symptom
// and is reported to the regression-error log for later inspection.
recordPageLoad(reportRegressionError);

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

// Signal to the pre-mount crash armor that React mounted successfully,
// cancel the bootstrap watchdog, and clear any spurious pre-mount overlays.
window.__MARINEDRIVE_MOUNTED__ = true;
window.__MARINEDRIVE_CANCEL_WATCHDOG__?.();
window.__MARINEDRIVE_DISMISS_CRASH__?.();
window.__MARINEDRIVE_BOOTSTRAP_STAGE__ = 'react-mounted';
try { sessionStorage.removeItem('__marinedrive_stale_bundle_heal__'); sessionStorage.removeItem('__marinedrive_stale_bundle_heal_attempts__'); } catch {}
document.getElementById('marinedrive-bootstrap-exception-screen')?.remove();
