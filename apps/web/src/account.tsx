import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, type User } from './api';

interface Account {
  /** undefined enquanto a sessão é verificada; null para visitantes. */
  user: User | null | undefined;
  setUser: (user: User | null) => void;
}
const AccountContext = createContext<Account | null>(null);

export function AccountProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>();
  useEffect(() => {
    // Se a verificação falhar, a loja continua utilizável como visitante.
    api.me().then(setUser, () => setUser(null));
  }, []);
  return <AccountContext value={{ user, setUser }}>{children}</AccountContext>;
}
export function useAccount() {
  const account = useContext(AccountContext);
  if (!account) throw new Error('useAccount fora do AccountProvider');
  return account;
}
