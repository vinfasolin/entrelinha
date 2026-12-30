import '@fontsource-variable/bodoni-moda/opsz.css';
import '@fontsource-variable/figtree';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { App, pages } from './App';
import './styles.css';

// Com a primeira tela pronta, adianta as outras: ao clicar, elas já estão aqui.
addEventListener('load', () => setTimeout(() => pages().catch(() => undefined), 1000));
// A loja foi atualizada enquanto a página estava aberta, e o arquivo antigo não existe mais.
addEventListener('vite:preloadError', () => location.reload());

createRoot(document.getElementById('root')!).render(<StrictMode><BrowserRouter><App /></BrowserRouter></StrictMode>);
