import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/figtree';
import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, Route, Routes, useLocation } from 'react-router';
import { CartProvider, useCart } from './cart';
import { Home, ProductPage } from './Catalog';
import { Checkout } from './Checkout';
import { OrderPage } from './OrderPage';
import './styles.css';

function App() {
  const { items } = useCart();
  const count = items.reduce((n, i) => n + i.quantity, 0);
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return (
    <>
      <a className="skip" href="#conteudo">Pular para o conteúdo</a>
      <header>
        <Link to="/" className="brand">Entrelinha</Link>
        <Link to="/sacola">Sacola ({count})</Link>
      </header>
      <main id="conteudo" tabIndex={-1}>
        <Routes>
          <Route index element={<Home />} />
          <Route path="produto/:slug" element={<ProductPage />} />
          <Route path="sacola" element={<Checkout />} />
          <Route path="pedido/:id" element={<OrderPage />} />
          <Route path="*" element={<div className="notice"><h1>Página não encontrada</h1><p><Link to="/">Voltar à loja</Link></p></div>} />
        </Routes>
      </main>
      <footer>Loja fictícia, criada para um desafio técnico. Pagamentos em ambiente de testes.</footer>
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter><CartProvider><App /></CartProvider></BrowserRouter>
  </StrictMode>,
);
