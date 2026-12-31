import { useState } from 'react';
import { flushSync } from 'react-dom';
import { useNavigate } from 'react-router';
import { useAccount } from './account';
import { api } from './api';

export function SignOut() {
  const { setUser } = useAccount();
  const navigate = useNavigate();
  const [failed, setFailed] = useState(false);
  async function signOut() {
    setFailed(false);
    try {
      await api.logout();
      // As páginas da conta já mandam o visitante ao login, com a volta marcada. Isso precisa terminar
      // antes, para prevalecer o login simples: quem entrar depois pode ser outra pessoa.
      flushSync(() => setUser(null));
      await navigate('/entrar', { replace: location.pathname === '/entrar' });
    } catch {
      setFailed(true);
    }
  }
  return (
    <div className="sign-out">
      <button onClick={signOut}>Sair</button>
      {failed && <p role="alert" className="field-error">Não foi possível sair. Tente de novo.</p>}
    </div>
  );
}
