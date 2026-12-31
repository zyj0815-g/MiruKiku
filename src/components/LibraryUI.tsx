import { useState } from 'react';
import { Heart } from 'lucide-react';
import { favoriteKey, type Identity, useFavorites } from '../hooks/library';

export function FavoriteButton({
  work,
  withText,
  className = '',
}: {
  work: Identity;
  withText?: boolean;
  className?: string;
}) {
  const { keys, save } = useFavorites();
  const [busy, setBusy] = useState(false);
  const liked = keys.has(favoriteKey(work));
  const label = liked ? '取消喜爱' : '加入喜爱';
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={liked}
      className={'like-btn ' + className}
      disabled={busy}
      onClick={(e) => {
        e.stopPropagation();
        setBusy(true);
        void save([work], !liked).finally(() => setBusy(false));
      }}
    >
      <Heart size={17} fill={liked ? 'currentColor' : 'none'} />
      {withText && (liked ? '已喜爱' : '喜爱')}
    </button>
  );
}
