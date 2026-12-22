import React, { useEffect, useRef, useState } from 'react';
import { Move, RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import {
  DEFAULT_SECTION_LAYOUT,
  SectionBoxLayout,
  getSectionLayout,
  resetSectionLayout,
  saveSectionLayout,
} from '../services/layoutService';

interface ResizableSectionProps {
  layoutId: string;
  label?: string;
  className?: string;
  children: React.ReactNode;
}

type DragEdge = 'top' | 'right' | 'bottom' | 'left' | 'bottom-height' | null;

export const ResizableSection: React.FC<ResizableSectionProps> = ({
  layoutId,
  label,
  className = '',
  children,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState<SectionBoxLayout>(() => getSectionLayout(layoutId));
  const [activeEdge, setActiveEdge] = useState<DragEdge>(null);
  const [liveBadge, setLiveBadge] = useState<string | null>(null);
  const [showEditor, setShowEditor] = useState(false);

  useEffect(() => {
    const onUpdated = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (detail?.id === layoutId) {
        setLayout(detail.layout || { ...DEFAULT_SECTION_LAYOUT });
      }
    };
    const onReset = (e: Event) => {
      const prefix = (e as CustomEvent)?.detail?.prefix;
      if (!prefix || layoutId.startsWith(prefix)) {
        setLayout({ ...DEFAULT_SECTION_LAYOUT });
      }
    };
    window.addEventListener('telepluse:layout-updated', onUpdated);
    window.addEventListener('telepluse:layout-reset', onReset);
    return () => {
      window.removeEventListener('telepluse:layout-updated', onUpdated);
      window.removeEventListener('telepluse:layout-reset', onReset);
    };
  }, [layoutId]);

  const updateAndPersist = (next: SectionBoxLayout) => {
    setLayout(next);
    saveSectionLayout(layoutId, next);
  };

  const startEdgeDrag = (edge: Exclude<DragEdge, null>, e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();

    const startX = e.clientX;
    const startY = e.clientY;
    const initial = { ...layout };
    const startHeight = containerRef.current?.getBoundingClientRect().height || 360;
    const shiftMode = e.shiftKey;

    setActiveEdge(edge);

    let latest = initial;

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;

      if (edge === 'top') {
        const nextVal = Math.max(0, Math.min(160, Math.round(initial.marginTop + dy)));
        latest = { ...latest, marginTop: nextVal };
        setLiveBadge(`Top Margin: ${nextVal}px`);
      } else if (edge === 'left') {
        const nextVal = Math.max(0, Math.min(160, Math.round(initial.marginLeft + dx)));
        latest = { ...latest, marginLeft: nextVal };
        setLiveBadge(`Left Margin: ${nextVal}px`);
      } else if (edge === 'right') {
        const nextVal = Math.max(0, Math.min(160, Math.round(initial.marginRight - dx)));
        latest = { ...latest, marginRight: nextVal };
        setLiveBadge(`Right Margin: ${nextVal}px`);
      } else if (edge === 'bottom' || edge === 'bottom-height') {
        if (edge === 'bottom' && shiftMode) {
          const nextVal = Math.max(0, Math.min(160, Math.round(initial.marginBottom + dy)));
          latest = { ...latest, marginBottom: nextVal };
          setLiveBadge(`Bottom Margin: ${nextVal}px`);
        } else {
          const nextH = Math.max(140, Math.min(1400, Math.round(startHeight + dy)));
          latest = { ...latest, heightPx: nextH };
          setLiveBadge(`Height: ${nextH}px`);
        }
      }

      setLayout(latest);
    };

    const onUp = () => {
      setActiveEdge(null);
      setLiveBadge(null);
      saveSectionLayout(layoutId, latest);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleReset = () => {
    setLayout({ ...DEFAULT_SECTION_LAYOUT });
    resetSectionLayout(layoutId);
    setShowEditor(false);
  };

  const hasCustom =
    layout.marginTop > 0 ||
    layout.marginRight > 0 ||
    layout.marginBottom > 0 ||
    layout.marginLeft > 0 ||
    layout.heightPx !== undefined;

  return (
    <div
      ref={containerRef}
      data-tp-resizable="true"
      data-tp-layout-id={layoutId}
      style={{
        marginTop: layout.marginTop ? `${layout.marginTop}px` : undefined,
        marginRight: layout.marginRight ? `${layout.marginRight}px` : undefined,
        marginBottom: layout.marginBottom ? `${layout.marginBottom}px` : undefined,
        marginLeft: layout.marginLeft ? `${layout.marginLeft}px` : undefined,
        minHeight: layout.heightPx ? `${layout.heightPx}px` : undefined,
      }}
      className={`tp-resizable-section group/rs relative ${
        activeEdge ? 'ring-2 ring-sky-500/70 rounded-2xl' : ''
      } ${className}`}
    >
      {children}

      {/* Top Margin Drag Handle (vertical arrow ↑↓) */}
      <div
        role="separator"
        aria-orientation="horizontal"
        onPointerDown={(e) => startEdgeDrag('top', e)}
        onDoubleClick={() => updateAndPersist({ ...layout, marginTop: 0 })}
        title="Drag up/down to adjust TOP margin · Double-click to reset"
        className={`tp-edge-handle absolute -top-1.5 left-6 right-6 h-3 cursor-ns-resize flex items-center justify-center z-20 transition-opacity ${
          activeEdge === 'top' ? 'opacity-100' : 'opacity-0 group-hover/rs:opacity-100'
        }`}
      >
        <span className="h-1.5 w-14 rounded-full bg-sky-500/80 hover:bg-sky-400 shadow-sm" />
      </div>

      {/* Bottom Height / Margin Drag Handle (hold Shift for bottom margin) */}
      <div
        role="separator"
        aria-orientation="horizontal"
        onPointerDown={(e) => startEdgeDrag('bottom', e)}
        onDoubleClick={() => updateAndPersist({ ...layout, heightPx: undefined, marginBottom: 0 })}
        title="Drag up/down to resize HEIGHT (hold Shift for bottom margin) · Double-click to reset"
        className={`tp-edge-handle absolute -bottom-1.5 left-6 right-6 h-3 cursor-ns-resize flex items-center justify-center z-20 transition-opacity ${
          activeEdge === 'bottom' || activeEdge === 'bottom-height'
            ? 'opacity-100'
            : 'opacity-0 group-hover/rs:opacity-100'
        }`}
      >
        <span className="h-1.5 w-14 rounded-full bg-sky-500/80 hover:bg-sky-400 shadow-sm" />
      </div>

      {/* Left Margin Drag Handle (horizontal arrow ←→) */}
      <div
        role="separator"
        aria-orientation="vertical"
        onPointerDown={(e) => startEdgeDrag('left', e)}
        onDoubleClick={() => updateAndPersist({ ...layout, marginLeft: 0 })}
        title="Drag left/right to adjust LEFT margin · Double-click to reset"
        className={`tp-edge-handle absolute top-6 bottom-6 -left-1.5 w-3 cursor-ew-resize flex items-center justify-center z-20 transition-opacity ${
          activeEdge === 'left' ? 'opacity-100' : 'opacity-0 group-hover/rs:opacity-100'
        }`}
      >
        <span className="w-1.5 h-12 rounded-full bg-sky-500/80 hover:bg-sky-400 shadow-sm" />
      </div>

      {/* Right Margin Drag Handle (horizontal arrow ←→) */}
      <div
        role="separator"
        aria-orientation="vertical"
        onPointerDown={(e) => startEdgeDrag('right', e)}
        onDoubleClick={() => updateAndPersist({ ...layout, marginRight: 0 })}
        title="Drag left/right to adjust RIGHT margin · Double-click to reset"
        className={`tp-edge-handle absolute top-6 bottom-6 -right-1.5 w-3 cursor-ew-resize flex items-center justify-center z-20 transition-opacity ${
          activeEdge === 'right' ? 'opacity-100' : 'opacity-0 group-hover/rs:opacity-100'
        }`}
      >
        <span className="w-1.5 h-12 rounded-full bg-sky-500/80 hover:bg-sky-400 shadow-sm" />
      </div>

      {/* Quick Margin & Size Popover Trigger */}
      <button
        type="button"
        onClick={() => setShowEditor((s) => !s)}
        title={`Adjust size & margins for ${label || 'this section'}`}
        className={`tp-edge-handle absolute -top-2.5 right-2 z-30 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-semibold border shadow-sm transition-opacity ${
          showEditor || hasCustom
            ? 'opacity-100 bg-sky-600 text-white border-sky-500'
            : 'opacity-0 group-hover/rs:opacity-100 bg-neutral-900/90 text-neutral-200 border-neutral-700 hover:border-sky-500'
        }`}
      >
        <SlidersHorizontal className="w-2.5 h-2.5" />
        <span>Margins</span>
      </button>

      {/* Live Drag Readout Badge */}
      {liveBadge && (
        <div className="pointer-events-none absolute top-2 left-1/2 -translate-x-1/2 z-40 px-2.5 py-1 rounded-full bg-sky-600 text-white text-[10px] font-mono font-bold shadow-lg whitespace-nowrap">
          {liveBadge}
        </div>
      )}

      {/* Exact Margin & Height Mini-Editor Popover */}
      {showEditor && (
        <div className="tp-no-margin absolute top-4 right-2 z-50 w-64 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 shadow-2xl p-3 space-y-2.5 text-xs">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 font-bold text-neutral-900 dark:text-white truncate">
              <Move className="w-3.5 h-3.5 text-sky-500 shrink-0" />
              <span className="truncate">{label || 'Section Layout'}</span>
            </div>
            <button
              type="button"
              onClick={() => setShowEditor(false)}
              className="p-0.5 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-400"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2">
            {(
              [
                { key: 'marginTop', title: 'Top (px)' },
                { key: 'marginBottom', title: 'Bottom (px)' },
                { key: 'marginLeft', title: 'Left (px)' },
                { key: 'marginRight', title: 'Right (px)' },
              ] as const
            ).map(({ key, title }) => (
              <label key={key} className="space-y-0.5">
                <span className="text-[10px] text-neutral-500">{title}</span>
                <input
                  type="number"
                  min={0}
                  max={160}
                  value={layout[key]}
                  onChange={(e) =>
                    updateAndPersist({
                      ...layout,
                      [key]: Math.max(0, Math.min(160, Math.round(Number(e.target.value) || 0))),
                    })
                  }
                  className="w-full px-2 py-1 rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 text-xs font-mono text-neutral-900 dark:text-white"
                />
              </label>
            ))}
          </div>

          <label className="block space-y-0.5">
            <div className="flex justify-between text-[10px] text-neutral-500">
              <span>Min Height (px)</span>
              <span>{layout.heightPx ? `${layout.heightPx}px` : 'Auto'}</span>
            </div>
            <input
              type="range"
              min={140}
              max={1100}
              step={10}
              value={layout.heightPx ?? 360}
              onChange={(e) =>
                updateAndPersist({
                  ...layout,
                  heightPx: Number(e.target.value),
                })
              }
              className="w-full accent-sky-500"
            />
          </label>

          <div className="flex items-center justify-between pt-1 border-t border-neutral-200 dark:border-neutral-800">
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-500 hover:text-rose-400"
            >
              <RotateCcw className="w-3 h-3" />
              Reset
            </button>
            <button
              type="button"
              onClick={() => setShowEditor(false)}
              className="px-2.5 py-1 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-semibold"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
