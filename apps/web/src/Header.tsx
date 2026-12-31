import { useEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import { useAccount } from './account';
import { useCart } from './cart';
import { SignOut } from './SignOut';

const CATEGORIES = [
  ['', 'Todas as peças'],
  ['vestuario', 'Vestuário'],
  ['acessorios', 'Acessórios'],
] as const;

export function Header() {
  const { user } = useAccount();
  const { pathname } = useLocation();
  return (
    <header>
      <div className="wrap">
        <MobileMenu />
        <nav className="categories" aria-label="Categorias"><CategoryLinks /></nav>
        <Link to="/" className="brand">Entrelinha<span aria-hidden="true">*</span></Link>
        <nav className="tools" aria-label="Conta e sacola">
          <SearchLink />
          {user === null && <Link className="tool account-tool" to="/entrar" aria-current={pathname === '/entrar' ? 'page' : undefined}><Icon name="person" />Entrar</Link>}
          {user && <AccountMenu />}
          <BagLink />
        </nav>
      </div>
    </header>
  );
}

function CategoryLinks() {
  const { pathname, search } = useLocation();
  const current = pathname === '/' && new URLSearchParams(search).get('categoria');
  return CATEGORIES.map(([id, label]) => (
    <Link key={id} to={{ pathname: '/', search: id && `?categoria=${id}`, hash: '#pecas' }} aria-current={id && current === id ? 'page' : undefined}>{label}</Link>
  ));
}

/** Leva ao campo de busca da vitrine, sem repetir o campo no topo. */
function SearchLink() {
  const { pathname, search } = useLocation();
  return <Link className="tool icon-tool search-tool" to={{ pathname: '/', search: pathname === '/' ? search : '', hash: '#busca' }} title="Buscar"><Icon name="search" /><span className="sr-only">Buscar</span></Link>;
}

function AccountLinks() {
  const { user } = useAccount();
  const { pathname } = useLocation();
  return (
    <>
      <Link to="/pedidos" aria-current={pathname === '/pedidos' ? 'page' : undefined}>Pedidos</Link>
      <Link to="/enderecos" aria-current={pathname === '/enderecos' ? 'page' : undefined}>Endereços</Link>
      <Link to="/conta" aria-current={pathname === '/conta' ? 'page' : undefined}>Meus dados</Link>
      {user?.role === 'admin' && <Link to="/admin" aria-current={pathname === '/admin' ? 'page' : undefined}>Todos os pedidos</Link>}
      <SignOut />
    </>
  );
}

function AccountMenu() {
  const { user } = useAccount();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const area = useRef<HTMLDivElement>(null);
  useEffect(() => setOpen(false), [location.key]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!area.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  function onKeyDown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || !open) return;
    setOpen(false);
    button.current?.focus();
  }
  // O Tab que sai do menu também o fecha. Sem destino, foi um clique: quem decide é o pointerdown.
  const onBlur = (event: FocusEvent) => { if (event.relatedTarget && !area.current?.contains(event.relatedTarget)) setOpen(false); };
  return (
    <div className="account-menu account-tool" ref={area} onKeyDown={onKeyDown} onBlur={onBlur}>
      <button ref={button} className="tool" onClick={() => setOpen(!open)} aria-expanded={open}>
        <Icon name="person" /><span className="sr-only">Minha conta, </span><span className="first-name">{user?.name.split(' ')[0]}</span><Icon name="chevron" />
      </button>
      {open && <div className="panel"><p>{user?.name}</p><AccountLinks /></div>}
    </div>
  );
}

function BagLink() {
  const { items, open, setOpen } = useCart();
  const { pathname } = useLocation();
  const count = items.reduce((n, i) => n + i.quantity, 0);
  // Na página da sacola, a janela só repetiria o que já está na tela.
  const overlay = pathname !== '/sacola';
  function openBag(event: MouseEvent) {
    // Ctrl, Shift ou Cmd: a pessoa quer a página em outra aba.
    if (!overlay || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    setOpen(true);
  }
  return (
    <Link
      to="/sacola" className="tool icon-tool bag" onClick={openBag} title="Sacola" aria-current={overlay ? undefined : 'page'}
      aria-haspopup={overlay ? 'dialog' : undefined} aria-expanded={overlay ? open : undefined} aria-label={`Sacola, ${count} ${count === 1 ? 'item' : 'itens'}`}
    >
      <Icon name="bag" /><b key={count} className={count ? undefined : 'empty'}>{count}</b>
    </Link>
  );
}

/** Menu do celular e do tablet. O <dialog> nativo cuida do foco, da tecla Esc e do fundo inerte. */
function MobileMenu() {
  const { user } = useAccount();
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const close = () => dialog.current!.close();
  // Quem sai da conta não clica em um link, mas também precisa voltar a ver a loja.
  useEffect(() => { if (open) close(); }, [user]);
  function onClick(event: MouseEvent) {
    // No fundo escuro, ou em um link, que pode levar à própria página atual.
    if (event.target === dialog.current || (event.target as Element).closest('a')) close();
  }
  return (
    <div className="mobile-menu">
      <button className="tool icon-tool" onClick={() => { dialog.current!.showModal(); setOpen(true); }} aria-haspopup="dialog" aria-expanded={open} title="Menu">
        <Icon name="menu" /><span className="sr-only">Abrir menu</span>
      </button>
      <dialog ref={dialog} className="drawer" aria-label="Menu" onClose={() => setOpen(false)} onClick={onClick}>
        {open && (
          <div className="drawer-content">
            <button className="close" onClick={close}><span aria-hidden="true">×</span><span className="sr-only">Fechar menu</span></button>
            <nav className="drawer-categories" aria-label="Categorias"><CategoryLinks /></nav>
            <nav className="drawer-account" aria-label="Conta">
              {user ? <><p>{user.name}</p><AccountLinks /></> : <Link to="/entrar">Entrar ou criar conta</Link>}
            </nav>
          </div>
        )}
      </dialog>
    </div>
  );
}

const PATHS: Record<string, ReactNode> = {
  menu: <path d="M3 7h18M3 12h18M3 17h18" />,
  search: <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m15.5 15.5 5 5" /></>,
  person: <><circle cx="12" cy="8" r="4" /><path d="M4.5 20.5c.8-4 3.8-6 7.5-6s6.7 2 7.5 6" /></>,
  bag: <><path d="M5 8h14l1 13H4Z" /><path d="M8.5 10.5V7a3.5 3.5 0 0 1 7 0v3.5" /></>,
  chevron: <path d="m8 10 4 4 4-4" />,
};
const Icon = ({ name }: { name: string }) => (
  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{PATHS[name]}</svg>
);
