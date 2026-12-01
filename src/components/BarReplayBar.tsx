import React, { useEffect } from 'react';
import {
  FastForward,
  Pause,
  Play,
  Scissors,
  SkipForward,
  X,
} from 'lucide-react';
import { useWorkspaceStore } from '../store/useWorkspaceStore';
import { formatPrice } from '../engine/symbols';

const SPEED_STOPS = [0.5, 1, 2, 3, 5, 10];

function formatReplayDate(sec: number | null, tf: string): string {
  if (!sec || !Number.isFinite(sec)) return 'Select a candle on chart';
  const d = new Date(sec * 1000);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const datePart = `${months[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
  if (tf === '1D' || tf === '1W') return datePart;
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${datePart} ${hh}:${mm} UTC`;
}

export const BarReplayBar: React.FC = () => {
  const replay = useWorkspaceStore((s) => s.replay);
  const charts = useWorkspaceStore((s) => s.charts);
  const activeChartId = useWorkspaceStore((s) => s.activeChartId);
  const setReplaySelecting = useWorkspaceStore((s) => s.setReplaySelecting);
  const setReplayPlaying = useWorkspaceStore((s) => s.setReplayPlaying);
  const setReplaySpeed = useWorkspaceStore((s) => s.setReplaySpeed);
  const stepReplayForward = useWorkspaceStore((s) => s.stepReplayForward);
  const jumpReplayToLive = useWorkspaceStore((s) => s.jumpReplayToLive);
  const exitBarReplay = useWorkspaceStore((s) => s.exitBarReplay);

  const replayPane =
    charts.find((c) => c.id === (replay.chartId ?? activeChartId)) ?? charts[0];

  // Keyboard shortcuts while Bar Replay is open: Shift+Right -> step +1 bar; Shift+Space -> Play/Pause
  useEffect(() => {
    if (!replay.active) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (e.shiftKey && e.key === 'ArrowRight' && replay.cutTime !== null) {
        e.preventDefault();
        stepReplayForward();
      } else if (e.shiftKey && e.code === 'Space' && replay.cutTime !== null) {
        e.preventDefault();
        setReplayPlaying(!replay.playing);
      } else if (e.key === 'Escape' && replay.selectingBar && replay.cutTime !== null) {
        e.preventDefault();
        setReplaySelecting(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [replay.active, replay.cutTime, replay.playing, replay.selectingBar, stepReplayForward, setReplayPlaying, setReplaySelecting]);

  if (!replay.active) return null;

  const hasCut = replay.cutTime !== null;
  const atEnd = hasCut && replay.totalBars > 0 && replay.currentIndex >= replay.totalBars - 1;
  const speedIdx = Math.max(
    0,
    SPEED_STOPS.reduce((best, s, idx) => (Math.abs(s - replay.speed) < Math.abs(SPEED_STOPS[best] - replay.speed) ? idx : best), 0)
  );

  return (
    <div className="h-10 shrink-0 flex items-center justify-between gap-2 px-3 border-t border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#11161F]/95 backdrop-blur-sm text-xs select-none z-20">
      {/* Left: Select Bar scissor toggle + current replay timestamp */}
      <div className="flex items-center gap-2 min-w-0">
        <button
          onClick={() => setReplaySelecting(!replay.selectingBar)}
          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md font-medium transition-colors whitespace-nowrap shrink-0 border ${
            replay.selectingBar
              ? 'border-blue-500 bg-blue-600 text-white shadow-sm'
              : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#161C27] text-slate-700 dark:text-slate-200 hover:border-blue-500/50 hover:text-blue-600 dark:hover:text-blue-400'
          }`}
          title="Click any candle on the chart to set the Bar Replay starting point"
        >
          <Scissors className="w-3.5 h-3.5 shrink-0" />
          <span>{replay.selectingBar ? 'Click a candle…' : 'Select bar'}</span>
        </button>

        <div className="hidden md:flex items-center gap-2 text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
          <span className="truncate">{formatReplayDate(replay.cutTime, replayPane.timeframe)}</span>
          {hasCut && replay.currentPrice !== null && (
            <span className="text-slate-700 dark:text-slate-200 font-semibold shrink-0">
              {formatPrice(replay.currentPrice, replayPane.symbol)}
            </span>
          )}
        </div>
      </div>

      {/* Center: Play / Pause, Step +1, Speed Slider, Speed & TF Badge, Jump to Live */}
      <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
        <button
          onClick={() => setReplayPlaying(!replay.playing)}
          disabled={!hasCut || atEnd}
          className={`p-1.5 rounded-md transition-colors ${
            replay.playing
              ? 'bg-blue-600 text-white hover:bg-blue-500'
              : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 disabled:opacity-35 disabled:pointer-events-none'
          }`}
          title={replay.playing ? 'Pause replay (Shift+Space)' : 'Play replay (Shift+Space)'}
          aria-label={replay.playing ? 'Pause replay' : 'Play replay'}
        >
          {replay.playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
        </button>

        <button
          onClick={stepReplayForward}
          disabled={!hasCut || atEnd}
          className="p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 disabled:opacity-35 disabled:pointer-events-none transition-colors"
          title="Step forward 1 bar (Shift+→)"
          aria-label="Step forward 1 bar"
        >
          <SkipForward className="w-4 h-4" />
        </button>

        <div className="flex items-center gap-2 px-1">
          <input
            type="range"
            min={0}
            max={SPEED_STOPS.length - 1}
            step={1}
            value={speedIdx}
            onChange={(e) => setReplaySpeed(SPEED_STOPS[Number(e.target.value)] ?? 1)}
            className="w-20 sm:w-28 h-1 accent-blue-600 cursor-pointer"
            title={`Replay speed: ${replay.speed}x bars/sec`}
            aria-label="Replay speed"
          />
          <span className="font-mono text-[11px] font-semibold text-slate-700 dark:text-slate-200 w-7 text-right">
            {replay.speed}x
          </span>
        </div>

        <span className="hidden sm:inline-block px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[10px] font-semibold text-slate-600 dark:text-slate-300">
          {replayPane.timeframe}
        </span>

        {hasCut && replay.totalBars > 0 && (
          <span className="hidden lg:inline-block font-mono text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
            {replay.currentIndex + 1} / {replay.totalBars}
          </span>
        )}

        <button
          onClick={jumpReplayToLive}
          disabled={!hasCut || atEnd}
          className="p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 disabled:opacity-35 disabled:pointer-events-none transition-colors"
          title="Jump to latest bar"
          aria-label="Jump to latest bar"
        >
          <FastForward className="w-4 h-4" />
        </button>
      </div>

      {/* Right: Exit Bar Replay */}
      <div className="flex items-center shrink-0">
        <button
          onClick={exitBarReplay}
          className="flex items-center gap-1 px-2 py-1 rounded-md hover:bg-rose-500/10 text-slate-500 hover:text-rose-500 transition-colors"
          title="Exit Bar Replay and return to live chart"
          aria-label="Exit Bar Replay"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
