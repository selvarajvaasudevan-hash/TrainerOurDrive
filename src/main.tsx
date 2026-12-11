import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { legalPageFor } from './pages/legalRoutes';
import './styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('#root element missing from index.html');

// /privacy and /terms are plain pages; everything else is the app. No router needed.
const legal = legalPageFor(window.location.pathname);
if (legal) {
  document.title = `${legal.title} · Spinterra`;
  document.querySelector('link[rel="canonical"]')?.setAttribute('href', `https://www.spinterra.ca${legal.path}`);
}

createRoot(root).render(<StrictMode>{legal ? <legal.Page /> : <App />}</StrictMode>);
