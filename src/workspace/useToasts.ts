import { useCallback, useState } from 'react';

interface ToastMessage {
  id: number;
  text: string;
  kind: 'success' | 'error' | 'info';
}

export type Notify = (text: string, kind?: ToastMessage['kind']) => void;

export function useToasts() {
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const pushToast = useCallback<Notify>((text, kind = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev.slice(-3), { id, text, kind }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3800);
  }, []);
  return { toasts, pushToast };
}
