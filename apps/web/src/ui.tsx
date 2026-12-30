import { useEffect, useState } from 'react';
import { ApiError } from './api';

export function useTitle(title: string) {
  useEffect(() => {
    document.title = `${title} · Entrelinha`;
  }, [title]);
}

const kept = new Map<string, unknown>();
export const forget = () => kept.clear();

/** `keep` mostra na hora o que já foi carregado nesta visita, enquanto confere se mudou. */
export function useLoad<T>(load: () => Promise<T>, key: string, keep = false) {
  const before = () => (keep && kept.has(key) ? { data: kept.get(key) as T } : {});
  const [state, setState] = useState<{ data?: T; error?: ApiError }>(before);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setState(before());
    load().then(
      (data) => {
        if (keep) kept.set(key, data);
        if (active) setState({ data });
      },
      (error) => active && setState({ ...before(), error }),
    );
    return () => {
      active = false;
    };
  }, [key, attempt]);
  return { ...state, retry: () => setAttempt((n) => n + 1) };
}

export const Loading = ({ label }: { label: string }) => (
  <p className="loading" role="status">{label}</p>
);

export const Failure = ({ message, retry }: { message: string; retry?: () => void }) => (
  <div className="notice error" role="alert">
    <p>{message}</p>
    {retry && <button className="button secondary" onClick={retry}>Tentar de novo</button>}
  </div>
);
