import '@fontsource-variable/bodoni-moda/opsz.css';
import '@fontsource-variable/figtree';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { App, pages } from './App';
import './styles.css';

// Com a primeira tela pronta, adianta as outras: ao clicar, elas já estão aqui.
let ahead = false;
addEventListener('load', () => setTimeout(() => {
  ahead = true;
  pages().catch(() => undefined).finally(() => { ahead = false; });
}, 1000));
// Se a loja foi atualizada com a página aberta, o arquivo antigo não existe mais: recarrega quando
// a pessoa precisa dele. Trocar de página também cancela o carregamento, e aí recarregar a traria de volta.
let leaving = false;
addEventListener('beforeunload', () => { leaving = true; });
addEventListener('pageshow', () => { leaving = false; });
addEventListener('vite:preloadError', () => { if (!ahead && !leaving) location.reload(); });

createRoot(document.getElementById('root')!).render(<StrictMode><BrowserRouter><App /></BrowserRouter></StrictMode>);
