import '@fontsource-variable/bodoni-moda/opsz.css';
import '@fontsource-variable/figtree';
import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, Route, Routes, useLocation } from 'react-router';
import { AccountProvider } from './account';
import { Addresses } from './Addresses';
import { BagDialog } from './Bag';
import { CartProvider, useCart } from './cart';
import { Home, ProductPage } from './Catalog';
import { Checkout } from './Checkout';
import { Header } from './Header';
import { History } from './History';
import { OrderPage } from './OrderPage';
import { SignIn } from './SignIn';
import './styles.css';

function App() {
  const { setOpen } = useCart();
  const { pathname, hash, key } = useLocation();
  useEffect(() => {
    if (!hash) window.scrollTo(0, 0);
    setOpen(false);
  }, [pathname]);
  // Os links do menu apontam para um trecho da vitrine, até quando ela já está aberta.
  useEffect(() => {
    if (!hash) return;
    const target = document.getElementById(hash.slice(1));
    target?.scrollIntoView();
    if (target instanceof HTMLInputElement) target.focus({ preventScroll: true });
  }, [key]);
  return (
    <>
      <a className="skip" href="#conteudo">Pular para o conteúdo</a>
      <Header />
      <main id="conteudo" tabIndex={-1}>
        <Routes>
          <Route index element={<Home />} />
          <Route path="produto/:slug" element={<ProductPage />} />
          <Route path="sacola" element={<Checkout />} />
          <Route path="pedido/:id" element={<OrderPage />} />
          <Route path="entrar" element={<SignIn />} />
          <Route path="pedidos" element={<History key="meus" />} />
          <Route path="enderecos" element={<Addresses />} />
          <Route path="admin" element={<History key="admin" admin />} />
          <Route path="*" element={<div className="wrap page notice"><h1>Página não encontrada</h1><p><Link className="button" to="/">Voltar à loja</Link></p></div>} />
        </Routes>
      </main>
      <BagDialog />
      <footer><div className="wrap"><p className="brand">Entrelinha<span aria-hidden="true">*</span></p><p><span aria-hidden="true">* </span>Loja fictícia, criada para um desafio técnico. Pagamentos em ambiente de testes. <a href="/api/v1/docs/">Documentação da API</a></p></div></footer>
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter><AccountProvider><CartProvider><App /></CartProvider></AccountProvider></BrowserRouter>
  </StrictMode>,
);
