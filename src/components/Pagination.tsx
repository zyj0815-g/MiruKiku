import type { usePagination } from '../hooks/usePagination';

export function Pagination({
  page,
  total,
}: {
  page: ReturnType<typeof usePagination>;
  total: number;
}) {
  const { limit, offset, go } = page;
  if (total <= limit) return null;
  const jump = (button: HTMLButtonElement, next: number) => {
    const container = button.closest('.content-scroll');
    if (container) container.scrollTop = 0;
    go(next);
  };
  return (
    <nav
      aria-label="作品分页"
      style={{
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        gap: 14,
        padding: 16,
      }}
    >
      <button
        className="btn"
        type="button"
        disabled={offset === 0}
        onClick={(e) => jump(e.currentTarget, offset - limit)}
      >
        上一页
      </button>
      <span aria-live="polite">
        {offset + 1}–{Math.min(total, offset + limit)} / {total}
      </span>
      <button
        className="btn"
        type="button"
        disabled={offset + limit >= total}
        onClick={(e) => jump(e.currentTarget, offset + limit)}
      >
        下一页
      </button>
    </nav>
  );
}
