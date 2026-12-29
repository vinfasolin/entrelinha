import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { ShippingOption } from './api';

export interface CartItem {
  variantId: number; slug: string; name: string; size: string; priceCents: number; quantity: number; stock: number;
  illustration: string; color: string;
}
export const MAX_PER_ITEM = 10;

export function addItem(items: CartItem[], item: CartItem): CartItem[] {
  const limit = Math.min(MAX_PER_ITEM, item.stock);
  const current = items.find((i) => i.variantId === item.variantId);
  if (!current) return [...items, { ...item, quantity: Math.min(item.quantity, limit) }];
  return items.map((i) =>
    i === current ? { ...item, quantity: Math.min(i.quantity + item.quantity, limit) } : i,
  );
}
export const total = (items: CartItem[]) => items.reduce((sum, i) => sum + i.priceCents * i.quantity, 0);

const KEY = 'entrelinha:sacola';
function load(): CartItem[] {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

/** O CEP e o tipo de entrega valem para a loja toda: peça, sacola e pagamento. */
interface Delivery { zip: string; service: ShippingOption['service'] }
const DELIVERY_KEY = 'entrelinha:entrega';
function loadDelivery(): Delivery {
  try {
    const { zip, service } = JSON.parse(localStorage.getItem(DELIVERY_KEY) ?? '{}');
    return { zip: /^\d{8}$/.test(zip) ? zip : '', service: service === 'express' ? 'express' : 'economy' };
  } catch {
    return { zip: '', service: 'economy' };
  }
}

interface Cart {
  items: CartItem[];
  add: (item: CartItem) => void;
  setQuantity: (variantId: number, quantity: number) => void;
  clear: () => void;
  delivery: Delivery;
  setDelivery: (change: Partial<Delivery>) => void;
  /** Janela da sacola, aberta por cima da página atual. */
  open: boolean;
  setOpen: (open: boolean) => void;
}
const CartContext = createContext<Cart | null>(null);

export function CartProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState(load);
  useEffect(() => {
    localStorage.setItem(KEY, JSON.stringify(items));
  }, [items]);
  const [delivery, setDelivery] = useState(loadDelivery);
  useEffect(() => {
    localStorage.setItem(DELIVERY_KEY, JSON.stringify(delivery));
  }, [delivery]);
  const [open, setOpen] = useState(false);
  return (
    <CartContext
      value={{
        items,
        add: (item) => setItems((all) => addItem(all, item)),
        setQuantity: (id, quantity) =>
          setItems((all) => all.flatMap((i) => (i.variantId !== id ? [i] : quantity > 0 ? [{ ...i, quantity }] : []))),
        clear: () => setItems([]),
        delivery,
        setDelivery: (change) => setDelivery((current) => ({ ...current, ...change })),
        open,
        setOpen,
      }}
    >
      {children}
    </CartContext>
  );
}
export function useCart() {
  const cart = useContext(CartContext);
  if (!cart) throw new Error('useCart fora do CartProvider');
  return cart;
}
