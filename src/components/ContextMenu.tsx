import { Check, ChevronRight } from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';

export type ContextMenuItem =
  | {
      type?: 'item';
      id: string;
      label: string;
      icon?: ReactNode;
      shortcut?: string;
      checked?: boolean;
      danger?: boolean;
      disabled?: boolean;
      onSelect?: () => void;
      submenu?: ContextMenuItem[];
    }
  | {
      type: 'separator';
      id: string;
    };

interface OpenMenuState {
  x: number;
  y: number;
  items: ContextMenuItem[];
}

interface ContextMenuContextValue {
  openMenu: (e: ReactMouseEvent | MouseEvent, items: ContextMenuItem[]) => void;
  closeMenu: () => void;
}

const ContextMenuContext = createContext<ContextMenuContextValue | null>(null);

function isEditableOrTextSelection(target: EventTarget | null): boolean {
  if (target instanceof HTMLElement) {
    if (
      target.closest(
        'input, textarea, select, [contenteditable="true"], [contenteditable=""]',
      )
    ) {
      return true;
    }
  }
  const sel = window.getSelection();
  return Boolean(sel && sel.toString().trim().length > 0);
}

function MenuList({
  items,
  onClose,
  isSubmenu = false,
}: {
  items: ContextMenuItem[];
  onClose: () => void;
  isSubmenu?: boolean;
}) {
  const [openSubId, setOpenSubId] = useState<string | null>(null);

  return (
    <div
      className={isSubmenu ? 'ctx-submenu' : 'ctx-menu-inner'}
      role="menu"
    >
      {items.map((item) => {
        if (item.type === 'separator') {
          return <div key={item.id} className="ctx-sep" role="separator" />;
        }

        const hasSub = Boolean(item.submenu && item.submenu.length > 0);
        if (hasSub) {
          const isOpen = openSubId === item.id;
          return (
            <div
              key={item.id}
              className="ctx-submenu-wrap"
              onMouseEnter={() => setOpenSubId(item.id)}
              onMouseLeave={() => setOpenSubId((cur) => (cur === item.id ? null : cur))}
            >
              <button
                type="button"
                role="menuitem"
                aria-haspopup="menu"
                aria-expanded={isOpen}
                className={`ctx-item ${isOpen ? 'active' : ''}`}
                disabled={item.disabled}
                onClick={(e) => {
                  e.stopPropagation();
                  setOpenSubId((cur) => (cur === item.id ? null : item.id));
                }}
              >
                <span className="ctx-item-icon">{item.icon}</span>
                <span className="ctx-item-label">{item.label}</span>
                <ChevronRight size={13} className="ctx-item-arrow" />
              </button>
              {isOpen && item.submenu && (
                <MenuList items={item.submenu} onClose={onClose} isSubmenu />
              )}
            </div>
          );
        }

        return (
          <button
            key={item.id}
            type="button"
            role="menuitem"
            className={`ctx-item ${item.danger ? 'danger' : ''}`}
            disabled={item.disabled}
            onClick={(e) => {
              e.stopPropagation();
              if (item.disabled) return;
              onClose();
              item.onSelect?.();
            }}
          >
            <span className="ctx-item-icon">
              {item.checked ? <Check size={13} /> : item.icon}
            </span>
            <span className="ctx-item-label">{item.label}</span>
            {item.shortcut && (
              <span className="ctx-shortcut">{item.shortcut}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function ContextMenuProvider({ children }: { children: ReactNode }) {
  const [menu, setMenu] = useState<OpenMenuState | null>(null);
  const [coords, setCoords] = useState<{ left: number; top: number }>({
    left: 0,
    top: 0,
  });
  const menuRef = useRef<HTMLDivElement | null>(null);

  const closeMenu = useCallback(() => {
    setMenu(null);
  }, []);

  const openMenu = useCallback(
    (e: ReactMouseEvent | MouseEvent, items: ContextMenuItem[]) => {
      e.preventDefault();
      e.stopPropagation();
      if (items.length === 0) {
        setMenu(null);
        return;
      }
      setCoords({ left: e.clientX, top: e.clientY });
      const bounds = e.currentTarget instanceof HTMLElement ? e.currentTarget.getBoundingClientRect() : null;
      const keyboard = e.detail === 0 && !e.clientX && !e.clientY && bounds;
      setMenu({ x: keyboard ? bounds.left : e.clientX, y: keyboard ? bounds.bottom : e.clientY, items });
    },
    [],
  );

  // Suppress browser default right-click menu except on inputs / text selection
  useEffect(() => {
    const onGlobalContextMenu = (e: MouseEvent) => {
      if (e.defaultPrevented) return;
      if (isEditableOrTextSelection(e.target)) return;
      e.preventDefault();
      setMenu(null);
    };
    document.addEventListener('contextmenu', onGlobalContextMenu);
    return () => document.removeEventListener('contextmenu', onGlobalContextMenu);
  }, []);

  // Clamp position inside viewport after render
  useLayoutEffect(() => {
    if (!menu || !menuRef.current) return;
    const rect = menuRef.current.getBoundingClientRect();
    const pad = 10;
    const maxLeft = Math.max(pad, window.innerWidth - rect.width - pad);
    const maxTop = Math.max(pad, window.innerHeight - rect.height - pad);
    const nextLeft = Math.min(Math.max(pad, menu.x), maxLeft);
    const nextTop = Math.min(Math.max(pad, menu.y), maxTop);
    setCoords({ left: nextLeft, top: nextTop });
  }, [menu]);

  // Dismiss on outside click, Escape, scroll, or resize
  useEffect(() => {
    if (!menu) return;
    const onMouseDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenu(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenu(null);
      }
    };
    const onDismiss = () => setMenu(null);
    window.addEventListener('mousedown', onMouseDown, true);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', onDismiss, true);
    window.addEventListener('resize', onDismiss);
    return () => {
      window.removeEventListener('mousedown', onMouseDown, true);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', onDismiss, true);
      window.removeEventListener('resize', onDismiss);
    };
  }, [menu]);

  return (
    <ContextMenuContext.Provider value={{ openMenu, closeMenu }}>
      {children}
      {menu &&
        createPortal(
          <div
            ref={menuRef}
            className="ctx-menu"
            style={{ left: `${coords.left}px`, top: `${coords.top}px` }}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
          >
            <MenuList items={menu.items} onClose={closeMenu} />
          </div>,
          document.body,
        )}
    </ContextMenuContext.Provider>
  );
}

export function useContextMenu() {
  const ctx = useContext(ContextMenuContext);
  if (!ctx) {
    throw new Error('useContextMenu must be used within ContextMenuProvider');
  }
  return ctx;
}
