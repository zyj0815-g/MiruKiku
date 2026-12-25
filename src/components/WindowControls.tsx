import { getCurrentWindow } from '@tauri-apps/api/window';
import { useEffect, useState } from 'react';
import { isTauriRuntime } from '../api/bridge';

export interface WindowControlsProps {
  darkOverlay?: boolean;
}

export function WindowControls({ darkOverlay = false }: WindowControlsProps) {
  const isTauri = isTauriRuntime();
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!isTauri) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    const win = getCurrentWindow();

    const syncMaximized = () => {
      win
        .isMaximized()
        .then((next) => {
          if (!disposed) setMaximized(next);
        })
        .catch(() => {});
    };

    syncMaximized();
    win
      .onResized(() => {
        syncMaximized();
      })
      .then((fn) => {
        if (disposed) {
          fn();
        } else {
          unlisten = fn;
        }
      })
      .catch(() => {});

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [isTauri]);

  if (!isTauri) return null;

  const win = getCurrentWindow();

  return (
    <>
      <div
        className="window-drag-strip"
        data-tauri-drag-region
        aria-hidden="true"
      />
      <div
        className={`window-controls ${darkOverlay ? 'on-dark' : ''}`}
        role="group"
        aria-label="窗口控制"
      >
        <button
          type="button"
          className="window-control-btn"
          title="最小化"
          aria-label="最小化"
          onClick={() => void win.minimize()}
        >
          <svg
            width="10"
            height="10"
            viewBox="0 0 10 10"
            fill="none"
            stroke="currentColor"
            strokeWidth="1"
            shapeRendering="crispEdges"
            aria-hidden="true"
          >
            <line x1="0" y1="5" x2="10" y2="5" />
          </svg>
        </button>

        <button
          type="button"
          className="window-control-btn"
          title={maximized ? '向下还原' : '最大化'}
          aria-label={maximized ? '向下还原' : '最大化'}
          onClick={() => void win.toggleMaximize()}
        >
          {maximized ? (
            <svg
              width="10"
              height="10"
              viewBox="0 0 10 10"
              fill="none"
              stroke="currentColor"
              strokeWidth="1"
              shapeRendering="crispEdges"
              aria-hidden="true"
            >
              <path d="M2.5 2.5V0.5H9.5V7.5H7.5" />
              <rect x="0.5" y="2.5" width="7" height="7" />
            </svg>
          ) : (
            <svg
              width="10"
              height="10"
              viewBox="0 0 10 10"
              fill="none"
              stroke="currentColor"
              strokeWidth="1"
              shapeRendering="crispEdges"
              aria-hidden="true"
            >
              <rect x="0.5" y="0.5" width="9" height="9" />
            </svg>
          )}
        </button>

        <button
          type="button"
          className="window-control-btn close"
          title="关闭"
          aria-label="关闭"
          onClick={() => void win.close()}
        >
          <svg
            width="10"
            height="10"
            viewBox="0 0 10 10"
            fill="none"
            stroke="currentColor"
            strokeWidth="1"
            strokeLinecap="square"
            aria-hidden="true"
          >
            <path d="M0.5 0.5L9.5 9.5M9.5 0.5L0.5 9.5" />
          </svg>
        </button>
      </div>
    </>
  );
}
