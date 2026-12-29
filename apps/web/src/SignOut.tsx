import { useState } from 'react';
import { useAccount } from './account';
import { api } from './api';

/** Fica no topo da loja; no celular, onde falta espaço, na página de pedidos. */
export function SignOut({ className }: { className: string }) {
  const { setUser } = useAccount();
  const [failed, setFailed] = useState(false);
  async function signOut() {
    setFailed(false);
    try {
      await api.logout();
      setUser(null);
    } catch {
      setFailed(true);
    }
  }
  return (
    <div className={`sign-out ${className}`}>
      <button onClick={signOut}>Sair</button>
      {failed && <p role="alert" className="field-error">Não foi possível sair. Tente de novo.</p>}
    </div>
  );
}
