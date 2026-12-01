import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronRight,
  Crosshair,
  Eye,
  EyeOff,
  GitFork,
  Lock,
  Magnet,
  Minus,
  Pencil,
  Pin,
  Ruler,
  Shapes,
  Trash2,
  TrendingUp,
  Type,
  Unlock,
} from 'lucide-react';
import { DrawingToolType } from '../types/chart';
import { DRAWING_TOOL_META } from '../engine/drawings';
import { useWorkspaceStore } from '../store/useWorkspaceStore';

interface ToolGroupDef {
  id: 'lines' | 'fib' | 'shapes' | 'measure';
  label: string;
  icon: React.ElementType;
  tools: DrawingToolType[];
}

const TOOL_GROUPS: ToolGroupDef[] = [
  {
    id: 'lines',
    label: 'Trend Lines & Channels',
    icon: TrendingUp,
    tools: ['trendline', 'ray', 'horizontal', 'vertical', 'channel'],
  },
  {
    id: 'fib',
    label: 'Fibonacci, Pitchfork & Gann',
    icon: GitFork,
    tools: ['fibRetracement', 'fibExtension', 'fibFan', 'fibTimeZone', 'pitchfork', 'gannBox'],
  },
  {
    id: 'shapes',
    label: 'Shapes, Brush & Annotations',
    icon: Shapes,
    tools: ['rectangle', 'ellipse', 'triangle', 'arrow', 'brush', 'text'],
  },
  {
    id: 'measure',
    label: 'Positions & Measurement',
    icon: Ruler,
    tools: ['longPosition', 'shortPosition', 'priceRange', 'dateRange', 'measure'],
  },
];

export const DrawingToolbar: React.FC = () => {
  const activeTool = useWorkspaceStore((s) => s.activeTool);
  const magnetMode = useWorkspaceStore((s) => s.magnetMode);
  const stayInDrawingMode = useWorkspaceStore((s) => s.stayInDrawingMode);
  const drawingsHidden = useWorkspaceStore((s) => s.drawingsHidden);
  const drawingsLocked = useWorkspaceStore((s) => s.drawingsLocked);

  const setActiveTool = useWorkspaceStore((s) => s.setActiveTool);
  const toggleMagnet = useWorkspaceStore((s) => s.toggleMagnet);
  const toggleStayInDrawing = useWorkspaceStore((s) => s.toggleStayInDrawing);
  const toggleHideDrawings = useWorkspaceStore((s) => s.toggleHideDrawings);
  const toggleLockDrawings = useWorkspaceStore((s) => s.toggleLockDrawings);
  const clearDrawings = useWorkspaceStore((s) => s.clearDrawings);
  const showToast = useWorkspaceStore((s) => s.showToast);

  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const [lastSelectedByGroup, setLastSelectedByGroup] = useState<Record<string, DrawingToolType>>({
    lines: 'trendline',
    fib: 'fibRetracement',
    shapes: 'rectangle',
    measure: 'longPosition',
  });
  const railRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const close = (e: PointerEvent) => {
      if (railRef.current && !railRef.current.contains(e.target as Node)) {
        setOpenGroup(null);
      }
    };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, []);

  const selectTool = (groupId: string, tool: DrawingToolType) => {
    setLastSelectedByGroup((prev) => ({ ...prev, [groupId]: tool }));
    setActiveTool(tool);
    setOpenGroup(null);
  };

  return (
    <aside
      ref={railRef}
      className="w-11 shrink-0 flex flex-col items-center py-2 gap-1 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11161F] select-none z-20"
      aria-label="Drawing toolbar"
    >
      {/* Crosshair / Select */}
      <button
        onClick={() => setActiveTool('cursor')}
        className={`w-8 h-8 rounded-md flex items-center justify-center transition-colors ${
          activeTool === 'cursor'
            ? 'bg-blue-600 text-white'
            : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
        }`}
        title="Crosshair / Select (Esc)"
      >
        <Crosshair className="w-4 h-4" />
      </button>

      <div className="w-5 h-px bg-slate-200 dark:bg-slate-800 my-1" />

      {/* Tool Groups with Flyout Submenus */}
      {TOOL_GROUPS.map((grp) => {
        const Icon = grp.icon;
        const isActiveGroup = grp.tools.includes(activeTool);
        const currentToolInGroup = lastSelectedByGroup[grp.id];
        const currentMeta = DRAWING_TOOL_META.find((m) => m.id === currentToolInGroup);

        return (
          <div key={grp.id} className="relative">
            <div className="flex items-center">
              <button
                onClick={() => {
                  if (isActiveGroup) {
                    setOpenGroup(openGroup === grp.id ? null : grp.id);
                  } else {
                    setActiveTool(currentToolInGroup);
                  }
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setOpenGroup(grp.id);
                }}
                className={`relative w-8 h-8 rounded-md flex items-center justify-center transition-colors ${
                  isActiveGroup
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
                title={`${currentMeta?.label ?? grp.label} (click arrow for all tools)`}
              >
                <Icon className="w-4 h-4" />
                <span
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpenGroup(openGroup === grp.id ? null : grp.id);
                  }}
                  className="absolute right-0 bottom-0 p-0.5 opacity-60 hover:opacity-100"
                >
                  <ChevronRight className="w-2.5 h-2.5" />
                </span>
              </button>
            </div>

            {openGroup === grp.id && (
              <div className="absolute left-10 top-0 w-52 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#161C27] shadow-xl p-1.5 z-50">
                <div className="px-2 py-1 text-[10px] font-semibold text-slate-400 border-b border-slate-200 dark:border-slate-800 mb-1">
                  {grp.label}
                </div>
                {grp.tools.map((tid) => {
                  const meta = DRAWING_TOOL_META.find((m) => m.id === tid);
                  if (!meta) return null;
                  return (
                    <button
                      key={tid}
                      onClick={() => selectTool(grp.id, tid)}
                      className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded text-xs transition-colors ${
                        activeTool === tid
                          ? 'bg-blue-600 text-white font-medium'
                          : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span>{meta.label}</span>
                      {meta.shortcut && (
                        <span className="font-mono text-[10px] opacity-65">{meta.shortcut}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}

      {/* Quick one-click shortcuts for Horizontal, Brush, Text */}
      <button
        onClick={() => setActiveTool('horizontal')}
        className={`w-8 h-8 rounded-md flex items-center justify-center transition-colors ${
          activeTool === 'horizontal'
            ? 'bg-blue-600 text-white'
            : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
        }`}
        title="Horizontal Line (Alt+H)"
      >
        <Minus className="w-4 h-4" />
      </button>

      <button
        onClick={() => setActiveTool('brush')}
        className={`w-8 h-8 rounded-md flex items-center justify-center transition-colors ${
          activeTool === 'brush'
            ? 'bg-blue-600 text-white'
            : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
        }`}
        title="Freehand Brush"
      >
        <Pencil className="w-4 h-4" />
      </button>

      <button
        onClick={() => setActiveTool('text')}
        className={`w-8 h-8 rounded-md flex items-center justify-center transition-colors ${
          activeTool === 'text'
            ? 'bg-blue-600 text-white'
            : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
        }`}
        title="Text Annotation"
      >
        <Type className="w-4 h-4" />
      </button>

      <div className="w-5 h-px bg-slate-200 dark:bg-slate-800 my-1" />

      {/* Drawing Modifiers */}
      <button
        onClick={toggleMagnet}
        className={`w-8 h-8 rounded-md flex items-center justify-center transition-colors ${
          magnetMode
            ? 'bg-blue-600/15 text-blue-500 ring-1 ring-blue-500/40'
            : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
        }`}
        title="Magnet Mode (snap to candle OHLC)"
      >
        <Magnet className="w-4 h-4" />
      </button>

      <button
        onClick={toggleStayInDrawing}
        className={`w-8 h-8 rounded-md flex items-center justify-center transition-colors ${
          stayInDrawingMode
            ? 'bg-blue-600/15 text-blue-500 ring-1 ring-blue-500/40'
            : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
        }`}
        title="Stay in Drawing Mode"
      >
        <Pin className="w-4 h-4" />
      </button>

      <button
        onClick={toggleLockDrawings}
        className={`w-8 h-8 rounded-md flex items-center justify-center transition-colors ${
          drawingsLocked
            ? 'bg-amber-500/15 text-amber-500'
            : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
        }`}
        title={drawingsLocked ? 'Unlock All Drawings' : 'Lock All Drawings'}
      >
        {drawingsLocked ? <Lock className="w-4 h-4" /> : <Unlock className="w-4 h-4" />}
      </button>

      <button
        onClick={toggleHideDrawings}
        className={`w-8 h-8 rounded-md flex items-center justify-center transition-colors ${
          drawingsHidden
            ? 'bg-slate-200 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
            : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
        }`}
        title={drawingsHidden ? 'Show All Drawings' : 'Hide All Drawings'}
      >
        {drawingsHidden ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
      </button>

      <div className="flex-1" />

      <button
        onClick={() => {
          clearDrawings();
          showToast('Cleared drawings on active chart');
        }}
        className="w-8 h-8 rounded-md flex items-center justify-center text-slate-500 hover:text-rose-500 hover:bg-rose-500/10 transition-colors"
        title="Clear all drawings on active chart"
      >
        <Trash2 className="w-4 h-4" />
      </button>
    </aside>
  );
};
