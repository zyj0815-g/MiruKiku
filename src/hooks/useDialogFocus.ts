import { useEffectEvent, useLayoutEffect, useRef } from 'react';

const focusable =
  'button, input, select, textarea, summary, a[href], [tabindex]';

// A player can remain open underneath settings. Only the top dialog owns Tab and Escape.
export function useDialogFocus<T extends HTMLElement = HTMLDivElement>({
  open = true,
  initial,
  onEscape,
}: { open?: boolean; initial?: string; onEscape?: () => void } = {}) {
  const ref = useRef<T>(null);
  const escape = useEffectEvent((event: KeyboardEvent) => {
    if (!onEscape) return;
    event.preventDefault();
    onEscape();
  });

  useLayoutEffect(() => {
    const panel = ref.current;
    if (!open || !panel) return;
    const previous = document.activeElement;
    const start = initial ? panel.querySelector<HTMLElement>(initial) : panel;
    (start ?? panel).focus({ preventScroll: true });

    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.key !== 'Tab' && event.key !== 'Escape') return;
      const dialogs = document.querySelectorAll(
        '[role="dialog"][aria-modal="true"]:not([aria-hidden="true"])',
      );
      if (dialogs[dialogs.length - 1] !== panel) return;
      if (event.key === 'Escape') {
        escape(event);
        return;
      }
      const items = Array.from(
        panel.querySelectorAll<HTMLElement>(focusable),
      ).filter(
        (node) =>
          node.tabIndex >= 0 &&
          !node.matches(':disabled') &&
          !node.closest('[inert], [aria-hidden="true"]') &&
          (node.checkVisibility?.() ?? true),
      );
      const index = items.indexOf(document.activeElement as HTMLElement);
      if (
        index < 0 ||
        (event.shiftKey ? index === 0 : index === items.length - 1)
      ) {
        event.preventDefault();
        (items[event.shiftKey ? items.length - 1 : 0] ?? panel).focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (
        previous instanceof HTMLElement &&
        previous.isConnected &&
        (panel.contains(document.activeElement) ||
          document.activeElement === document.body)
      ) {
        previous.focus({ preventScroll: true });
      }
    };
  }, [open, initial]);
  return ref;
}
