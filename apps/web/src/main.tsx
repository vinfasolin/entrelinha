import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/figtree';
import '@fontsource-variable/newsreader/wght-italic.css';
import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, NavLink, Route, Routes, useLocation } from 'react-router';
import { AccountProvider, useAccount } from './account';
import { CartProvider, useCart } from './cart';
import { Home, ProductPage } from './Catalog';
import { Checkout } from './Checkout';
import { History } from './History';
import { OrderPage } from './OrderPage';
import { SignIn } from './SignIn';
import './styles.css';

function App() {
  const { items } = useCart();
  const { user } = useAccount();
  const count = items.reduce((n, i) => n + i.quantity, 0);
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return (
    <>
      <a className="skip" href="#conteudo">Pular para o conteúdo</a>
      <header>
        <div className="wrap">
          <Link to="/" className="brand">Entrelinha<span aria-hidden="true">*</span></Link>
          <nav aria-label="Conta e sacola">
            {user === null && <NavLink to="/entrar">Entrar</NavLink>}
            {user && <NavLink to="/pedidos">Pedidos</NavLink>}
            <NavLink to="/sacola" className="bag" aria-label={`Sacola, ${count} ${count === 1 ? 'item' : 'itens'}`}>Sacola <b key={count}>{count}</b></NavLink>
          </nav>
        </div>
      </header>
      <main id="conteudo" tabIndex={-1}>
        <Routes>
          <Route index element={<Home />} />
          <Route path="produto/:slug" element={<ProductPage />} />
          <Route path="sacola" element={<Checkout />} />
          <Route path="pedido/:id" element={<OrderPage />} />
          <Route path="entrar" element={<SignIn />} />
          <Route path="pedidos" element={<History key="meus" />} />
          <Route path="admin" element={<History key="admin" admin />} />
          <Route path="*" element={<div className="wrap page notice"><h1>Página não encontrada</h1><p><Link className="button" to="/">Voltar à loja</Link></p></div>} />
        </Routes>
      </main>
      <footer><div className="wrap"><p className="brand">Entrelinha<span aria-hidden="true">*</span></p><p><span aria-hidden="true">* </span>Loja fictícia, criada para um desafio técnico. Pagamentos em ambiente de testes. <a href="/api/v1/docs/">Documentação da API</a></p></div></footer>
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter><AccountProvider><CartProvider><App /></CartProvider></AccountProvider></BrowserRouter>
  </StrictMode>,
);
