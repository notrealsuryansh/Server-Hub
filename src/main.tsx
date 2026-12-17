import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { initApiBaseUrl } from './lib/apiBase';

window.addEventListener(
  'error',
  (event) => {
    if (
      typeof event.filename === 'string' &&
      event.filename.startsWith('chrome-extension://') &&
      typeof event.message === 'string' &&
      event.message.includes('Cannot set property fetch')
    ) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  },
  true
);

void initApiBaseUrl().finally(() => {
  createRoot(document.getElementById('root')!).render(<App />);
});
