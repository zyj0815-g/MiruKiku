import { useCallback, useState } from 'react';

export function usePagination(queryKey: string, limit: number) {
  const [position, setPosition] = useState({ queryKey, offset: 0 });
  // Reset before issuing a request, including when filters change on a later page.
  if (position.queryKey !== queryKey) setPosition({ queryKey, offset: 0 });
  const offset = position.queryKey === queryKey ? position.offset : 0;
  const go = useCallback(
    (next: number) => {
      setPosition({ queryKey, offset: Math.max(0, next) });
    },
    [queryKey],
  );
  const clamp = useCallback(
    (total: number) => {
      if (offset > 0 && offset >= total)
        go((Math.ceil(total / limit) - 1) * limit);
    },
    [go, offset, limit],
  );
  return { limit, offset, go, clamp };
}
