import { useEffect, useState } from 'react';
import { ApiError } from './api';

export function useTitle(title: string) {
  useEffect(() => {
    document.title = `${title} · Entrelinha`;
  }, [title]);
}

export function useLoad<T>(load: () => Promise<T>, key: string) {
  const [state, setState] = useState<{ data?: T; error?: ApiError }>({});
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setState({});
    load().then(
      (data) => active && setState({ data }),
      (error) => active && setState({ error }),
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
