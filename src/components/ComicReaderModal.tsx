import {
  ChevronLeft,
  ChevronRight,
  Columns2,
  GalleryThumbnails,
  Maximize2,
  Rows3,
  Square,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api/bridge';
import type { MediaEntry, WorkDetail } from '../types';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export type ReaderSession =
  | {
      mode: 'images';
      work: WorkDetail;
      images: MediaEntry[];
      startIndex: number;
    }
  | {
      mode: 'pdf';
      work: WorkDetail;
      pdfEntry: MediaEntry;
    };

type LayoutMode = 'single' | 'double-rtl' | 'double-ltr' | 'strip';
type FitMode = 'height' | 'width' | 'custom';

interface ComicReaderModalProps {
  session: ReaderSession;
  onClose: () => void;
}

export function ComicReaderModal({ session, onClose }: ComicReaderModalProps) {
  const [layout, setLayout] = useState<LayoutMode>('single');
  const [fitMode, setFitMode] = useState<FitMode>('height');
  const [zoom, setZoom] = useState<number>(100);
  const [coverOffset, setCoverOffset] = useState<boolean>(true);
  const [showThumbs, setShowThumbs] = useState<boolean>(false);

  // Image mode state
  const [pageIdx, setPageIdx] = useState<number>(
    session.mode === 'images' ? session.startIndex : 0,
  );

  // PDF mode state
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [pdfPageCount, setPdfPageCount] = useState<number>(0);
  const [pdfPage, setPdfPage] = useState<number>(
    session.mode === 'pdf'
      ? Math.max(1, Math.round(session.pdfEntry.lastPosition || 1))
      : 1,
  );
  const [pdfLoading, setPdfLoading] = useState<boolean>(
    session.mode === 'pdf',
  );
  const [pdfError, setPdfError] = useState<string | null>(null);
  const pdfCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const totalPages =
    session.mode === 'images' ? session.images.length : pdfPageCount;
  const currentOneBased = session.mode === 'images' ? pageIdx + 1 : pdfPage;

  // Load PDF document via pdfjs-dist (streams straight from Rust media server, even inside ZIP/7z!)
  useEffect(() => {
    if (session.mode !== 'pdf' || !session.pdfEntry.mediaUrl) return;
    let cancelled = false;
    setPdfLoading(true);
    setPdfError(null);

    const loadingTask = pdfjsLib.getDocument({
      url: session.pdfEntry.mediaUrl,
      withCredentials: false,
    });

    loadingTask.promise
      .then((doc) => {
        if (cancelled) {
          void doc.cleanup();
          return;
        }
        setPdfDoc(doc);
        setPdfPageCount(doc.numPages);
        setPdfPage((prev) => Math.min(Math.max(1, prev), doc.numPages));
        setPdfLoading(false);
      })
      .catch((err) => {
        if (!cancelled) {
          setPdfError(err instanceof Error ? err.message : String(err));
          setPdfLoading(false);
        }
      });

    return () => {
      cancelled = true;
      void loadingTask.destroy();
    };
  }, [session]);

  // Render active PDF page onto high-DPI canvas
  useEffect(() => {
    if (session.mode !== 'pdf' || !pdfDoc || !pdfCanvasRef.current) return;
    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;

    pdfDoc.getPage(pdfPage).then((page) => {
      if (cancelled || !pdfCanvasRef.current) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const baseViewport = page.getViewport({ scale: 1 });
      const stageHeight = window.innerHeight - 130;
      const stageWidth = window.innerWidth - 64;

      let cssScale = zoom / 100;
      if (fitMode === 'height') {
        cssScale = Math.min(
          stageHeight / baseViewport.height,
          stageWidth / baseViewport.width,
        );
      } else if (fitMode === 'width') {
        cssScale = stageWidth / baseViewport.width;
      }

      const viewport = page.getViewport({ scale: Math.max(0.3, cssScale) * dpr });
      const canvas = pdfCanvasRef.current;
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      canvas.style.width = `${Math.floor(viewport.width / dpr)}px`;
      canvas.style.height = `${Math.floor(viewport.height / dpr)}px`;

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      renderTask = page.render({ canvasContext: ctx, viewport, canvas });
      renderTask.promise.catch(() => {});
    });

    return () => {
      cancelled = true;
      if (renderTask) renderTask.cancel();
    };
  }, [session.mode, pdfDoc, pdfPage, fitMode, zoom]);

  // Persist reading page progress to SQLite (local library entries only)
  useEffect(() => {
    if (session.work.id <= 0) return;
    if (session.mode === 'pdf') {
      if (pdfPageCount > 0 && session.pdfEntry.id > 0) {
        void api
          .saveMediaProgress(
            session.work.id,
            session.pdfEntry.id,
            pdfPage,
            pdfPage === 1,
          )
          .catch(() => {});
      }
    } else if (session.images[pageIdx] && session.images[pageIdx].id > 0) {
      void api
        .saveMediaProgress(
          session.work.id,
          session.images[pageIdx].id,
          pageIdx + 1,
          pageIdx === session.startIndex,
        )
        .catch(() => {});
    }
  }, [session, pageIdx, pdfPage, pdfPageCount]);

  // Compute visible images for single / double spread
  const visibleImageIndices = useMemo(() => {
    if (session.mode !== 'images') return [];
    const n = session.images.length;
    if (n === 0) return [];
    if (layout === 'single' || layout === 'strip') {
      return [pageIdx];
    }
    // Double page spread with optional cover offset (page 0 alone, then 1+2, 3+4...)
    if (coverOffset && pageIdx === 0) {
      return [0];
    }
    const base =
      coverOffset && pageIdx % 2 === 0 ? Math.max(1, pageIdx - 1) : pageIdx;
    return base + 1 < n ? [base, base + 1] : [base];
  }, [session, pageIdx, layout, coverOffset]);

  const stepSize =
    session.mode === 'images' &&
    (layout === 'double-rtl' || layout === 'double-ltr') &&
    !(coverOffset && pageIdx === 0)
      ? 2
      : 1;

  const goNext = useCallback(() => {
    if (session.mode === 'pdf') {
      setPdfPage((p) => Math.min(pdfPageCount, p + 1));
    } else {
      setPageIdx((i) => {
        if (
          (layout === 'double-rtl' || layout === 'double-ltr') &&
          coverOffset &&
          i === 0
        ) {
          return Math.min(session.images.length - 1, 1);
        }
        return Math.min(session.images.length - 1, i + stepSize);
      });
    }
  }, [session, pdfPageCount, layout, coverOffset, stepSize]);

  const goPrev = useCallback(() => {
    if (session.mode === 'pdf') {
      setPdfPage((p) => Math.max(1, p - 1));
    } else {
      setPageIdx((i) => Math.max(0, i - stepSize));
    }
  }, [session, stepSize]);

  // Keyboard navigation
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowRight' || e.key === ' ') {
        e.preventDefault();
        if (layout === 'double-rtl') goPrev();
        else goNext();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (layout === 'double-rtl') goNext();
        else goPrev();
      } else if (e.key === '+' || e.key === '=') {
        setFitMode('custom');
        setZoom((z) => Math.min(250, z + 15));
      } else if (e.key === '-') {
        setFitMode('custom');
        setZoom((z) => Math.max(40, z - 15));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, goNext, goPrev, layout]);

  const imgStyle: React.CSSProperties =
    fitMode === 'height'
      ? {
          maxHeight: layout === 'strip' ? 'none' : 'calc(100vh - 135px)',
          maxWidth:
            layout === 'double-rtl' || layout === 'double-ltr'
              ? 'calc(50vw - 24px)'
              : 'calc(100vw - 48px)',
          width: layout === 'strip' ? 'min(920px, 92vw)' : 'auto',
          height: 'auto',
        }
      : fitMode === 'width'
        ? {
            width:
              layout === 'double-rtl' || layout === 'double-ltr'
                ? '47vw'
                : 'min(1100px, 94vw)',
            height: 'auto',
          }
        : {
            width: `${zoom}%`,
            maxWidth: 'none',
            height: 'auto',
          };

  return (
    <div className="reader-overlay" role="dialog" aria-label="漫画与PDF阅读器">
      {/* Top Toolbar */}
      <div className="reader-toolbar" data-tauri-drag-region>
        <div
          data-tauri-drag-region
          style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}
        >
          <span className="pill pill-code" data-tauri-drag-region>
            {session.mode === 'pdf' ? 'PDF' : 'COMIC / CG'}
          </span>
          <span
            data-tauri-drag-region
            style={{
              fontWeight: 600,
              fontSize: '13.5px',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {session.mode === 'pdf'
              ? session.pdfEntry.name
              : session.images[pageIdx]?.name || session.work.title}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
          {session.mode === 'images' && (
            <>
              <button
                type="button"
                className={`dock-pill-btn ${layout === 'single' ? 'active' : ''}`}
                title="单页模式"
                onClick={() => setLayout('single')}
              >
                <Square size={12} />
                单页
              </button>
              <button
                type="button"
                className={`dock-pill-btn ${layout === 'double-rtl' ? 'active' : ''}`}
                title="日漫双页对开（从右往左翻页）"
                onClick={() => setLayout('double-rtl')}
              >
                <Columns2 size={12} />
                双页 RTL
              </button>
              <button
                type="button"
                className={`dock-pill-btn ${layout === 'double-ltr' ? 'active' : ''}`}
                title="双页对开（从左往右）"
                onClick={() => setLayout('double-ltr')}
              >
                <Columns2 size={12} />
                双页 LTR
              </button>
              <button
                type="button"
                className={`dock-pill-btn ${layout === 'strip' ? 'active' : ''}`}
                title="条漫纵向滚动"
                onClick={() => setLayout('strip')}
              >
                <Rows3 size={12} />
                长图条漫
              </button>
              {(layout === 'double-rtl' || layout === 'double-ltr') && (
                <button
                  type="button"
                  className={`dock-pill-btn ${coverOffset ? 'amber' : ''}`}
                  title="封面单独一页以对齐对开页"
                  onClick={() => setCoverOffset((v) => !v)}
                >
                  封面单页
                </button>
              )}
            </>
          )}

          <button
            type="button"
            className={`dock-pill-btn ${fitMode === 'height' ? 'active' : ''}`}
            onClick={() => setFitMode('height')}
          >
            <Maximize2 size={12} />
            适应屏高
          </button>
          <button
            type="button"
            className={`dock-pill-btn ${fitMode === 'width' ? 'active' : ''}`}
            onClick={() => setFitMode('width')}
          >
            适应宽度
          </button>
          <button
            type="button"
            className="dock-pill-btn"
            onClick={() => {
              setFitMode('custom');
              setZoom((z) => Math.max(40, z - 15));
            }}
          >
            <ZoomOut size={12} />
          </button>
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: '11.5px', minWidth: '40px', textAlign: 'center' }}>
            {fitMode === 'custom' ? `${zoom}%` : '自动'}
          </span>
          <button
            type="button"
            className="dock-pill-btn"
            onClick={() => {
              setFitMode('custom');
              setZoom((z) => Math.min(250, z + 15));
            }}
          >
            <ZoomIn size={12} />
          </button>

          {session.mode === 'images' && (
            <button
              type="button"
              className={`dock-pill-btn ${showThumbs ? 'active' : ''}`}
              onClick={() => setShowThumbs((v) => !v)}
            >
              <GalleryThumbnails size={13} />
              缩略图
            </button>
          )}

          <button
            id="btn-close-reader"
            type="button"
            className="btn btn-sm"
            onClick={onClose}
          >
            <X size={15} />
            退出阅读
          </button>
        </div>
      </div>

      {/* Main Reader Stage */}
      <div
        className={`reader-stage ${
          session.mode === 'images' && layout === 'strip' ? 'strip' : ''
        }`}
        onClick={(e) => {
          if (session.mode === 'images' && layout === 'strip') return;
          const rect = e.currentTarget.getBoundingClientRect();
          const x = e.clientX - rect.left;
          if (x < rect.width * 0.35) {
            if (layout === 'double-rtl') goNext();
            else goPrev();
          } else if (x > rect.width * 0.65) {
            if (layout === 'double-rtl') goPrev();
            else goNext();
          }
        }}
      >
        {session.mode === 'pdf' ? (
          pdfLoading ? (
            <div style={{ color: 'var(--text-secondary)' }}>正在解析 PDF 文档...</div>
          ) : pdfError ? (
            <div style={{ color: 'var(--danger)' }}>PDF 加载失败：{pdfError}</div>
          ) : (
            <canvas ref={pdfCanvasRef} className="reader-page-img" />
          )
        ) : layout === 'strip' ? (
          session.images.map((img) => (
            <img
              key={img.id}
              src={img.mediaUrl || ''}
              alt={img.name}
              className="reader-page-img"
              style={imgStyle}
              loading="lazy"
            />
          ))
        ) : (
          <div
            className={`reader-spread ${layout === 'double-rtl' ? 'rtl' : ''}`}
          >
            {visibleImageIndices.map((idx) => {
              const img = session.images[idx];
              return (
                <img
                  key={img.id}
                  src={img.mediaUrl || ''}
                  alt={img.name}
                  className="reader-page-img"
                  style={imgStyle}
                />
              );
            })}
          </div>
        )}
      </div>

      {/* Thumbnail Strip */}
      {session.mode === 'images' && showThumbs && (
        <div className="reader-thumbs">
          {session.images.map((img, idx) => (
            <button
              key={img.id}
              type="button"
              className={`reader-thumb-btn ${idx === pageIdx ? 'active' : ''}`}
              onClick={() => setPageIdx(idx)}
            >
              <img src={img.mediaUrl || ''} alt={img.name} loading="lazy" />
            </button>
          ))}
        </div>
      )}

      {/* Bottom Scrubber Footer */}
      {!(session.mode === 'images' && layout === 'strip') && (
        <div className="reader-footer">
          <button
            type="button"
            className="btn btn-sm"
            onClick={layout === 'double-rtl' ? goNext : goPrev}
          >
            <ChevronLeft size={15} />
            {layout === 'double-rtl' ? '下一页' : '上一页'}
          </button>

          <input
            type="range"
            className="range-slider"
            style={{ flex: 1 }}
            min={1}
            max={Math.max(1, totalPages)}
            value={currentOneBased}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (session.mode === 'pdf') setPdfPage(v);
              else setPageIdx(v - 1);
            }}
          />

          <span style={{ fontFamily: 'var(--font-mono)', fontSize: '12.5px', minWidth: '80px', textAlign: 'center' }}>
            {currentOneBased} / {totalPages}
          </span>

          <button
            type="button"
            className="btn btn-sm"
            onClick={layout === 'double-rtl' ? goPrev : goNext}
          >
            {layout === 'double-rtl' ? '上一页' : '下一页'}
            <ChevronRight size={15} />
          </button>
        </div>
      )}
    </div>
  );
}
