import '@fontsource-variable/bodoni-moda/opsz.css';
import '@fontsource-variable/figtree';
import { StrictMode, useEffect, type MouseEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, NavLink, Route, Routes, useLocation } from 'react-router';
import { AccountProvider, useAccount } from './account';
import { BagDialog } from './Bag';
import { CartProvider, useCart } from './cart';
import { Home, ProductPage } from './Catalog';
import { Checkout } from './Checkout';
import { History } from './History';
import { OrderPage } from './OrderPage';
import { SignIn } from './SignIn';
import { SignOut } from './SignOut';
import './styles.css';

function App() {
  const { items, open, setOpen } = useCart();
  const { user } = useAccount();
  const count = items.reduce((n, i) => n + i.quantity, 0);
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
    setOpen(false);
  }, [pathname]);
  // Na página da sacola, a janela só repetiria o que já está na tela.
  const overlay = pathname !== '/sacola';
  function openBag(event: MouseEvent) {
    // Ctrl, Shift ou Cmd: a pessoa quer a página em outra aba.
    if (!overlay || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    setOpen(true);
  }
  return (
    <>
      <a className="skip" href="#conteudo">Pular para o conteúdo</a>
      <header>
        <div className="wrap">
          <Link to="/" className="brand">Entrelinha<span aria-hidden="true">*</span></Link>
          <nav aria-label="Conta e sacola">
            {user === null && <NavLink to="/entrar">Entrar</NavLink>}
            {user && <NavLink to="/pedidos">Pedidos</NavLink>}
            {user && <SignOut className="wide-only" />}
            <NavLink to="/sacola" className="bag" onClick={openBag} aria-haspopup={overlay ? 'dialog' : undefined} aria-expanded={overlay ? open : undefined} aria-label={`Sacola, ${count} ${count === 1 ? 'item' : 'itens'}`}>Sacola <b key={count}>{count}</b></NavLink>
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
