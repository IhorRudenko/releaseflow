import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

const rootElement = document.getElementById('root');

if (rootElement === null) {
  throw new Error('Das ReleaseFlow-Startziel fehlt.');
}

createRoot(rootElement).render(
  <StrictMode>
    <main>
      <h1>ReleaseFlow</h1>
    </main>
  </StrictMode>,
);
