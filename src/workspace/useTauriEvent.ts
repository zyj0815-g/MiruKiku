import { useEffect, useEffectEvent } from 'react';
import { listenTauriEvent } from '../api/bridge';

// A Tauri listener can finish registering after its view has unmounted.
export function useTauriEvent<T>(name: string, handler: (payload: T) => void) {
  const onEvent = useEffectEvent(handler);
  useEffect(() => {
    let disposed = false;
    let unsubscribe: (() => void) | undefined;
    void listenTauriEvent<T>(name, (payload) => {
      if (!disposed) onEvent(payload);
    })
      .then((stop) => {
        if (disposed) stop();
        else unsubscribe = stop;
      })
      .catch((error) => console.error('Failed to subscribe to', name, error));
    return () => {
      disposed = true;
      unsubscribe?.();
    };
  }, [name]);
}
