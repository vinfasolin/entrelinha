import { useEffect, useRef, useState } from 'react';
import { api, ApiError, type Address, type ShippingOption } from './api';
import type { CartItem } from './cart';

/** Busca o endereço assim que o CEP fica completo. A resposta de um CEP já trocado é descartada. */
export function useAddress(zip: string, fill: (address: Address) => void) {
  const [message, setMessage] = useState('');
  const latest = useRef(fill);
  latest.current = fill;
  useEffect(() => {
    if (zip.length !== 8) return setMessage('');
    let active = true;
    setMessage('Buscando o endereço…');
    api.address(zip).then(
      (address) => {
        if (!active) return;
        latest.current(address);
        setMessage(address.street ? 'Endereço encontrado. Confira e informe o número.' : 'Cidade encontrada. Complete o endereço.');
      },
      (error: ApiError) => active && setMessage(error.message),
    );
    return () => {
      active = false;
    };
  }, [zip]);
  return message;
}

export function useQuote(zip: string, items: Pick<CartItem, 'variantId' | 'quantity'>[]) {
  const [state, setState] = useState<{ options?: ShippingOption[]; error?: ApiError }>({});
  const [attempt, setAttempt] = useState(0);
  const bag = items.map((i) => `${i.variantId}:${i.quantity}`).join(',');
  useEffect(() => {
    if (zip.length !== 8 || !bag) return setState({});
    let active = true;
    // Nunca deixa na tela o preço de outro CEP ou de outra quantidade.
    setState({});
    api.quote(zip, bag).then(
      (options) => active && setState({ options }),
      (error) => active && setState({ error }),
    );
    return () => {
      active = false;
    };
  }, [zip, bag, attempt]);
  return { ...state, retry: () => setAttempt((n) => n + 1) };
}
