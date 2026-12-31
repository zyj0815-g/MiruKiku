import { createContext, useContext, useEffect, useState } from 'react';
import { api } from '../api/bridge';

export type Identity = { workCode?: string | null; id?: number };
export function favoriteKey(work: Identity) {
  return work.workCode?.trim().toUpperCase() || 'local:' + work.id;
}
export const Favorites = createContext({
  keys: new Set<string>(),
  save: async (_works: Identity[], _favorite: boolean) => false,
});

export function useFavoriteState({
  refresh,
  notify,
}: {
  refresh: () => void;
  notify: (text: string, kind: 'error' | 'success') => void;
}) {
  const [keys, setKeys] = useState(new Set<string>());
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let live = true;
    api
      .favoriteKeys()
      .then((list) => {
        if (live) {
          setKeys(new Set(list));
          setReady(true);
        }
      })
      .catch((e) => {
        if (live) notify(String(e), 'error');
      });
    return () => {
      live = false;
    };
  }, [notify]);
  async function save(works: Identity[], favorite: boolean) {
    if (!ready) {
      notify('喜爱列表尚未加载，请稍后重试', 'error');
      return false;
    }
    const ids = works.map(favoriteKey);
    try {
      await api.setFavorites(ids, favorite);
      setKeys((prev) => {
        const next = new Set(prev);
        ids.forEach((k) => (favorite ? next.add(k) : next.delete(k)));
        return next;
      });
      notify(favorite ? '已加入我的喜爱' : '已取消喜爱', 'success');
      refresh();
      return true;
    } catch (e) {
      notify(String(e), 'error');
      return false;
    }
  }
  return { keys, save };
}

export const useFavorites = () => useContext(Favorites);

const defaults = {
  density: 'standard',
  dock: 'fixed',
  showCode: false,
  oled: false,
  captions: 'immersive',
  size: 28,
  spacing: 'normal',
  align: 'left',
};
export type Appearance = typeof defaults;
export function loadAppearance(): Appearance {
  try {
    const saved = JSON.parse(
      localStorage.getItem('mirukiku.appearance') || '{}',
    );
    return { ...defaults, ...saved };
  } catch {
    return defaults;
  }
}
export const AppearanceContext = createContext({
  options: defaults,
  change: (_patch: Partial<Appearance>, _preview = false) => {},
});
export const useAppearance = () => useContext(AppearanceContext);
