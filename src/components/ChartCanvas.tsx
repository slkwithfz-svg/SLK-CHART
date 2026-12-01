import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookmarkPlus,
  Copy,
  Eye,
  EyeOff,
  Lock,
  RefreshCw,
  Rewind,
  Settings2,
  SlidersHorizontal,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import {
  ChartPaneConfig,
  DrawingObject,
  DrawingPoint,
  IndicatorOutput,
  OHLCV,
  PaneViewportSnapshot,
  Timeframe,
} from '../types/chart';
import {
  marketDataHub,
  sanitizeBars,
  TIMEFRAME_SECONDS,
  toHeikinAshi,
  VolumeProfileResult,
} from '../engine/dataProviders';
import { quantWorkerClient } from '../engine/quantWorkerClient';
import {
  DRAWING_TOOL_META,
  getRequiredPoints,
  hitTestDrawing,
  renderDrawing,
  ViewportTransform,
} from '../engine/drawings';
import { formatCompactVolume, formatPrice, getSymbolInfo } from '../engine/symbols';
import { chartSyncBus, useWorkspaceStore } from '../store/useWorkspaceStore';

// Shared registries for instant PNG export, Strategy Tester backtesting, AI Quant analysis, and Named Layouts
export const chartCanvasRegistry = new Map<string, HTMLCanvasElement>();
export const chartBarsRegistry = new Map<string, OHLCV[]>();
export const chartViewportRegistry = new Map<string, () => PaneViewportSnapshot>();

interface ChartCanvasProps {
  pane: ChartPaneConfig;
  isActive: boolean;
  onActivate: () => void;
}

const PRICE_AXIS_WIDTH = 72;
const TIME_AXIS_HEIGHT = 26;
const PANE_PAD_TOP = 18;
const PANE_PAD_BOT = 14;
const MIN_MAIN_PANE_H = 110;
const MIN_SUB_PANE_H = 56;
const DIVIDER_HIT_RADIUS = 5;
const MIN_BAR_SPACING = 1.2;
const MAX_BAR_SPACING = 80;
const MOMENTUM_FRICTION = 0.91;
const DEFAULT_RIGHT_OFFSET_BARS = 8;
const MIN_DEFAULT_BAR_SPACING = 8;

const DEFAULT_VISIBLE_BARS_BY_TF: Record<Timeframe, number> = {
  '1m': 150,
  '5m': 150,
  '15m': 120,
  '30m': 120,
  '1h': 100,
  '4h': 100,
  '1D': 80,
  '1W': 60,
};

function getDefaultBarSpacing(tf: Timeframe, chartW: number): number {
  const targetBars = DEFAULT_VISIBLE_BARS_BY_TF[tf] ?? 100;
  const safeW = Math.max(240, chartW);
  const fitted = safeW / (targetBars + DEFAULT_RIGHT_OFFSET_BARS);
  return Math.max(MIN_DEFAULT_BAR_SPACING, Math.min(MAX_BAR_SPACING, fitted));
}

interface SubPaneGeometry {
  output: IndicatorOutput;
  topY: number;
  height: number;
}

interface SubPaneScale {
  topY: number;
  height: number;
  sMin: number;
  sMax: number;
}

function formatAxisTime(sec: number, tf: string, showDate = false): string {
  const d = new Date(sec * 1000);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  if (tf === '1D' || tf === '1W') {
    return `${months[d.getUTCMonth()]} ${d.getUTCDate()}`;
  }
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  if (d.getUTCHours() === 0 && d.getUTCMinutes() === 0) {
    return `${months[d.getUTCMonth()]} ${d.getUTCDate()}`;
  }
  if (showDate) {
    return `${months[d.getUTCMonth()]} ${d.getUTCDate()} ${hh}:${mm}`;
  }
  return `${hh}:${mm}`;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function formatBarCountdown(
  lastBarTimeSec: number,
  tf: keyof typeof TIMEFRAME_SECONDS,
  feedMeta?: { feedDelaySec: number; marketOpen: boolean } | null
): string | null {
  const step = TIMEFRAME_SECONDS[tf];
  if (!step || step > 86400) return null;
  if (feedMeta && !feedMeta.marketOpen) return null;
  const delaySec = feedMeta ? feedMeta.feedDelaySec : 0;
  const feedNowSec = Math.floor(Date.now() / 1000) - delaySec;
  const bucketStart =
    step < 86400 && feedMeta?.marketOpen
      ? Math.max(lastBarTimeSec, Math.floor(feedNowSec / step) * step)
      : lastBarTimeSec;
  let remaining = bucketStart + step - feedNowSec;
  if (remaining <= 0 && remaining >= -15 && (feedMeta?.marketOpen ?? true)) {
    remaining = 0;
  }
  if (remaining < 0 || remaining > step) return null;
  const hrs = Math.floor(remaining / 3600);
  const mins = Math.floor((remaining % 3600) / 60);
  const secs = remaining % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function niceStep(range: number, targetTicks: number): number {
  if (range <= 0 || !Number.isFinite(range)) return 1;
  const rough = range / Math.max(2, targetTicks);
  const mag = Math.pow(10, Math.floor(Math.log10(rough)));
  const norm = rough / mag;
  if (norm < 1.5) return mag;
  if (norm < 3) return 2 * mag;
  if (norm < 7) return 5 * mag;
  return 10 * mag;
}

/**
 * O(log N) binary search mapping a bar timestamp to its fractional bar index.
 * Handles 100,000+ bars in <= 17 comparisons and stays exact across stock/forex overnight & weekend gaps.
 */
function findBarIndexByTime(arr: OHLCV[], targetTime: number, stepSec: number): number {
  const n = arr.length;
  if (n === 0) return 0;
  if (targetTime <= arr[0].time) {
    return (targetTime - arr[0].time) / stepSec;
  }
  if (targetTime >= arr[n - 1].time) {
    return n - 1 + (targetTime - arr[n - 1].time) / stepSec;
  }
  let lo = 0;
  let hi = n - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const t = arr[mid].time;
    if (t === targetTime) return mid;
    if (t < targetTime) lo = mid + 1;
    else hi = mid - 1;
  }
  // targetTime lies strictly between arr[hi].time and arr[lo].time
  const t0 = arr[hi].time;
  const t1 = arr[lo].time;
  const frac = t1 > t0 ? (targetTime - t0) / (t1 - t0) : 0;
  return hi + frac;
}

/** Binary search returning the largest bar index with time <= cutTime (for Bar Replay slicing) */
function findCutIndexByTime(arr: OHLCV[], cutTime: number): number {
  const n = arr.length;
  if (n === 0) return 0;
  const minIdx = Math.min(19, n - 1);
  if (cutTime <= arr[minIdx].time) return minIdx;
  if (cutTime >= arr[n - 1].time) return n - 1;
  let lo = 0;
  let hi = n - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[mid].time <= cutTime) lo = mid + 1;
    else hi = mid - 1;
  }
  return Math.max(minIdx, Math.min(n - 1, hi));
}

/**
 * Shifts a price range [minP, maxP] vertically by pixel delta `dy` (downward positive)
 * so that the price under the user's pointer stays locked 1:1 in both Linear and Log scales.
 */
function shiftPriceRangeByPixels(
  minP: number,
  maxP: number,
  dy: number,
  innerH: number,
  isLog: boolean
): { minP: number; maxP: number } {
  const safeInnerH = Math.max(20, innerH);
  if (isLog && minP > 0 && maxP > 0) {
    const lMin = Math.log(minP);
    const lMax = Math.log(maxP);
    const deltaLog = (dy / safeInnerH) * (lMax - lMin);
    const nextMin = Math.max(1e-8, Math.exp(lMin + deltaLog));
    const nextMax = Math.max(nextMin * 1.0001, Math.exp(lMax + deltaLog));
    return { minP: nextMin, maxP: nextMax };
  }
  const span = Math.max(1e-8, maxP - minP);
  const deltaPrice = (dy / safeInnerH) * span;
  let nextMin = minP + deltaPrice;
  let nextMax = maxP + deltaPrice;
  if (nextMin < 1e-8) {
    nextMin = 1e-8;
    nextMax = nextMin + span;
  }
  return { minP: nextMin, maxP: nextMax };
}

/**
 * Zooms a price range [minP, maxP] around an anchor price `anchorPrice` by `zoomFactor` (>1 zooms in),
 * keeping the exact price under the cursor stationary in both Linear and Log scales.
 */
function zoomPriceRangeAroundAnchor(
  minP: number,
  maxP: number,
  anchorPrice: number,
  zoomFactor: number,
  isLog: boolean
): { minP: number; maxP: number } {
  const factor = Math.max(0.02, Math.min(50, zoomFactor));
  if (isLog && minP > 0 && maxP > 0 && anchorPrice > 0) {
    const lMin = Math.log(minP);
    const lMax = Math.log(maxP);
    const lAnchor = Math.log(anchorPrice);
    const anchorRatio = (lAnchor - lMin) / Math.max(1e-9, lMax - lMin);
    const targetSpan = Math.max(1e-5, Math.min(16, (lMax - lMin) / factor));
    const nextLMin = lAnchor - anchorRatio * targetSpan;
    const nextLMax = nextLMin + targetSpan;
    const nextMin = Math.max(1e-8, Math.exp(nextLMin));
    const nextMax = Math.max(nextMin * 1.00001, Math.exp(nextLMax));
    return { minP: nextMin, maxP: nextMax };
  }
  const origSpan = Math.max(1e-8, maxP - minP);
  const anchorRatio = (anchorPrice - minP) / origSpan;
  const minSpan = Math.max(1e-7, Math.abs(anchorPrice) * 1e-5);
  const maxSpan = Math.max(1e6, Math.abs(anchorPrice) * 100);
  const targetSpan = Math.max(minSpan, Math.min(maxSpan, origSpan / factor));
  const nextMinRaw = anchorPrice - anchorRatio * targetSpan;
  const nextMin = Math.max(1e-8, nextMinRaw);
  const nextMax = nextMin + targetSpan;
  return { minP: nextMin, maxP: nextMax };
}

function isValidBar(b: OHLCV): boolean {
  return (
    Number.isFinite(b.time) &&
    b.time > 0 &&
    Number.isFinite(b.open) &&
    Number.isFinite(b.high) &&
    Number.isFinite(b.low) &&
    Number.isFinite(b.close) &&
    Number.isFinite(b.volume) &&
    b.open > 0 &&
    b.high > 0 &&
    b.low > 0 &&
    b.close > 0 &&
    b.high >= Math.max(b.open, b.close) &&
    b.low <= Math.min(b.open, b.close) &&
    b.volume >= 0
  );
}

export const ChartCanvas: React.FC<ChartCanvasProps> = ({ pane, isActive, onActivate }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const theme = useWorkspaceStore((s) => s.theme);
  const colors = useWorkspaceStore((s) => s.colors);
  const barCountLimit = useWorkspaceStore((s) => s.barCountLimit);
  const linkSettings = useWorkspaceStore((s) => s.linkSettings);
  const activeTool = useWorkspaceStore((s) => s.activeTool);
  const magnetMode = useWorkspaceStore((s) => s.magnetMode);
  const drawingsHidden = useWorkspaceStore((s) => s.drawingsHidden);
  const drawingsLocked = useWorkspaceStore((s) => s.drawingsLocked);
  const selectedDrawingId = useWorkspaceStore((s) => s.selectedDrawingId);
  const drawingTemplates = useWorkspaceStore((s) => s.drawingTemplates);
  const lastBacktest = useWorkspaceStore((s) => s.lastBacktest);

  const setActiveTool = useWorkspaceStore((s) => s.setActiveTool);
  const setSelectedDrawingId = useWorkspaceStore((s) => s.setSelectedDrawingId);
  const addDrawing = useWorkspaceStore((s) => s.addDrawing);
  const updateDrawing = useWorkspaceStore((s) => s.updateDrawing);
  const cloneDrawing = useWorkspaceStore((s) => s.cloneDrawing);
  const reorderDrawing = useWorkspaceStore((s) => s.reorderDrawing);
  const removeDrawing = useWorkspaceStore((s) => s.removeDrawing);
  const saveDrawingTemplate = useWorkspaceStore((s) => s.saveDrawingTemplate);
  const applyDrawingTemplate = useWorkspaceStore((s) => s.applyDrawingTemplate);
  const updateIndicator = useWorkspaceStore((s) => s.updateIndicator);
  const removeIndicator = useWorkspaceStore((s) => s.removeIndicator);
  const toggleChartFlag = useWorkspaceStore((s) => s.toggleChartFlag);
  const setAutoScale = useWorkspaceStore((s) => s.setAutoScale);
  const setModal = useWorkspaceStore((s) => s.setModal);
  const setFocusedIndicatorId = useWorkspaceStore((s) => s.setFocusedIndicatorId);
  const layoutRestoreNonce = useWorkspaceStore((s) => s.layoutRestoreNonce);
  const consumePendingViewport = useWorkspaceStore((s) => s.consumePendingViewport);
  const markSymbolUnavailable = useWorkspaceStore((s) => s.markSymbolUnavailable);
  const showToast = useWorkspaceStore((s) => s.showToast);
  const replay = useWorkspaceStore((s) => s.replay);
  const setReplayCut = useWorkspaceStore((s) => s.setReplayCut);
  const updateReplayProgress = useWorkspaceStore((s) => s.updateReplayProgress);
  const setReplayPlaying = useWorkspaceStore((s) => s.setReplayPlaying);
  const isReplayPane = replay.active && replay.chartId === pane.id;

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [barCountDisplay, setBarCountDisplay] = useState(0);
  const [indicatorOutputs, setIndicatorOutputs] = useState<IndicatorOutput[]>([]);
  const [drawingSettingsOpen, setDrawingSettingsOpen] = useState(false);
  const loadedSeriesKeyRef = useRef('');
  const [contextMenu, setContextMenu] = useState<{
    drawingId: string;
    x: number;
    y: number;
  } | null>(null);
  const [textPromptState, setTextPromptState] = useState<{
    point: DrawingPoint;
    x: number;
    y: number;
    value: string;
  } | null>(null);

  // Direct DOM refs + cached strings for zero-reflow 120fps OHLCV & indicator readout
  const ohlcOpenRef = useRef<HTMLSpanElement | null>(null);
  const ohlcHighRef = useRef<HTMLSpanElement | null>(null);
  const ohlcLowRef = useRef<HTMLSpanElement | null>(null);
  const ohlcCloseRef = useRef<HTMLSpanElement | null>(null);
  const ohlcChgRef = useRef<HTMLSpanElement | null>(null);
  const ohlcVolWrapRef = useRef<HTMLSpanElement | null>(null);
  const ohlcVolRef = useRef<HTMLSpanElement | null>(null);
  const indValRefs = useRef<Map<string, HTMLSpanElement>>(new Map());
  const lastLegendCacheRef = useRef({ o: '', h: '', l: '', c: '', chg: '', vol: '', cls: '' });

  // Mutable 60-120fps camera, multi-pane ratio, & gesture state (zero React renders during drag/zoom/tick)
  const camRef = useRef({
    rightOffset: DEFAULT_RIGHT_OFFSET_BARS,
    barSpacing: 9.5,
    velocityX: 0,
    velocityY: 0,
    manualPriceMin: null as number | null,
    manualPriceMax: null as number | null,
    mouseX: -1,
    mouseY: -1,
    mouseInside: false,
    hoveredIndex: -1,
    externalCrosshairTime: null as number | null,
    // Active drag mode (mutually exclusive for zero gesture conflict)
    dragMode: 'none' as
      | 'none'
      | 'pan2d' // Main canvas free 2D pan (horizontal + vertical + diagonal)
      | 'zoomPriceOnly' // Right price column drag -> vertical price zoom in/out
      | 'panTimeOnly' // Bottom time axis / sub-pane drag -> horizontal pan only
      | 'resizePane' // Draggable horizontal divider between main & sub-panes
      | 'drawing' // Moving existing drawing or anchor handle
      | 'placing' // Click-drag placement of a new 2- or 3-point drawing
      | 'brush', // Freehand brush stroke
    panUnlockedAuto: false,
    spacePressed: false,
    dragStartX: 0,
    dragStartY: 0,
    lastPointerX: 0,
    lastPointerY: 0,
    dragStartOffset: 0,
    dragStartMin: 0,
    dragStartMax: 0,
    dragStartInnerH: 300,
    lastPriceAxisTapTime: 0,
    lastPriceAxisTapY: 0,
    selectingReplayClick: false,
    // Multi-pane normalized height ratios [mainWeight, sub0Weight, sub1Weight, ...] summing to 1.0
    paneWeights: [1] as number[],
    resizingDividerIdx: -1, // 0 = divider between main & sub[0], k = divider between sub[k-1] & sub[k]
    hoveredDividerIdx: -1,
    resizeStartWeights: [] as number[],
    resizeStartUsableH: 400,
    // Active drawing draft / drag & visual magnet snap ring
    draftPoints: [] as DrawingPoint[],
    magnetSnapCoord: null as { x: number; y: number } | null,
    draggingDrawingId: null as string | null,
    draggingHandleIdx: null as number | null,
    dragDrawingOrigPoints: [] as DrawingPoint[],
    dragStartPoint: null as DrawingPoint | null,
    // Active pointer tracking (unified mouse, pen, 1-finger draw/pan, and 2-finger pinch/pan)
    activePointerId: null as number | null,
    touchMode: 'none' as 'none' | 'gesture2',
    pinchEngaged: false,
    pinchStartDist: 0,
    pinchStartSpacing: 9.5,
    pinchStartMidX: 0,
    pinchStartMidY: 0,
    pinchLastMidX: 0,
    pinchLastMidY: 0,
    pinchAnchorIdx: 0,
    pinchAnchorPrice: 0,
    pinchStartOffset: 6,
    pinchStartMin: 0,
    pinchStartMax: 0,
    pinchStartInnerH: 300,
  });

  // Active pointers map for multi-touch (2-finger pan + pinch-zoom) without stealing 1-pointer drawing
  const activePointersRef = useRef<Map<number, { x: number; y: number; pointerType: string }>>(new Map());

  // High-frequency mutable data refs (fullBarsRef preserves live/full history while barsRef holds active/replayed view)
  const fullBarsRef = useRef<OHLCV[]>([]);
  const barsRef = useRef<OHLCV[]>([]);
  const renderSeriesRef = useRef<OHLCV[]>([]);
  const indicatorOutputsRef = useRef<IndicatorOutput[]>([]);
  const dirtyRef = useRef(true);
  const dataVersionRef = useRef(0);
  const lastComputedRangeRef = useRef({ minP: 0, maxP: 100 });
  const subPaneScalesRef = useRef<SubPaneScale[]>([]);
  const indReqIdRef = useRef(0);
  const indThrottleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const backfillInFlightRef = useRef(false);
  const hasSeriesVolumeRef = useRef(false);
  const pendingDefaultFitRef = useRef(false);
  const lastStepNonceRef = useRef(replay.stepNonce);
  const lastJumpNonceRef = useRef(replay.jumpLiveNonce);

  // Throttled Off-thread Volume Profile cache (prevents main-thread stalls & live tick flicker)
  const vpCacheRef = useRef<{
    key: string;
    pendingKey: string;
    lastRequestedAt: number;
    data: VolumeProfileResult | null;
  }>({ key: '', pendingKey: '', lastRequestedAt: 0, data: null });

  // Latest props ref for rAF loop & native event listeners
  const propsRef = useRef({
    pane,
    colors,
    theme,
    isActive,
    activeTool,
    magnetMode,
    drawingsHidden,
    drawingsLocked,
    selectedDrawingId,
    linkSettings,
    lastBacktest,
    replay,
  });
  propsRef.current = {
    pane,
    colors,
    theme,
    isActive,
    activeTool,
    magnetMode,
    drawingsHidden,
    drawingsLocked,
    selectedDrawingId,
    linkSettings,
    lastBacktest,
    replay,
  };

  /** Updates OHLCV and indicator legend DOM text directly — only mutates changed nodes (zero layout thrash) */
  const updateLegendDom = useCallback((idxInput?: number) => {
    const arr = renderSeriesRef.current;
    const n = arr.length;
    if (n === 0) return;

    const idx = idxInput !== undefined && idxInput >= 0 && idxInput < n ? idxInput : n - 1;
    const bar = arr[idx];
    const prevClose = arr[idx - 1]?.close ?? bar.open;
    const change = bar.close - prevClose;
    const changePct = prevClose > 0 ? (change / prevClose) * 100 : 0;
    const up = change >= 0;
    const sym = propsRef.current.pane.symbol;
    const colorCls = up ? 'text-emerald-500' : 'text-rose-500';

    const oStr = formatPrice(bar.open, sym);
    const hStr = formatPrice(bar.high, sym);
    const lStr = formatPrice(bar.low, sym);
    const cStr = formatPrice(bar.close, sym);
    const chgStr = `${up ? '+' : ''}${changePct.toFixed(2)}%`;
    const volStr = formatCompactVolume(bar.volume);
    const cache = lastLegendCacheRef.current;

    if (ohlcOpenRef.current) {
      if (cache.o !== oStr) {
        ohlcOpenRef.current.textContent = oStr;
        cache.o = oStr;
      }
      if (cache.cls !== colorCls) ohlcOpenRef.current.className = colorCls;
    }
    if (ohlcHighRef.current) {
      if (cache.h !== hStr) {
        ohlcHighRef.current.textContent = hStr;
        cache.h = hStr;
      }
      if (cache.cls !== colorCls) ohlcHighRef.current.className = colorCls;
    }
    if (ohlcLowRef.current) {
      if (cache.l !== lStr) {
        ohlcLowRef.current.textContent = lStr;
        cache.l = lStr;
      }
      if (cache.cls !== colorCls) ohlcLowRef.current.className = colorCls;
    }
    if (ohlcCloseRef.current) {
      if (cache.c !== cStr) {
        ohlcCloseRef.current.textContent = cStr;
        cache.c = cStr;
      }
      if (cache.cls !== colorCls) ohlcCloseRef.current.className = colorCls;
    }
    if (ohlcChgRef.current) {
      if (cache.chg !== chgStr) {
        ohlcChgRef.current.textContent = chgStr;
        cache.chg = chgStr;
      }
      if (cache.cls !== colorCls) ohlcChgRef.current.className = `${colorCls} font-medium`;
    }
    if (ohlcVolWrapRef.current) {
      const showVol = hasSeriesVolumeRef.current && Number.isFinite(bar.volume) && bar.volume > 0;
      const nextDisplay = showVol ? '' : 'none';
      if (ohlcVolWrapRef.current.style.display !== nextDisplay) {
        ohlcVolWrapRef.current.style.display = nextDisplay;
      }
      if (showVol && ohlcVolRef.current && cache.vol !== volStr) {
        ohlcVolRef.current.textContent = volStr;
        cache.vol = volStr;
      }
    }
    cache.cls = colorCls;

    for (const out of indicatorOutputsRef.current) {
      const el = indValRefs.current.get(out.instanceId);
      if (!el) continue;
      const v = out.series[0]?.values[idx];
      const nextTxt = v !== undefined && Number.isFinite(v) ? (out.overlay ? formatPrice(v, sym) : v.toFixed(2)) : '';
      if (el.textContent !== nextTxt) {
        el.textContent = nextTxt;
      }
    }
  }, []);

  /** Recompute all active indicators off-thread in the Web Worker */
  const scheduleIndicatorCompute = useCallback(
    (immediate = false) => {
      const run = () => {
        const currentBars = barsRef.current;
        const currentIndicators = propsRef.current.pane.indicators;
        if (currentBars.length === 0 || currentIndicators.length === 0) {
          indicatorOutputsRef.current = [];
          setIndicatorOutputs([]);
          dirtyRef.current = true;
          return;
        }
        const reqId = ++indReqIdRef.current;
        quantWorkerClient.computeIndicators(currentBars, currentIndicators).then((outputs) => {
          if (reqId !== indReqIdRef.current) return;
          indicatorOutputsRef.current = outputs;
          setIndicatorOutputs(outputs);
          dirtyRef.current = true;
          updateLegendDom(
            camRef.current.mouseInside && camRef.current.hoveredIndex >= 0
              ? camRef.current.hoveredIndex
              : undefined
          );
        });
      };

      if (immediate) {
        if (indThrottleTimerRef.current) {
          clearTimeout(indThrottleTimerRef.current);
          indThrottleTimerRef.current = null;
        }
        run();
      } else if (!indThrottleTimerRef.current) {
        indThrottleTimerRef.current = setTimeout(() => {
          indThrottleTimerRef.current = null;
          run();
        }, 250);
      }
    },
    [updateLegendDom]
  );

  // Rebuild render series whenever seriesType changes
  useEffect(() => {
    const raw = barsRef.current;
    renderSeriesRef.current = pane.seriesType === 'heikinAshi' ? toHeikinAshi(raw) : raw;
    dirtyRef.current = true;
    updateLegendDom();
  }, [pane.seriesType, updateLegendDom]);

  // Recompute indicators via Web Worker whenever indicator list/params change
  useEffect(() => {
    scheduleIndicatorCompute(true);
  }, [pane.indicators, scheduleIndicatorCompute]);

  // Mark canvas dirty when appearance, pane settings, or replay state change
  useEffect(() => {
    dirtyRef.current = true;
  }, [pane, colors, theme, isActive, activeTool, drawingsHidden, selectedDrawingId, lastBacktest, replay]);

  /** Slices fullBarsRef into active barsRef/renderSeriesRef according to Bar Replay state (zero look-ahead) */
  const applySeriesFromFull = useCallback(
    (fitRightEdge = false, syncProgress = false) => {
      const full = fullBarsRef.current;
      const curReplay = propsRef.current.replay;
      const slicedActive =
        curReplay.active &&
        curReplay.chartId === pane.id &&
        !curReplay.selectingBar &&
        curReplay.cutTime !== null;

      let nextBars = full;
      let cutIdx = full.length - 1;
      if (slicedActive && full.length > 0 && curReplay.cutTime !== null) {
        cutIdx = findCutIndexByTime(full, curReplay.cutTime);
        nextBars = full.slice(0, cutIdx + 1);
      }

      barsRef.current = nextBars;
      renderSeriesRef.current =
        propsRef.current.pane.seriesType === 'heikinAshi' ? toHeikinAshi(nextBars) : nextBars;
      chartBarsRegistry.set(pane.id, nextBars);
      dataVersionRef.current += 1;
      setBarCountDisplay(nextBars.length);
      if (fitRightEdge) {
        camRef.current.rightOffset = DEFAULT_RIGHT_OFFSET_BARS;
      }
      dirtyRef.current = true;
      if (nextBars.length > 0) {
        updateLegendDom(nextBars.length - 1);
      }
      scheduleIndicatorCompute(true);

      if (syncProgress && slicedActive && full.length > 0) {
        const tip = full[cutIdx];
        if (tip) {
          updateReplayProgress(cutIdx, full.length, tip.time, tip.close);
        }
      }
    },
    [pane.id, updateLegendDom, scheduleIndicatorCompute, updateReplayProgress]
  );

  /** Advances Bar Replay forward by `deltaBars` (used by auto-play timer & Step +1 button) */
  const advanceReplayBy = useCallback(
    (deltaBars: number) => {
      const full = fullBarsRef.current;
      const curReplay = useWorkspaceStore.getState().replay;
      if (!curReplay.active || curReplay.chartId !== pane.id || curReplay.cutTime === null || full.length === 0) {
        return;
      }
      const curIdx = findCutIndexByTime(full, curReplay.cutTime);
      const nextIdx = Math.min(full.length - 1, curIdx + deltaBars);
      if (nextIdx <= curIdx) {
        setReplayPlaying(false);
        showToast('Reached latest bar');
        return;
      }
      const nextBar = full[nextIdx];
      const sliced = full.slice(0, nextIdx + 1);
      barsRef.current = sliced;
      renderSeriesRef.current =
        propsRef.current.pane.seriesType === 'heikinAshi' ? toHeikinAshi(sliced) : sliced;
      chartBarsRegistry.set(pane.id, sliced);
      if (camRef.current.rightOffset < -2) {
        camRef.current.rightOffset -= nextIdx - curIdx;
      }
      dataVersionRef.current += 1;
      setBarCountDisplay(sliced.length);
      dirtyRef.current = true;
      updateLegendDom(sliced.length - 1);
      scheduleIndicatorCompute(true);
      updateReplayProgress(nextIdx, full.length, nextBar.time, nextBar.close);
      if (nextIdx >= full.length - 1) {
        setReplayPlaying(false);
        showToast('Reached latest bar');
      }
    },
    [pane.id, setReplayPlaying, showToast, updateLegendDom, scheduleIndicatorCompute, updateReplayProgress]
  );

  // Sync visible chart bars whenever Bar Replay enters/exits, enters scissor selection, or commits a cut
  useEffect(() => {
    if (fullBarsRef.current.length === 0) return;
    const isCutNow = replay.active && replay.chartId === pane.id && !replay.selectingBar && replay.cutTime !== null;
    if (isCutNow) {
      // Avoid redundant re-slice when advanceReplayBy already updated barsRef to the exact same cutTime
      const curTipTime = barsRef.current[barsRef.current.length - 1]?.time;
      const expectedIdx = findCutIndexByTime(fullBarsRef.current, replay.cutTime!);
      if (curTipTime !== fullBarsRef.current[expectedIdx]?.time || barsRef.current.length !== expectedIdx + 1) {
        applySeriesFromFull(true, false);
      }
    } else if (barsRef.current !== fullBarsRef.current) {
      applySeriesFromFull(!replay.active, false);
    }
  }, [replay.active, replay.chartId, replay.selectingBar, replay.cutTime, pane.id, applySeriesFromFull]);

  // Auto-playback interval timer during Bar Replay
  useEffect(() => {
    if (!isReplayPane || !replay.playing || replay.selectingBar || replay.cutTime === null) return;
    const intervalMs = Math.max(90, Math.round(1000 / Math.max(0.5, replay.speed)));
    const id = setInterval(() => {
      advanceReplayBy(1);
    }, intervalMs);
    return () => clearInterval(id);
  }, [isReplayPane, replay.playing, replay.selectingBar, replay.cutTime, replay.speed, advanceReplayBy]);

  // Step forward +1 bar trigger
  useEffect(() => {
    if (replay.stepNonce === lastStepNonceRef.current) return;
    lastStepNonceRef.current = replay.stepNonce;
    if (isReplayPane) {
      advanceReplayBy(1);
    }
  }, [replay.stepNonce, isReplayPane, advanceReplayBy]);

  // Jump straight to latest bar trigger
  useEffect(() => {
    if (replay.jumpLiveNonce === lastJumpNonceRef.current) return;
    lastJumpNonceRef.current = replay.jumpLiveNonce;
    if (!isReplayPane) return;
    const full = fullBarsRef.current;
    if (full.length === 0) return;
    const lastIdx = full.length - 1;
    const tip = full[lastIdx];
    barsRef.current = full;
    renderSeriesRef.current =
      propsRef.current.pane.seriesType === 'heikinAshi' ? toHeikinAshi(full) : full;
    chartBarsRegistry.set(pane.id, full);
    camRef.current.rightOffset = DEFAULT_RIGHT_OFFSET_BARS;
    dataVersionRef.current += 1;
    setBarCountDisplay(full.length);
    dirtyRef.current = true;
    updateLegendDom(lastIdx);
    scheduleIndicatorCompute(true);
    updateReplayProgress(lastIdx, full.length, tip.time, tip.close);
    showToast('Jumped to latest bar');
  }, [replay.jumpLiveNonce, isReplayPane, pane.id, updateLegendDom, scheduleIndicatorCompute, updateReplayProgress, showToast]);

  // Clear draft points cleanly whenever user switches drawing tools
  useEffect(() => {
    camRef.current.draftPoints = [];
    camRef.current.magnetSnapCoord = null;
    if (camRef.current.dragMode === 'placing' || camRef.current.dragMode === 'brush') {
      camRef.current.dragMode = 'none';
    }
    dirtyRef.current = true;
  }, [activeTool]);

  // Close drawing settings panel & context menu when selection clears
  useEffect(() => {
    if (!selectedDrawingId) {
      setDrawingSettingsOpen(false);
      setContextMenu(null);
    }
  }, [selectedDrawingId]);

  // Close context menu on outside pointerdown
  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [contextMenu]);

  // Refresh live bar-close countdown badge once per second for intraday & daily timeframes
  useEffect(() => {
    const step = TIMEFRAME_SECONDS[pane.timeframe];
    if (!step || step > 86400) return;
    const timer = setInterval(() => {
      dirtyRef.current = true;
    }, 1000);
    return () => clearInterval(timer);
  }, [pane.timeframe]);

  // Load real historical bars from backend proxy & subscribe to real-time updates (zero synthetic bars)
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    backfillInFlightRef.current = false;
    camRef.current.velocityX = 0;
    camRef.current.velocityY = 0;
    vpCacheRef.current = { key: '', pendingKey: '', lastRequestedAt: 0, data: null };
    lastLegendCacheRef.current = { o: '', h: '', l: '', c: '', chg: '', vol: '', cls: '' };

    marketDataHub
      .loadBars(pane.symbol, pane.timeframe, barCountLimit)
      .then((loaded) => {
        if (cancelled) return;
        const preserveLive = Boolean(marketDataHub.getFeedMeta(pane.symbol)?.marketOpen);
        const cleaned = sanitizeBars(loaded, preserveLive);
        if (cleaned.length < 20) {
          fullBarsRef.current = [];
          barsRef.current = [];
          renderSeriesRef.current = [];
          chartBarsRegistry.set(pane.id, []);
          setBarCountDisplay(0);
          setLoading(false);
          setLoadError(`No clean data for ${pane.symbol}`);
          dirtyRef.current = true;
          return;
        }

        fullBarsRef.current = cleaned;
        hasSeriesVolumeRef.current = cleaned.some((b) => b.volume > 0);
        const curReplay = propsRef.current.replay;
        const shouldSliceReplay =
          curReplay.active &&
          curReplay.chartId === pane.id &&
          !curReplay.selectingBar &&
          curReplay.cutTime !== null;
        let initialVisible = cleaned;
        if (shouldSliceReplay && curReplay.cutTime !== null) {
          const cutIdx = findCutIndexByTime(cleaned, curReplay.cutTime);
          initialVisible = cleaned.slice(0, cutIdx + 1);
          const tip = cleaned[cutIdx];
          if (tip) {
            updateReplayProgress(cutIdx, cleaned.length, tip.time, tip.close);
          }
        }
        barsRef.current = initialVisible;
        renderSeriesRef.current =
          propsRef.current.pane.seriesType === 'heikinAshi' ? toHeikinAshi(initialVisible) : initialVisible;
        chartBarsRegistry.set(pane.id, initialVisible);
        dataVersionRef.current += 1;
        setBarCountDisplay(initialVisible.length);
        setLoading(false);
        setLoadError(null);

        loadedSeriesKeyRef.current = `${pane.symbol}|${pane.timeframe}`;
        const cam = camRef.current;
        const restoredVp = consumePendingViewport(pane.id);
        if (restoredVp) {
          cam.barSpacing = Math.max(MIN_BAR_SPACING, Math.min(MAX_BAR_SPACING, restoredVp.barSpacing));
          cam.rightOffset = Number.isFinite(restoredVp.rightOffset) ? restoredVp.rightOffset : DEFAULT_RIGHT_OFFSET_BARS;
          pendingDefaultFitRef.current = false;
          cam.velocityX = 0;
          cam.velocityY = 0;
          cam.manualPriceMin = restoredVp.autoScale ? null : restoredVp.manualPriceMin;
          cam.manualPriceMax = restoredVp.autoScale ? null : restoredVp.manualPriceMax;
          setAutoScale(restoredVp.autoScale, pane.id);
        } else {
          const containerW = containerRef.current?.clientWidth || canvasRef.current?.clientWidth || 0;
          const chartW = Math.max(80, (containerW > 0 ? containerW : 960) - PRICE_AXIS_WIDTH);
          cam.barSpacing = getDefaultBarSpacing(pane.timeframe, chartW);
          cam.rightOffset = DEFAULT_RIGHT_OFFSET_BARS;
          pendingDefaultFitRef.current = containerW === 0;
          cam.velocityX = 0;
          cam.velocityY = 0;
          cam.manualPriceMin = null;
          cam.manualPriceMax = null;
          setAutoScale(true, pane.id);
        }
        dirtyRef.current = true;
        updateLegendDom(initialVisible.length - 1);
        scheduleIndicatorCompute(true);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        fullBarsRef.current = [];
        barsRef.current = [];
        renderSeriesRef.current = [];
        chartBarsRegistry.set(pane.id, []);
        setBarCountDisplay(0);
        setLoading(false);
        const errMsg = err instanceof Error ? err.message : `No data for ${pane.symbol}`;
        const symMeta = getSymbolInfo(pane.symbol);
        if (
          !errMsg.startsWith('No clean data for ') &&
          (symMeta.assetClass === 'metals' || symMeta.assetClass === 'indices')
        ) {
          markSymbolUnavailable(pane.symbol);
        }
        setLoadError(errMsg);
        dirtyRef.current = true;
      });

    // Real-time WebSocket / tip-poll updates — mutate fullBarsRef silently while replaying so live ticks never leak
    const unsub = marketDataHub.subscribeBars(pane.symbol, pane.timeframe, (updatedBar) => {
      if (cancelled || !isValidBar(updatedBar)) return;
      const fullArr = fullBarsRef.current;
      if (fullArr.length === 0) return;

      const curReplay = propsRef.current.replay;
      const isReplaySliced =
        curReplay.active &&
        curReplay.chartId === pane.id &&
        !curReplay.selectingBar &&
        curReplay.cutTime !== null;

      const last = fullArr[fullArr.length - 1];
      let appended = false;

      if (updatedBar.time === last.time) {
        if (updatedBar.high === updatedBar.low && last.high > last.low) {
          last.high = Math.max(last.high, updatedBar.close);
          last.low = Math.min(last.low, updatedBar.close);
          last.close = updatedBar.close;
          last.volume = Math.max(last.volume, updatedBar.volume);
        } else {
          last.open = updatedBar.open;
          last.high = updatedBar.high;
          last.low = updatedBar.low;
          last.close = updatedBar.close;
          last.volume = updatedBar.volume;
          last.buyVolume = updatedBar.buyVolume;
        }
      } else if (updatedBar.time > last.time) {
        fullArr.push({ ...updatedBar });
        appended = true;
        // If user is viewing historical bars away from the live edge, preserve exact viewport position
        if (!isReplaySliced && camRef.current.rightOffset < -1) {
          camRef.current.rightOffset -= 1;
        }
      } else {
        return; // Ignore out-of-order stale frames
      }

      // While sliced in Bar Replay, keep live bars buffered in fullBarsRef without touching the visible replay slice
      if (isReplaySliced) {
        return;
      }

      const arr = fullArr;
      barsRef.current = arr;

      const tip = arr[arr.length - 1];
      // Incrementally mutate Heikin Ashi tip in O(1) without recomputing history
      if (propsRef.current.pane.seriesType === 'heikinAshi') {
        const haArr = renderSeriesRef.current;
        const haClose = (tip.open + tip.high + tip.low + tip.close) / 4;
        const prevIdx = appended ? haArr.length - 1 : haArr.length - 2;
        const haOpen =
          prevIdx >= 0
            ? (haArr[prevIdx].open + haArr[prevIdx].close) / 2
            : (tip.open + tip.close) / 2;
        const haHigh = Math.max(tip.high, haOpen, haClose);
        const haLow = Math.min(tip.low, haOpen, haClose);
        if (appended) {
          haArr.push({
            time: tip.time,
            open: haOpen,
            high: haHigh,
            low: haLow,
            close: haClose,
            volume: tip.volume,
            buyVolume: tip.buyVolume,
          });
        } else {
          const haTip = haArr[haArr.length - 1];
          haTip.open = haOpen;
          haTip.high = haHigh;
          haTip.low = haLow;
          haTip.close = haClose;
          haTip.volume = tip.volume;
          haTip.buyVolume = tip.buyVolume;
        }
      }

      if (tip.volume > 0) {
        hasSeriesVolumeRef.current = true;
      }
      chartBarsRegistry.set(pane.id, arr);
      dataVersionRef.current += 1;
      dirtyRef.current = true;

      if (
        !camRef.current.mouseInside ||
        camRef.current.hoveredIndex < 0 ||
        camRef.current.hoveredIndex >= arr.length - 1
      ) {
        updateLegendDom(arr.length - 1);
      }
      scheduleIndicatorCompute(false);
    });

    return () => {
      cancelled = true;
      unsub();
      if (indThrottleTimerRef.current) {
        clearTimeout(indThrottleTimerRef.current);
        indThrottleTimerRef.current = null;
      }
    };
  }, [pane.symbol, pane.timeframe, pane.id, barCountLimit, reloadNonce, setAutoScale, updateLegendDom, scheduleIndicatorCompute]);

  // Ensure top-left OHLC legend paints immediately once the legend spans mount after bars load
  useEffect(() => {
    if (barCountDisplay > 0 && !camRef.current.mouseInside && barsRef.current.length > 0) {
      lastLegendCacheRef.current = { o: '', h: '', l: '', c: '', chg: '', vol: '', cls: '' };
      updateLegendDom(barsRef.current.length - 1);
    }
  }, [barCountDisplay, pane.symbol, pane.timeframe, updateLegendDom]);

  // Synchronized crosshair listener from sibling charts
  useEffect(() => {
    return chartSyncBus.onCrosshair((msg) => {
      if (msg.sourceId === pane.id) return;
      if (!propsRef.current.linkSettings.syncCrosshair) {
        if (camRef.current.externalCrosshairTime !== null) {
          camRef.current.externalCrosshairTime = null;
          dirtyRef.current = true;
        }
        return;
      }
      camRef.current.externalCrosshairTime = msg.visible ? msg.time : null;
      dirtyRef.current = true;
    });
  }, [pane.id]);

  // Synchronized time-range (pan & zoom) listener from sibling charts
  useEffect(() => {
    return chartSyncBus.onTimeRange((msg) => {
      if (msg.sourceId === pane.id) return;
      if (!propsRef.current.linkSettings.syncTime) return;
      const cam = camRef.current;
      cam.rightOffset = msg.rightOffset;
      cam.barSpacing = Math.max(MIN_BAR_SPACING, Math.min(MAX_BAR_SPACING, msg.barSpacing));
      cam.velocityX = 0;
      dirtyRef.current = true;
    });
  }, [pane.id]);

  /**
   * Computes proportional multi-pane layout metrics.
   * Preserves user-dragged pane proportions smoothly across container/window resizes.
   * Includes both indicator sub-panes and non-overlay KestrelScript oscillator plots.
   */
  const getLayoutMetrics = useCallback((width: number, height: number) => {
    const scriptSubs: IndicatorOutput[] = (propsRef.current.pane.customScriptOutputs ?? [])
      .filter((sp) => !sp.overlay)
      .map((sp, idx) => ({
        instanceId: `script_sub_${idx}_${sp.name}`,
        definitionId: 'script',
        label: sp.name,
        overlay: false,
        series: [
          {
            name: sp.name,
            type: sp.type === 'histogram' ? 'histogram' : 'line',
            values: sp.values,
            color: sp.color,
            secondaryColor: '#F6465D',
            lineWidth: 1.6,
          },
        ],
      }));
    const subOutputs = [...indicatorOutputsRef.current.filter((o) => !o.overlay), ...scriptSubs];
    const chartW = Math.max(80, width - PRICE_AXIS_WIDTH);
    const usableH = Math.max(120, height - TIME_AXIS_HEIGHT);
    const totalPanes = 1 + subOutputs.length;
    const cam = camRef.current;

    // Ensure normalized paneWeights array matches current pane count
    if (cam.paneWeights.length !== totalPanes) {
      if (subOutputs.length === 0) {
        cam.paneWeights = [1];
      } else {
        const subShareTotal = Math.min(0.45, subOutputs.length * 0.18);
        const mainShare = 1 - subShareTotal;
        const eachSub = subShareTotal / subOutputs.length;
        cam.paneWeights = [mainShare, ...Array.from({ length: subOutputs.length }, () => eachSub)];
      }
    }

    const weights = cam.paneWeights;
    const sumW = weights.reduce((a, b) => a + b, 0) || 1;
    const rawHeights = weights.map((w) => (w / sumW) * usableH);

    // Clamp heights softly to guarantee legible panes while preserving exact total usableH
    const minSub = subOutputs.length > 0 ? Math.min(MIN_SUB_PANE_H, Math.floor((usableH * 0.48) / subOutputs.length)) : 0;
    let allocatedSub = 0;
    const subHeights: number[] = [];
    for (let i = 0; i < subOutputs.length; i++) {
      const h = Math.max(minSub, Math.round(rawHeights[i + 1]));
      subHeights.push(h);
      allocatedSub += h;
    }

    let mainH = usableH - allocatedSub;
    if (mainH < MIN_MAIN_PANE_H && subOutputs.length > 0) {
      mainH = Math.max(70, Math.min(MIN_MAIN_PANE_H, usableH - subOutputs.length * 40));
      const rem = Math.max(40, usableH - mainH);
      const scale = rem / Math.max(1, allocatedSub);
      let used = 0;
      for (let i = 0; i < subHeights.length; i++) {
        subHeights[i] = i === subHeights.length - 1 ? rem - used : Math.max(36, Math.round(subHeights[i] * scale));
        used += subHeights[i];
      }
    }

    const subPanes: SubPaneGeometry[] = [];
    let curY = mainH;
    for (let i = 0; i < subOutputs.length; i++) {
      subPanes.push({
        output: subOutputs[i],
        topY: curY,
        height: subHeights[i],
      });
      curY += subHeights[i];
    }

    const innerH = Math.max(20, mainH - PANE_PAD_TOP - PANE_PAD_BOT);
    return { chartW, usableH, mainH, innerH, subPanes };
  }, []);

  /** Detects whether pointer Y is over a draggable horizontal pane divider */
  const findDividerAtY = useCallback(
    (y: number, width: number, height: number): number => {
      const { subPanes } = getLayoutMetrics(width, height);
      for (let i = 0; i < subPanes.length; i++) {
        if (Math.abs(y - subPanes[i].topY) <= DIVIDER_HIT_RADIUS) {
          return i;
        }
      }
      return -1;
    },
    [getLayoutMetrics]
  );

  /** Builds viewport coordinate transform using O(log N) gap-safe timeToX and O(1) xToTime */
  const makeTransform = useCallback(
    (width: number, height: number): ViewportTransform => {
      const cam = camRef.current;
      const arr = renderSeriesRef.current;
      const n = arr.length;
      const { chartW, mainH, innerH } = getLayoutMetrics(width, height);
      const stepSec = TIMEFRAME_SECONDS[propsRef.current.pane.timeframe];
      const lastTime = n > 0 ? arr[n - 1].time : Math.floor(Date.now() / 1000);

      const indexToX = (idx: number) => chartW - (n - 1 - idx + cam.rightOffset) * cam.barSpacing;
      const xToIndex = (x: number) => n - 1 + cam.rightOffset - (chartW - x) / cam.barSpacing;

      const timeToX = (t: number) => {
        if (n === 0) return 0;
        const idx = findBarIndexByTime(arr, t, stepSec);
        return indexToX(idx);
      };

      const xToTime = (x: number) => {
        if (n === 0) return lastTime;
        const fIdx = xToIndex(x);
        if (fIdx <= 0) {
          return arr[0].time + fIdx * stepSec;
        }
        if (fIdx >= n - 1) {
          return lastTime + (fIdx - (n - 1)) * stepSec;
        }
        const i0 = Math.floor(fIdx);
        const i1 = Math.min(n - 1, i0 + 1);
        const frac = fIdx - i0;
        return arr[i0].time + (arr[i1].time - arr[i0].time) * frac;
      };

      const { minP, maxP } = lastComputedRangeRef.current;
      const isLog = propsRef.current.pane.logScale;

      const priceToY = (p: number) => {
        if (isLog && minP > 0 && maxP > 0 && p > 0) {
          const lMin = Math.log(minP);
          const lMax = Math.log(maxP);
          const ratio = (Math.log(p) - lMin) / Math.max(1e-9, lMax - lMin);
          return PANE_PAD_TOP + (1 - ratio) * innerH;
        }
        const ratio = (p - minP) / Math.max(1e-9, maxP - minP);
        return PANE_PAD_TOP + (1 - ratio) * innerH;
      };

      const yToPrice = (y: number) => {
        const ratio = 1 - (y - PANE_PAD_TOP) / innerH;
        if (isLog && minP > 0 && maxP > 0) {
          const lMin = Math.log(minP);
          const lMax = Math.log(maxP);
          return Math.exp(lMin + ratio * (lMax - lMin));
        }
        return minP + ratio * (maxP - minP);
      };

      return {
        width: chartW,
        height: mainH,
        timeToX,
        xToTime,
        priceToY,
        yToPrice,
        symbol: propsRef.current.pane.symbol,
      };
    },
    [getLayoutMetrics]
  );

  /** Triggers progressive real historical backfill when user pans near oldest loaded bar */
  const maybeTriggerProgressiveBackfill = useCallback(
    (startI: number) => {
      if (backfillInFlightRef.current) return;
      const arr = barsRef.current;
      if (startI > 60 || arr.length === 0 || arr.length >= 100000) return;

      const { symbol, timeframe, id, seriesType } = propsRef.current.pane;
      backfillInFlightRef.current = true;
      marketDataHub
        .loadOlderBars(symbol, timeframe)
        .then((older) => {
          if (older.length === 0) return;
          if (propsRef.current.pane.symbol !== symbol || propsRef.current.pane.timeframe !== timeframe) {
            return;
          }
          const mergedFull = [...older, ...fullBarsRef.current];
          fullBarsRef.current = mergedFull;
          if (!hasSeriesVolumeRef.current && older.some((b) => b.volume > 0)) {
            hasSeriesVolumeRef.current = true;
          }
          const curReplay = propsRef.current.replay;
          const isSliced =
            curReplay.active &&
            curReplay.chartId === id &&
            !curReplay.selectingBar &&
            curReplay.cutTime !== null;
          let visibleMerged = mergedFull;
          if (isSliced && curReplay.cutTime !== null) {
            const cutIdx = findCutIndexByTime(mergedFull, curReplay.cutTime);
            visibleMerged = mergedFull.slice(0, cutIdx + 1);
            const tip = mergedFull[cutIdx];
            if (tip) {
              updateReplayProgress(cutIdx, mergedFull.length, tip.time, tip.close);
            }
          }
          barsRef.current = visibleMerged;
          renderSeriesRef.current = seriesType === 'heikinAshi' ? toHeikinAshi(visibleMerged) : visibleMerged;
          chartBarsRegistry.set(id, visibleMerged);
          dataVersionRef.current += 1;
          setBarCountDisplay(visibleMerged.length);
          dirtyRef.current = true;
          scheduleIndicatorCompute(true);
        })
        .finally(() => {
          backfillInFlightRef.current = false;
        });
    },
    [scheduleIndicatorCompute]
  );

  /**
   * O(1) Magnet Snap to OHLC accurate even at 100,000+ bars and across equity/forex market gaps.
   * Directly maps pointer X -> bar index and checks the hovered bar + immediate neighbors (<= 3 bars).
   */
  const snapPoint = useCallback(
    (
      x: number,
      y: number,
      width: number,
      height: number,
      vp: ViewportTransform
    ): { point: DrawingPoint; snappedCoord: { x: number; y: number } | null } => {
      const rawTime = vp.xToTime(x);
      const rawPrice = vp.yToPrice(y);
      if (!propsRef.current.magnetMode) {
        return { point: { time: rawTime, price: rawPrice }, snappedCoord: null };
      }

      const arr = renderSeriesRef.current;
      const n = arr.length;
      if (n === 0) return { point: { time: rawTime, price: rawPrice }, snappedCoord: null };

      const cam = camRef.current;
      const { chartW } = getLayoutMetrics(width, height);
      const centerIdx = Math.round(n - 1 + cam.rightOffset - (chartW - x) / cam.barSpacing);
      if (centerIdx < -1 || centerIdx > n) {
        return { point: { time: rawTime, price: rawPrice }, snappedCoord: null };
      }

      const fromIdx = Math.max(0, centerIdx - 1);
      const toIdx = Math.min(n - 1, centerIdx + 1);
      let bestPrice = rawPrice;
      let bestTime = rawTime;
      let bestScreenX = x;
      let bestScreenY = y;
      let bestDistSq = 28 * 28; // 28px magnetic capture radius
      let snapped = false;

      for (let i = fromIdx; i <= toIdx; i++) {
        const bar = arr[i];
        const bx = chartW - (n - 1 - i + cam.rightOffset) * cam.barSpacing;
        const dx = bx - x;
        if (dx * dx > bestDistSq) continue;

        const candidates = [bar.high, bar.low, bar.open, bar.close];
        for (let k = 0; k < 4; k++) {
          const p = candidates[k];
          const py = vp.priceToY(p);
          const dy = py - y;
          const distSq = dx * dx + dy * dy;
          if (distSq < bestDistSq) {
            bestDistSq = distSq;
            bestPrice = p;
            bestTime = bar.time;
            bestScreenX = bx;
            bestScreenY = py;
            snapped = true;
          }
        }
      }

      return {
        point: { time: bestTime, price: bestPrice },
        snappedCoord: snapped ? { x: bestScreenX, y: bestScreenY } : null,
      };
    },
    [getLayoutMetrics]
  );

  // Restore saved viewport range immediately when loading a named layout on the same symbol & timeframe
  useEffect(() => {
    if (layoutRestoreNonce === 0) return;
    if (loadedSeriesKeyRef.current !== `${pane.symbol}|${pane.timeframe}`) return;
    const restoredVp = consumePendingViewport(pane.id);
    if (!restoredVp) return;
    const cam = camRef.current;
    cam.barSpacing = Math.max(MIN_BAR_SPACING, Math.min(MAX_BAR_SPACING, restoredVp.barSpacing));
    cam.rightOffset = Number.isFinite(restoredVp.rightOffset) ? restoredVp.rightOffset : DEFAULT_RIGHT_OFFSET_BARS;
    pendingDefaultFitRef.current = false;
    cam.velocityX = 0;
    cam.velocityY = 0;
    cam.manualPriceMin = restoredVp.autoScale ? null : restoredVp.manualPriceMin;
    cam.manualPriceMax = restoredVp.autoScale ? null : restoredVp.manualPriceMax;
    setAutoScale(restoredVp.autoScale, pane.id);
    dirtyRef.current = true;
  }, [layoutRestoreNonce, pane.id, pane.symbol, pane.timeframe, consumePendingViewport, setAutoScale]);

  // Main 60-120fps requestAnimationFrame rendering engine with 2D momentum inertia & multi-pane sync
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    chartCanvasRegistry.set(pane.id, canvas);
    chartViewportRegistry.set(pane.id, () => {
      const cam = camRef.current;
      const curAuto = propsRef.current.pane.autoScale;
      return {
        rightOffset: cam.rightOffset,
        barSpacing: cam.barSpacing,
        manualPriceMin: curAuto ? null : (cam.manualPriceMin ?? lastComputedRangeRef.current.minP),
        manualPriceMax: curAuto ? null : (cam.manualPriceMax ?? lastComputedRangeRef.current.maxP),
        autoScale: curAuto,
      };
    });

    let rafId = 0;
    let cssW = container.clientWidth;
    let cssH = container.clientHeight;

    const syncCanvasSize = () => {
      if (!container || !canvas) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      cssW = container.clientWidth;
      cssH = container.clientHeight;
      canvas.width = Math.max(1, Math.floor(cssW * dpr));
      canvas.height = Math.max(1, Math.floor(cssH * dpr));
      if (pendingDefaultFitRef.current && cssW > 0) {
        const chartW = Math.max(80, cssW - PRICE_AXIS_WIDTH);
        camRef.current.barSpacing = getDefaultBarSpacing(propsRef.current.pane.timeframe, chartW);
        camRef.current.rightOffset = DEFAULT_RIGHT_OFFSET_BARS;
        pendingDefaultFitRef.current = false;
      }
      dirtyRef.current = true;
    };

    syncCanvasSize();
    const ro = new ResizeObserver(syncCanvasSize);
    ro.observe(container);

    const drawFrame = () => {
      const cam = camRef.current;
      const curPane = propsRef.current.pane;

      // Apply smooth 2D momentum / inertia after pointer or touch release
      if (cam.dragMode === 'none' && cam.touchMode === 'none') {
        if (Math.abs(cam.velocityX) > 0.08) {
          cam.rightOffset -= cam.velocityX / cam.barSpacing;
          cam.velocityX *= MOMENTUM_FRICTION;
          dirtyRef.current = true;
        } else if (cam.velocityX !== 0) {
          cam.velocityX = 0;
        }

        if (
          !curPane.autoScale &&
          cam.manualPriceMin !== null &&
          cam.manualPriceMax !== null &&
          Math.abs(cam.velocityY) > 0.08
        ) {
          const { innerH } = getLayoutMetrics(cssW, cssH);
          const shifted = shiftPriceRangeByPixels(
            cam.manualPriceMin,
            cam.manualPriceMax,
            cam.velocityY,
            innerH,
            curPane.logScale
          );
          cam.manualPriceMin = shifted.minP;
          cam.manualPriceMax = shifted.maxP;
          cam.velocityY *= MOMENTUM_FRICTION;
          dirtyRef.current = true;
        } else if (cam.velocityY !== 0) {
          cam.velocityY = 0;
        }
      }

      if (dirtyRef.current) {
        dirtyRef.current = false;
        renderCanvas(canvas, cssW, cssH);
      }
      rafId = requestAnimationFrame(drawFrame);
    };

    const renderCanvas = (cvs: HTMLCanvasElement, width: number, height: number) => {
      const ctx = cvs.getContext('2d');
      if (!ctx || width <= 0 || height <= 0) return;

      const dpr = cvs.width / width;
      ctx.save();
      ctx.scale(dpr, dpr);

      const {
        pane: curPane,
        colors: col,
        theme: curTheme,
        drawingsHidden: hideDraw,
        selectedDrawingId: selDrawId,
        lastBacktest: bt,
      } = propsRef.current;
      const cam = camRef.current;
      const arr = renderSeriesRef.current;
      const rawBars = barsRef.current;
      const n = arr.length;

      const isLight = curTheme === 'light';
      const axisTextColor = isLight ? '#475569' : '#8B9BB4';
      const borderColor = isLight ? '#E2E8F0' : '#1E293B';

      ctx.fillStyle = col.background;
      ctx.fillRect(0, 0, width, height);

      if (n === 0) {
        ctx.restore();
        return;
      }

      const { chartW, mainH, subPanes } = getLayoutMetrics(width, height);

      // O(1) visible data windowing (maintains 60-120fps even at 100,000+ bars)
      const visibleBarsCount = Math.ceil(chartW / cam.barSpacing) + 4;
      const rightIdx = Math.min(n - 1, Math.ceil(n - 1 + cam.rightOffset));
      const leftIdx = Math.max(0, Math.floor(rightIdx - visibleBarsCount));
      const startI = Math.max(0, leftIdx);
      const endI = Math.min(n - 1, Math.max(startI, rightIdx));

      if (startI < 60) {
        maybeTriggerProgressiveBackfill(startI);
      }

      // Compute visible bar min/max + volume max
      let minP = Infinity;
      let maxP = -Infinity;
      let maxVol = 0;
      for (let i = startI; i <= endI; i++) {
        const b = arr[i];
        if (b.low < minP) minP = b.low;
        if (b.high > maxP) maxP = b.high;
        if (b.volume > maxVol) maxVol = b.volume;
      }

      const overlays = indicatorOutputsRef.current.filter((o) => o.overlay);
      if (curPane.autoScale) {
        for (const ov of overlays) {
          for (const s of ov.series) {
            for (let i = startI; i <= endI; i++) {
              const v = s.values[i];
              if (Number.isFinite(v)) {
                if (v < minP) minP = v;
                if (v > maxP) maxP = v;
              }
            }
          }
        }
        if (curPane.customScriptOutputs) {
          for (const sp of curPane.customScriptOutputs) {
            if (!sp.overlay) continue;
            for (let i = startI; i <= endI; i++) {
              const v = sp.values[i];
              if (Number.isFinite(v)) {
                if (v < minP) minP = v;
                if (v > maxP) maxP = v;
              }
            }
          }
        }
      }

      if (!Number.isFinite(minP) || !Number.isFinite(maxP) || maxP <= minP) {
        const ref = arr[endI]?.close || 100;
        minP = ref * 0.98;
        maxP = ref * 1.02;
      }

      const pad = (maxP - minP) * 0.08;
      if ((!curPane.autoScale || cam.dragMode === 'zoomPriceOnly') && cam.manualPriceMin !== null && cam.manualPriceMax !== null) {
        minP = cam.manualPriceMin;
        maxP = cam.manualPriceMax;
      } else {
        minP = Math.max(1e-8, minP - pad);
        maxP = maxP + pad;
      }

      lastComputedRangeRef.current = { minP, maxP };
      const vp = makeTransform(width, height);
      const indexToX = (idx: number) => chartW - (n - 1 - idx + cam.rightOffset) * cam.barSpacing;

      // ── 1. Grid Lines (Synchronized vertical time grid across main + all sub-panes) ──
      const priceStep = niceStep(maxP - minP, Math.floor(mainH / 52));
      const firstTick = Math.ceil(minP / priceStep) * priceStep;

      if (curPane.showGrid) {
        ctx.strokeStyle = col.grid;
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let p = firstTick; p <= maxP; p += priceStep) {
          const y = Math.round(vp.priceToY(p)) + 0.5;
          if (y > 4 && y < mainH - 4) {
            ctx.moveTo(0, y);
            ctx.lineTo(chartW, y);
          }
        }
        const labelSpacingPx = 110;
        const barStep = Math.max(1, Math.round(labelSpacingPx / cam.barSpacing));
        const firstBarTick = Math.floor(startI / barStep) * barStep;
        for (let i = firstBarTick; i <= endI; i += barStep) {
          if (i < 0 || i >= n) continue;
          const x = Math.round(indexToX(i)) + 0.5;
          if (x > 0 && x < chartW) {
            ctx.moveTo(x, 0);
            ctx.lineTo(x, height - TIME_AXIS_HEIGHT);
          }
        }
        ctx.stroke();
      }

      // Clip to main price pane
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, chartW, mainH);
      ctx.clip();

      // Subtle centered Bar Replay watermark behind candles
      const curReplay = propsRef.current.replay;
      const isThisReplayPane = curReplay.active && curReplay.chartId === curPane.id;
      const isThisReplaySliced = isThisReplayPane && !curReplay.selectingBar && curReplay.cutTime !== null;
      if (isThisReplaySliced) {
        ctx.save();
        ctx.fillStyle = isLight ? 'rgba(15, 23, 42, 0.08)' : 'rgba(148, 163, 184, 0.09)';
        ctx.font = '700 38px "Plus Jakarta Sans", system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('Replay', chartW * 0.5, mainH * 0.52);
        ctx.restore();
      }

      // ── 2. Visible Range Volume Profile (Throttled Off-thread Web Worker) ─
      if (curPane.showVolumeProfile) {
        const rangeKey = `${startI}:${endI}`;
        const fullKey = `${dataVersionRef.current}:${rangeKey}`;
        const now = performance.now();
        const rangeChanged = !vpCacheRef.current.key.endsWith(`:${rangeKey}`);
        const shouldCompute =
          vpCacheRef.current.key !== fullKey &&
          vpCacheRef.current.pendingKey !== fullKey &&
          (rangeChanged || now - vpCacheRef.current.lastRequestedAt > 450);

        if (shouldCompute) {
          vpCacheRef.current.pendingKey = fullKey;
          vpCacheRef.current.lastRequestedAt = now;
          quantWorkerClient.computeVolumeProfile(rawBars, startI, endI, 36).then((vpRes) => {
            if (vpCacheRef.current.pendingKey === fullKey) {
              vpCacheRef.current = {
                key: fullKey,
                pendingKey: fullKey,
                lastRequestedAt: now,
                data: vpRes,
              };
              dirtyRef.current = true;
            }
          });
        }
        const vpRes = vpCacheRef.current.data;
        if (vpRes && vpRes.maxVol > 0) {
          const maxBarW = Math.min(130, chartW * 0.22);
          const yVah = vp.priceToY(vpRes.vahPrice);
          const yVal = vp.priceToY(vpRes.valPrice);
          ctx.fillStyle = isLight ? 'rgba(59,130,246,0.05)' : 'rgba(59,130,246,0.07)';
          ctx.fillRect(chartW - maxBarW, Math.min(yVah, yVal), maxBarW, Math.abs(yVal - yVah));

          for (const bkt of vpRes.buckets) {
            const yTop = vp.priceToY(bkt.priceHigh);
            const yBot = vp.priceToY(bkt.priceLow);
            const bh = Math.max(1.5, Math.abs(yBot - yTop) - 1);
            const totalW = (bkt.totalVol / vpRes.maxVol) * maxBarW;
            const buyW = bkt.totalVol > 0 ? (bkt.buyVol / bkt.totalVol) * totalW : 0;
            const sellW = totalW - buyW;
            ctx.fillStyle = 'rgba(14, 203, 129, 0.28)';
            ctx.fillRect(chartW - totalW, Math.min(yTop, yBot), buyW, bh);
            ctx.fillStyle = 'rgba(246, 70, 93, 0.28)';
            ctx.fillRect(chartW - sellW, Math.min(yTop, yBot), sellW, bh);
          }

          const yPoc = Math.round(vp.priceToY(vpRes.pocPrice)) + 0.5;
          ctx.strokeStyle = '#F59E0B';
          ctx.lineWidth = 1.25;
          ctx.setLineDash([5, 3]);
          ctx.beginPath();
          ctx.moveTo(0, yPoc);
          ctx.lineTo(chartW, yPoc);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }

      // ── 3. Bottom Volume Histogram (hidden cleanly when provider reports no volume) ─
      if (curPane.showVolume && hasSeriesVolumeRef.current && maxVol > 0) {
        const volMaxH = mainH * 0.17;
        const bw = Math.max(1, cam.barSpacing * 0.65);
        for (let i = startI; i <= endI; i++) {
          const b = arr[i];
          if (b.volume <= 0) continue;
          const x = Math.round(indexToX(i) * dpr) / dpr;
          const vh = (b.volume / maxVol) * volMaxH;
          ctx.fillStyle = b.close >= b.open ? `${col.bullCandle}33` : `${col.bearCandle}33`;
          ctx.fillRect(x - bw * 0.5, mainH - vh, bw, vh);
        }
      }

      // ── 4. Primary Price Series (8 chart types) ──────────────────────
      const bw = Math.max(1, Math.min(cam.barSpacing * 0.72, cam.barSpacing - 1.5));

      if (curPane.seriesType === 'line' || curPane.seriesType === 'area') {
        ctx.beginPath();
        for (let i = startI; i <= endI; i++) {
          const x = indexToX(i);
          const y = vp.priceToY(arr[i].close);
          if (i === startI) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = col.accent;
        ctx.lineWidth = 2;
        ctx.stroke();

        if (curPane.seriesType === 'area') {
          const lastX = indexToX(endI);
          const firstX = indexToX(startI);
          ctx.lineTo(lastX, mainH);
          ctx.lineTo(firstX, mainH);
          ctx.closePath();
          const grad = ctx.createLinearGradient(0, 0, 0, mainH);
          grad.addColorStop(0, `${col.accent}42`);
          grad.addColorStop(1, `${col.accent}02`);
          ctx.fillStyle = grad;
          ctx.fill();
        }
      } else if (curPane.seriesType === 'baseline') {
        const baseVal = (minP + maxP) * 0.5;
        const baseY = vp.priceToY(baseVal);
        ctx.strokeStyle = isLight ? '#94A3B8' : '#475569';
        ctx.setLineDash([4, 4]);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, baseY);
        ctx.lineTo(chartW, baseY);
        ctx.stroke();
        ctx.setLineDash([]);

        // Draw smooth above-baseline (bull) and below-baseline (bear) fills + split-crossing strokes
        if (endI > startI) {
          // Bull area clipped above baseline
          ctx.save();
          ctx.beginPath();
          ctx.rect(0, 0, chartW, Math.max(0, baseY));
          ctx.clip();
          ctx.beginPath();
          ctx.moveTo(indexToX(startI), baseY);
          for (let i = startI; i <= endI; i++) ctx.lineTo(indexToX(i), vp.priceToY(arr[i].close));
          ctx.lineTo(indexToX(endI), baseY);
          ctx.closePath();
          const upGrad = ctx.createLinearGradient(0, 0, 0, Math.max(1, baseY));
          upGrad.addColorStop(0, `${col.bullCandle}40`);
          upGrad.addColorStop(1, `${col.bullCandle}04`);
          ctx.fillStyle = upGrad;
          ctx.fill();
          ctx.restore();

          // Bear area clipped below baseline
          ctx.save();
          ctx.beginPath();
          ctx.rect(0, baseY, chartW, Math.max(0, mainH - baseY));
          ctx.clip();
          ctx.beginPath();
          ctx.moveTo(indexToX(startI), baseY);
          for (let i = startI; i <= endI; i++) ctx.lineTo(indexToX(i), vp.priceToY(arr[i].close));
          ctx.lineTo(indexToX(endI), baseY);
          ctx.closePath();
          const dnGrad = ctx.createLinearGradient(0, baseY, 0, Math.max(baseY + 1, mainH));
          dnGrad.addColorStop(0, `${col.bearCandle}04`);
          dnGrad.addColorStop(1, `${col.bearCandle}40`);
          ctx.fillStyle = dnGrad;
          ctx.fill();
          ctx.restore();

          ctx.lineWidth = 2;
          for (let i = startI + 1; i <= endI; i++) {
            const c0 = arr[i - 1].close;
            const c1 = arr[i].close;
            const x0 = indexToX(i - 1);
            const y0 = vp.priceToY(c0);
            const x1 = indexToX(i);
            const y1 = vp.priceToY(c1);
            if ((c0 >= baseVal && c1 >= baseVal) || (c0 < baseVal && c1 < baseVal)) {
              ctx.strokeStyle = c1 >= baseVal ? col.bullCandle : col.bearCandle;
              ctx.beginPath();
              ctx.moveTo(x0, y0);
              ctx.lineTo(x1, y1);
              ctx.stroke();
            } else {
              // Exact crossing point split
              const t = (baseVal - c0) / (c1 - c0);
              const xm = x0 + (x1 - x0) * t;
              ctx.strokeStyle = c0 >= baseVal ? col.bullCandle : col.bearCandle;
              ctx.beginPath();
              ctx.moveTo(x0, y0);
              ctx.lineTo(xm, baseY);
              ctx.stroke();
              ctx.strokeStyle = c1 >= baseVal ? col.bullCandle : col.bearCandle;
              ctx.beginPath();
              ctx.moveTo(xm, baseY);
              ctx.lineTo(x1, y1);
              ctx.stroke();
            }
          }
        }
      } else if (curPane.seriesType === 'bar') {
        ctx.lineWidth = Math.max(1, Math.min(2, bw * 0.25));
        const tickW = Math.max(2, bw * 0.5);
        for (let i = startI; i <= endI; i++) {
          const b = arr[i];
          const x = Math.round(indexToX(i)) + 0.5;
          ctx.strokeStyle = b.close >= b.open ? col.bullCandle : col.bearCandle;
          ctx.beginPath();
          ctx.moveTo(x, vp.priceToY(b.high));
          ctx.lineTo(x, vp.priceToY(b.low));
          const yo = vp.priceToY(b.open);
          const yc = vp.priceToY(b.close);
          ctx.moveTo(x - tickW, yo);
          ctx.lineTo(x, yo);
          ctx.moveTo(x, yc);
          ctx.lineTo(x + tickW, yc);
          ctx.stroke();
        }
      } else if (curPane.seriesType === 'footprint') {
        // Honest Order Flow / Volume Delta Candles (uses real Binance taker buyVolume; zero fabricated L2 rows)
        const detailed = cam.barSpacing >= 38;
        let hasDeltaData = false;
        for (let i = startI; i <= endI; i++) {
          const b = arr[i];
          const x = indexToX(i);
          const yH = vp.priceToY(b.high);
          const yL = vp.priceToY(b.low);
          const yO = vp.priceToY(b.open);
          const yC = vp.priceToY(b.close);
          const isBull = b.close >= b.open;
          const hasRealBuyVol = b.buyVolume !== undefined && b.buyVolume > 0 && b.volume > 0;
          if (hasRealBuyVol) hasDeltaData = true;
          const buyV = hasRealBuyVol ? Math.min(b.volume, b.buyVolume!) : 0;
          const sellV = hasRealBuyVol ? Math.max(0, b.volume - buyV) : 0;
          const delta = buyV - sellV;
          const buyPct = hasRealBuyVol && b.volume > 0 ? buyV / b.volume : isBull ? 1 : 0;

          if (!detailed || !hasRealBuyVol) {
            ctx.strokeStyle = isBull ? col.bullWick : col.bearWick;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(Math.round(x) + 0.5, yH);
            ctx.lineTo(Math.round(x) + 0.5, yL);
            ctx.stroke();
            const bodyTop = Math.min(yO, yC);
            const bodyH = Math.max(2, Math.abs(yC - yO));
            if (hasRealBuyVol) {
              // Split candle body horizontally by real Buy vs Sell volume share
              const buyW = bw * buyPct;
              ctx.fillStyle = col.bullCandle;
              ctx.fillRect(x - bw * 0.5, bodyTop, buyW, bodyH);
              ctx.fillStyle = col.bearCandle;
              ctx.fillRect(x - bw * 0.5 + buyW, bodyTop, Math.max(0, bw - buyW), bodyH);
            } else {
              ctx.fillStyle = isBull ? col.bullCandle : col.bearCandle;
              ctx.fillRect(x - bw * 0.5, bodyTop, bw, bodyH);
            }
          } else {
            const halfW = cam.barSpacing * 0.44;
            const boxW = halfW * 2;
            const bodyTop = Math.min(yO, yC);
            const bodyH = Math.max(4, Math.abs(yC - yO));
            // Wick
            ctx.strokeStyle = isBull ? col.bullWick : col.bearWick;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(Math.round(x) + 0.5, yH);
            ctx.lineTo(Math.round(x) + 0.5, yL);
            ctx.stroke();
            // Real candle body with Buy/Sell proportion bar
            ctx.fillStyle = delta >= 0 ? 'rgba(14,203,129,0.20)' : 'rgba(246,70,93,0.20)';
            ctx.fillRect(x - halfW, bodyTop, boxW, bodyH);
            ctx.strokeStyle = isBull ? col.bullCandle : col.bearCandle;
            ctx.strokeRect(x - halfW + 0.5, bodyTop + 0.5, Math.max(1, boxW - 1), Math.max(1, bodyH - 1));
            // Real Buy / Sell horizontal imbalance meter at candle close
            const barY = Math.min(yL + 4, mainH - 22);
            const buyBarW = Math.round(boxW * buyPct);
            ctx.fillStyle = col.bullCandle;
            ctx.fillRect(x - halfW, barY, buyBarW, 4);
            ctx.fillStyle = col.bearCandle;
            ctx.fillRect(x - halfW + buyBarW, barY, Math.max(0, boxW - buyBarW), 4);
            // Real net delta readout
            ctx.font = '600 9px "IBM Plex Mono", monospace';
            ctx.fillStyle = delta >= 0 ? col.bullCandle : col.bearCandle;
            const deltaTxt = `${delta >= 0 ? '+' : '-'}${formatCompactVolume(Math.abs(delta))}`;
            ctx.fillText(deltaTxt, x - halfW + 1, barY + 14);
          }
        }
        if (!hasDeltaData) {
          ctx.font = '500 10px "Plus Jakarta Sans", sans-serif';
          ctx.fillStyle = axisTextColor;
          ctx.fillText('Order Flow Delta requires live taker buy/sell feed (available on Crypto pairs)', 10, mainH - 10);
        }
      } else {
        const isHollow = curPane.seriesType === 'hollow';
        const flatColor = isLight ? '#64748B' : '#94A3B8';
        // Crisp device-pixel candle geometry:
        // - Body width = max(3, barSpacing * 0.72) device pixels (and >= 3px wide), parity-matched to centered 1px wick
        // - 1px centered wick connecting high to low continuously through the body
        // - Doji (< 1px body): 1px horizontal tick at close, centered on wick, >= 60% of body width
        const wickWDev = Math.max(1, Math.round(dpr));
        let bodyWDev = Math.max(3, Math.round(Math.max(3, cam.barSpacing * 0.72) * dpr));
        if (bodyWDev % 2 !== wickWDev % 2) bodyWDev += 1;
        let dojiWDev = Math.max(3, Math.round(bodyWDev * 0.85));
        if (dojiWDev % 2 !== wickWDev % 2) dojiWDev += 1;

        const wickW = wickWDev / dpr;
        const bodyW = bodyWDev / dpr;
        const dojiW = dojiWDev / dpr;
        const onePx = wickWDev / dpr;

        for (let i = startI; i <= endI; i++) {
          const b = arr[i];
          const cxDev = Math.round(indexToX(i) * dpr);
          const wickLeft = (cxDev - Math.floor(wickWDev / 2)) / dpr;
          const bodyLeft = (cxDev - Math.floor(bodyWDev / 2)) / dpr;
          const dojiLeft = (cxDev - Math.floor(dojiWDev / 2)) / dpr;

          const yH = vp.priceToY(b.high);
          const yL = vp.priceToY(b.low);
          const yO = vp.priceToY(b.open);
          const yC = vp.priceToY(b.close);

          const yHDev = Math.round(yH * dpr);
          const yLDev = Math.round(yL * dpr);
          const yTopDev = Math.round(Math.min(yO, yC) * dpr);
          const yBotDev = Math.round(Math.max(yO, yC) * dpr);
          const yCloseDev = Math.round(yC * dpr);

          const isFlat = b.close === b.open;
          const isBull = b.close > b.open;
          const bodyColor = isFlat ? flatColor : isBull ? col.bullCandle : col.bearCandle;
          const wickColor = isFlat ? flatColor : isBull ? col.bullWick : col.bearWick;

          ctx.fillStyle = wickColor;
          ctx.fillRect(wickLeft, yHDev / dpr, wickW, Math.max(onePx, (yLDev - yHDev) / dpr));

          const rawBodyH = Math.abs(yC - yO);
          if (rawBodyH < 1) {
            ctx.fillStyle = bodyColor;
            ctx.fillRect(dojiLeft, yCloseDev / dpr, dojiW, onePx);
          } else {
            const bodyTop = yTopDev / dpr;
            const bodyH = Math.max(onePx, (yBotDev - yTopDev) / dpr);
            if (isHollow && isBull) {
              ctx.fillStyle = col.background;
              ctx.fillRect(bodyLeft, bodyTop, bodyW, bodyH);
              ctx.strokeStyle = col.bullCandle;
              ctx.lineWidth = onePx;
              ctx.strokeRect(
                bodyLeft + onePx * 0.5,
                bodyTop + onePx * 0.5,
                Math.max(onePx, bodyW - onePx),
                Math.max(onePx, bodyH - onePx)
              );
            } else {
              ctx.fillStyle = bodyColor;
              ctx.fillRect(bodyLeft, bodyTop, bodyW, bodyH);
            }
          }
        }
      }

      // ── 5. Overlay Indicators + KestrelScript Plots ──────────────────
      for (const ov of overlays) {
        ov.series.forEach((s) => {
          if (s.fillToSeriesIndex !== undefined && s.fillColor && ov.series[s.fillToSeriesIndex]) {
            const target = ov.series[s.fillToSeriesIndex];
            if (s.bearFillColor) {
              // Dynamic bull/bear cloud fill (e.g., Ichimoku Kumo: green when Span A >= Span B, red when Span A < Span B)
              for (let i = startI + 1; i <= endI; i++) {
                const a0 = s.values[i - 1];
                const b0 = target.values[i - 1];
                const a1 = s.values[i];
                const b1 = target.values[i];
                if (!Number.isFinite(a0) || !Number.isFinite(b0) || !Number.isFinite(a1) || !Number.isFinite(b1)) {
                  continue;
                }
                const x0 = indexToX(i - 1);
                const x1 = indexToX(i);
                const ya0 = vp.priceToY(a0);
                const yb0 = vp.priceToY(b0);
                const ya1 = vp.priceToY(a1);
                const yb1 = vp.priceToY(b1);
                const d0 = a0 - b0;
                const d1 = a1 - b1;
                if ((d0 >= 0 && d1 >= 0) || (d0 < 0 && d1 < 0)) {
                  ctx.beginPath();
                  ctx.moveTo(x0, ya0);
                  ctx.lineTo(x1, ya1);
                  ctx.lineTo(x1, yb1);
                  ctx.lineTo(x0, yb0);
                  ctx.closePath();
                  ctx.fillStyle = d1 >= 0 ? s.fillColor : s.bearFillColor;
                  ctx.fill();
                } else {
                  const t = d0 / (d0 - d1);
                  const xm = x0 + (x1 - x0) * t;
                  const ym = ya0 + (ya1 - ya0) * t;
                  ctx.beginPath();
                  ctx.moveTo(x0, ya0);
                  ctx.lineTo(xm, ym);
                  ctx.lineTo(x0, yb0);
                  ctx.closePath();
                  ctx.fillStyle = d0 >= 0 ? s.fillColor : s.bearFillColor;
                  ctx.fill();
                  ctx.beginPath();
                  ctx.moveTo(xm, ym);
                  ctx.lineTo(x1, ya1);
                  ctx.lineTo(x1, yb1);
                  ctx.closePath();
                  ctx.fillStyle = d1 >= 0 ? s.fillColor : s.bearFillColor;
                  ctx.fill();
                }
              }
            } else {
              ctx.beginPath();
              let started = false;
              for (let i = startI; i <= endI; i++) {
                const v1 = s.values[i];
                const v2 = target.values[i];
                if (Number.isFinite(v1) && Number.isFinite(v2)) {
                  const x = indexToX(i);
                  const y = vp.priceToY(v1);
                  if (!started) {
                    ctx.moveTo(x, y);
                    started = true;
                  } else {
                    ctx.lineTo(x, y);
                  }
                }
              }
              for (let i = endI; i >= startI; i--) {
                const v1 = s.values[i];
                const v2 = target.values[i];
                if (Number.isFinite(v1) && Number.isFinite(v2)) {
                  ctx.lineTo(indexToX(i), vp.priceToY(v2));
                }
              }
              if (started) {
                ctx.closePath();
                ctx.fillStyle = s.fillColor;
                ctx.fill();
              }
            }
          }
        });

        for (const s of ov.series) {
          ctx.strokeStyle = s.color;
          ctx.fillStyle = s.color;
          ctx.lineWidth = s.lineWidth ?? 1.5;
          ctx.setLineDash(s.dashed ? [4, 4] : []);

          if (s.type === 'dots') {
            for (let i = startI; i <= endI; i++) {
              const v = s.values[i];
              if (!Number.isFinite(v)) continue;
              ctx.beginPath();
              ctx.arc(indexToX(i), vp.priceToY(v), 2.1, 0, Math.PI * 2);
              ctx.fill();
            }
          } else {
            ctx.beginPath();
            let penDown = false;
            for (let i = startI; i <= endI; i++) {
              const v = s.values[i];
              if (!Number.isFinite(v)) {
                penDown = false;
                continue;
              }
              const x = indexToX(i);
              const y = vp.priceToY(v);
              if (!penDown) {
                ctx.moveTo(x, y);
                penDown = true;
              } else if (s.type === 'step') {
                ctx.lineTo(x, vp.priceToY(s.values[i - 1]));
                ctx.lineTo(x, y);
              } else {
                ctx.lineTo(x, y);
              }
            }
            ctx.stroke();
          }
          ctx.setLineDash([]);
        }
      }

      if (curPane.customScriptOutputs) {
        for (const sp of curPane.customScriptOutputs) {
          if (!sp.overlay) continue;
          ctx.strokeStyle = sp.color;
          ctx.lineWidth = 1.75;
          ctx.beginPath();
          let penDown = false;
          for (let i = startI; i <= endI; i++) {
            const v = sp.values[i];
            if (!Number.isFinite(v)) {
              penDown = false;
              continue;
            }
            const x = indexToX(i);
            const y = vp.priceToY(v);
            if (!penDown) {
              ctx.moveTo(x, y);
              penDown = true;
            } else {
              ctx.lineTo(x, y);
            }
          }
          ctx.stroke();
        }
      }

      if (bt && bt.symbol === curPane.symbol && bt.timeframe === curPane.timeframe) {
        const stepSec = TIMEFRAME_SECONDS[curPane.timeframe] || 900;
        for (const sig of bt.signals) {
          const barIdx = Math.round(findBarIndexByTime(arr, sig.time, stepSec));
          if (barIdx < startI || barIdx > endI) continue;
          const b = arr[barIdx];
          if (!b) continue;
          const x = indexToX(barIdx);
          const isBuy = sig.type === 'buy';
          const y = isBuy ? vp.priceToY(b.low) + 12 : vp.priceToY(b.high) - 12;
          ctx.fillStyle = isBuy ? '#0ECB81' : '#F6465D';
          ctx.beginPath();
          if (isBuy) {
            ctx.moveTo(x, y - 6);
            ctx.lineTo(x - 5, y + 3);
            ctx.lineTo(x + 5, y + 3);
          } else {
            ctx.moveTo(x, y + 6);
            ctx.lineTo(x - 5, y - 3);
            ctx.lineTo(x + 5, y - 3);
          }
          ctx.closePath();
          ctx.fill();
        }
      }

      // ── 6. Vector Drawing Layer + Live Magnet Snap Ring ──────────────
      if (!hideDraw) {
        for (const d of curPane.drawings) {
          renderDrawing(ctx, d, vp, d.id === selDrawId, false);
        }
        if (cam.draftPoints.length > 0 && propsRef.current.activeTool !== 'cursor') {
          const previewPoints = [...cam.draftPoints];
          if (
            (cam.mouseInside || cam.dragMode === 'placing') &&
            cam.mouseX >= 0 &&
            cam.mouseX < chartW &&
            cam.mouseY >= 0 &&
            cam.mouseY < mainH &&
            cam.dragMode !== 'brush'
          ) {
            const snapped = snapPoint(cam.mouseX, cam.mouseY, width, height, vp);
            previewPoints.push(snapped.point);
          }
          const draftObj: DrawingObject = {
            id: 'draft',
            tool: propsRef.current.activeTool,
            points: previewPoints,
            color: col.accent,
            lineWidth: 1.5,
            lineStyle: 'solid',
            locked: false,
            visible: true,
          };
          renderDrawing(ctx, draftObj, vp, false, true);
        }

        // Visual magnet snap indicator ring while drawing tool is active, placing, or dragging a handle
        if (
          cam.magnetSnapCoord &&
          propsRef.current.magnetMode &&
          (propsRef.current.activeTool !== 'cursor' || cam.dragMode === 'drawing' || cam.dragMode === 'placing')
        ) {
          ctx.save();
          ctx.strokeStyle = col.accent;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(cam.magnetSnapCoord.x, cam.magnetSnapCoord.y, 6, 0, Math.PI * 2);
          ctx.stroke();
          ctx.fillStyle = `${col.accent}33`;
          ctx.fill();
          ctx.restore();
        }
      }

      // Live Last Price dashed horizontal line (plot only, stops before the right price scale)
      const lastBar = arr[n - 1];
      const rawLastY = vp.priceToY(lastBar.close);
      const lastY = Math.round(rawLastY) + 0.5;
      const lastColor = lastBar.close >= lastBar.open ? col.bullCandle : col.bearCandle;
      if (lastY >= 0 && lastY <= mainH) {
        ctx.strokeStyle = `${lastColor}99`;
        ctx.setLineDash([4, 3]);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, lastY);
        ctx.lineTo(chartW, lastY);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Bar Replay interactive bar-selection vertical blue scissor line & future shading
      if (isThisReplayPane && curReplay.selectingBar) {
        if (cam.mouseInside && cam.mouseX >= 0 && cam.mouseX < chartW && cam.mouseY >= 0 && cam.mouseY < mainH) {
          const selIdx = Math.max(
            0,
            Math.min(n - 1, Math.round(n - 1 + cam.rightOffset - (chartW - cam.mouseX) / cam.barSpacing))
          );
          const selX = Math.round(indexToX(selIdx)) + 0.5;
          if (selX < chartW) {
            ctx.fillStyle = isLight ? 'rgba(59, 130, 246, 0.09)' : 'rgba(59, 130, 246, 0.14)';
            ctx.fillRect(selX, 0, chartW - selX, mainH);
          }
          ctx.strokeStyle = '#3B82F6';
          ctx.lineWidth = 1.5;
          ctx.setLineDash([5, 4]);
          ctx.beginPath();
          ctx.moveTo(selX, 0);
          ctx.lineTo(selX, mainH);
          ctx.stroke();
          ctx.setLineDash([]);

          const selTime = arr[selIdx]?.time;
          const hintTxt = selTime
            ? `Click to start Replay · ${formatAxisTime(selTime, curPane.timeframe, true)}`
            : 'Click candle to start Replay';
          ctx.font = '600 11px "Plus Jakarta Sans", system-ui, sans-serif';
          const tw = ctx.measureText(hintTxt).width + 20;
          const bx = Math.max(8, Math.min(chartW - tw - 8, selX - tw * 0.5));
          const by = 12;
          ctx.fillStyle = '#2563EB';
          drawRoundedRect(ctx, bx, by, tw, 24, 6);
          ctx.fill();
          ctx.fillStyle = '#FFFFFF';
          ctx.textBaseline = 'middle';
          ctx.fillText(hintTxt, bx + 10, by + 12.5);
          ctx.textBaseline = 'alphabetic';
        } else {
          const hintTxt = 'Click or tap any candle to start Bar Replay';
          ctx.font = '600 11px "Plus Jakarta Sans", system-ui, sans-serif';
          const tw = ctx.measureText(hintTxt).width + 24;
          const bx = Math.max(8, (chartW - tw) * 0.5);
          const by = 12;
          ctx.fillStyle = '#2563EB';
          drawRoundedRect(ctx, bx, by, tw, 24, 6);
          ctx.fill();
          ctx.fillStyle = '#FFFFFF';
          ctx.textBaseline = 'middle';
          ctx.fillText(hintTxt, bx + 12, by + 12.5);
          ctx.textBaseline = 'alphabetic';
        }
      }

      ctx.restore(); // End main price pane clip

      // ── 7. Sub-Panes (Perfectly synced X-axis + interactive resizable dividers) ──
      const nextSubScales: SubPaneScale[] = [];
      subPanes.forEach((paneGeom, sIdx) => {
        const { output: sp, topY, height: subH } = paneGeom;
        const isDividerHot = cam.hoveredDividerIdx === sIdx || cam.resizingDividerIdx === sIdx;

        // Pane separator line (highlights smoothly on hover/drag)
        ctx.strokeStyle = isDividerHot ? col.accent : borderColor;
        ctx.lineWidth = isDividerHot ? 2 : 1;
        ctx.beginPath();
        ctx.moveTo(0, topY + 0.5);
        ctx.lineTo(width, topY + 0.5);
        ctx.stroke();

        // Compute sub-pane visible Y scale
        let sMin = Infinity;
        let sMax = -Infinity;
        for (const ser of sp.series) {
          for (let i = startI; i <= endI; i++) {
            const v = ser.values[i];
            if (Number.isFinite(v)) {
              if (v < sMin) sMin = v;
              if (v > sMax) sMax = v;
            }
          }
        }
        if (sp.referenceLines) {
          for (const rl of sp.referenceLines) {
            if (rl.value < sMin) sMin = rl.value;
            if (rl.value > sMax) sMax = rl.value;
          }
        }
        if (!Number.isFinite(sMin) || !Number.isFinite(sMax) || sMax <= sMin) {
          sMin = 0;
          sMax = 100;
        }
        const sPad = (sMax - sMin) * 0.14;
        sMin -= sPad;
        sMax += sPad;
        nextSubScales.push({ topY, height: subH, sMin, sMax });

        const valToSubY = (v: number) =>
          topY + 18 + (1 - (v - sMin) / Math.max(1e-9, sMax - sMin)) * Math.max(12, subH - 24);

        ctx.save();
        ctx.beginPath();
        ctx.rect(0, topY + 1, chartW, Math.max(1, subH - 1));
        ctx.clip();

        if (sp.referenceLines) {
          for (const rl of sp.referenceLines) {
            const ry = Math.round(valToSubY(rl.value)) + 0.5;
            ctx.strokeStyle = `${rl.color}55`;
            ctx.setLineDash(rl.dashed ? [3, 3] : []);
            ctx.beginPath();
            ctx.moveTo(0, ry);
            ctx.lineTo(chartW, ry);
            ctx.stroke();
          }
          ctx.setLineDash([]);
        }

        for (const ser of sp.series) {
          if (ser.type === 'histogram') {
            const zeroY = valToSubY(0);
            const hbw = Math.max(1, cam.barSpacing * 0.6);
            for (let i = startI; i <= endI; i++) {
              const v = ser.values[i];
              if (!Number.isFinite(v)) continue;
              const x = indexToX(i);
              const vy = valToSubY(v);
              ctx.fillStyle = v >= 0 ? `${ser.color}99` : `${ser.secondaryColor ?? '#F6465D'}99`;
              ctx.fillRect(x - hbw * 0.5, Math.min(vy, zeroY), hbw, Math.max(1, Math.abs(vy - zeroY)));
            }
          } else {
            ctx.strokeStyle = ser.color;
            ctx.lineWidth = ser.lineWidth ?? 1.5;
            ctx.beginPath();
            let penDown = false;
            for (let i = startI; i <= endI; i++) {
              const v = ser.values[i];
              if (!Number.isFinite(v)) {
                penDown = false;
                continue;
              }
              const x = indexToX(i);
              const y = valToSubY(v);
              if (!penDown) {
                ctx.moveTo(x, y);
                penDown = true;
              } else {
                ctx.lineTo(x, y);
              }
            }
            ctx.stroke();
          }
        }

        ctx.font = '500 10px "IBM Plex Mono", monospace';
        let lx = 10;
        ctx.fillStyle = axisTextColor;
        ctx.fillText(sp.label, lx, topY + 13);
        lx += ctx.measureText(sp.label).width + 10;
        const hoverI =
          cam.mouseInside && cam.mouseX < chartW
            ? Math.max(0, Math.min(n - 1, Math.round(n - 1 + cam.rightOffset - (chartW - cam.mouseX) / cam.barSpacing)))
            : n - 1;
        for (const ser of sp.series) {
          const val = ser.values[hoverI];
          if (Number.isFinite(val)) {
            const txt = `${ser.name} ${Math.abs(val) > 1000 ? formatCompactVolume(val) : val.toFixed(2)}`;
            ctx.fillStyle = ser.color;
            ctx.fillText(txt, lx, topY + 13);
            lx += ctx.measureText(txt).width + 10;
          }
        }
        ctx.restore();

        ctx.font = '400 10px "IBM Plex Mono", monospace';
        ctx.fillStyle = axisTextColor;
        ctx.fillText(Math.abs(sMax) > 1000 ? formatCompactVolume(sMax) : sMax.toFixed(1), chartW + 6, topY + 16);
        ctx.fillText(Math.abs(sMin) > 1000 ? formatCompactVolume(sMin) : sMin.toFixed(1), chartW + 6, topY + subH - 6);
      });
      subPaneScalesRef.current = nextSubScales;

      // ── 8. Right Price Axis & Bottom Time Axis Borders ───────────────
      if (cam.dragMode === 'zoomPriceOnly') {
        ctx.fillStyle = isLight ? 'rgba(59, 130, 246, 0.07)' : 'rgba(59, 130, 246, 0.1)';
        ctx.fillRect(chartW, 0, PRICE_AXIS_WIDTH, mainH);
      }
      ctx.strokeStyle = borderColor;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(chartW + 0.5, 0);
      ctx.lineTo(chartW + 0.5, height);
      ctx.moveTo(0, height - TIME_AXIS_HEIGHT + 0.5);
      ctx.lineTo(width, height - TIME_AXIS_HEIGHT + 0.5);
      ctx.stroke();
      if (cam.dragMode === 'zoomPriceOnly') {
        ctx.strokeStyle = col.accent;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(chartW + 0.5, 0);
        ctx.lineTo(chartW + 0.5, mainH);
        ctx.stroke();
      }

      // Compute right-scale Last Price pill geometry first so overlapping axis labels are omitted cleanly
      const feedMeta = marketDataHub.getFeedMeta(curPane.symbol);
      const countdown = isThisReplaySliced ? null : formatBarCountdown(lastBar.time, curPane.timeframe, feedMeta);
      const pillPad = 4;
      const badgeH = countdown ? 28 : 18;
      const showLastPill = mainH >= badgeH + pillPad * 2;
      const badgeY = Math.round(
        Math.max(pillPad, Math.min(mainH - badgeH - pillPad, rawLastY - badgeH * 0.5))
      );

      ctx.font = '400 10.5px "IBM Plex Mono", monospace';
      ctx.fillStyle = axisTextColor;
      for (let p = firstTick; p <= maxP; p += priceStep) {
        const y = vp.priceToY(p);
        if (y <= 10 || y >= mainH - 8) continue;
        // Never allow the last-price pill to sit on top of or obscure a price-scale grid label
        if (showLastPill && y + 6 >= badgeY - 3 && y - 6 <= badgeY + badgeH + 3) continue;
        ctx.fillText(formatPrice(p, curPane.symbol), chartW + 6, y + 3.5);
      }

      if (showLastPill) {
        const pillX = chartW + 3;
        const pillW = PRICE_AXIS_WIDTH - 6;
        const pillRadius = countdown ? 6 : 9;
        const priceTxt = formatPrice(lastBar.close, curPane.symbol);

        ctx.fillStyle = lastColor;
        drawRoundedRect(ctx, pillX, badgeY, pillW, badgeH, pillRadius);
        ctx.fill();

        ctx.save();
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#FFFFFF';
        ctx.font = '600 10.5px "IBM Plex Mono", monospace';
        const priceW = ctx.measureText(priceTxt).width;
        const priceX = pillX + Math.max(4, (pillW - priceW) * 0.5);
        if (countdown) {
          ctx.fillText(priceTxt, priceX, badgeY + 9.5);
          ctx.fillStyle = 'rgba(255,255,255,0.88)';
          ctx.font = '500 9px "IBM Plex Mono", monospace';
          const cdW = ctx.measureText(countdown).width;
          ctx.fillText(countdown, pillX + Math.max(4, (pillW - cdW) * 0.5), badgeY + 20.5);
        } else {
          ctx.fillText(priceTxt, priceX, badgeY + badgeH * 0.5 + 0.5);
        }
        ctx.restore();
      }

      // ── 9. Bottom Time Axis Labels (Bar-index spaced, real bar timestamps) ──
      const labelSpacingPx = 110;
      const barStep = Math.max(1, Math.round(labelSpacingPx / cam.barSpacing));
      const firstBarTick = Math.floor(startI / barStep) * barStep;
      ctx.font = '400 10.5px "IBM Plex Mono", monospace';
      ctx.fillStyle = axisTextColor;
      let prevUtcDayKey: string | null = null;
      let lastLabelRight = -Infinity;
      for (let i = firstBarTick; i <= endI; i += barStep) {
        if (i < 0 || i >= n) continue;
        const x = indexToX(i);
        if (x > 24 && x < chartW - 24) {
          const d = new Date(arr[i].time * 1000);
          const dayKey = `${d.getUTCFullYear()}-${d.getUTCMonth()}-${d.getUTCDate()}`;
          const showDate = prevUtcDayKey !== null && dayKey !== prevUtcDayKey;
          const txt = formatAxisTime(arr[i].time, curPane.timeframe, showDate);
          const tw = ctx.measureText(txt).width;
          const leftEdge = x - tw * 0.5;
          if (leftEdge >= lastLabelRight + 10 && x + tw * 0.5 < chartW - 4) {
            ctx.fillText(txt, leftEdge, height - 9);
            lastLabelRight = x + tw * 0.5;
            prevUtcDayKey = dayKey;
          }
        }
      }

      // ── 10. Cross-Pane Synchronized Crosshair + Right Axis Readout ───
      let crossX = -1;
      let crossY = -1;
      let crossTime: number | null = null;
      const isPanDragging =
        cam.dragMode === 'pan2d' ||
        cam.dragMode === 'zoomPriceOnly' ||
        cam.dragMode === 'panTimeOnly' ||
        cam.dragMode === 'resizePane';

      if (
        cam.mouseInside &&
        !isPanDragging &&
        cam.mouseX >= 0 &&
        cam.mouseX <= chartW &&
        cam.mouseY >= 0 &&
        cam.mouseY <= height - TIME_AXIS_HEIGHT
      ) {
        const idx = Math.round(n - 1 + cam.rightOffset - (chartW - cam.mouseX) / cam.barSpacing);
        crossX = indexToX(idx);
        crossY = cam.mouseY;
        const clamped = Math.max(0, Math.min(n - 1, idx));
        crossTime = arr[clamped]?.time ?? vp.xToTime(crossX);
      } else if (cam.externalCrosshairTime !== null) {
        crossX = vp.timeToX(cam.externalCrosshairTime);
        crossTime = cam.externalCrosshairTime;
      }

      if (crossX >= 0 && crossX <= chartW) {
        ctx.strokeStyle = col.crosshair;
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        // Vertical line extends continuously across main price pane AND all indicator sub-panes
        ctx.moveTo(Math.round(crossX) + 0.5, 0);
        ctx.lineTo(Math.round(crossX) + 0.5, height - TIME_AXIS_HEIGHT);
        if (crossY >= 0 && crossY <= height - TIME_AXIS_HEIGHT) {
          ctx.moveTo(0, Math.round(crossY) + 0.5);
          ctx.lineTo(chartW, Math.round(crossY) + 0.5);
        }
        ctx.stroke();
        ctx.setLineDash([]);

        const tagBg = isLight ? '#0F172A' : '#1E293B';
        const tagBorder = isLight ? '#334155' : '#475569';

        // Right-axis crosshair value badge (Main Price Pane OR Active Sub-Pane!)
        if (crossY >= 0 && crossY <= mainH) {
          const hoveredPrice = vp.yToPrice(crossY);
          const tagY = Math.max(2, Math.min(mainH - 21, crossY - 9.5));
          ctx.fillStyle = tagBg;
          ctx.strokeStyle = tagBorder;
          ctx.lineWidth = 1;
          drawRoundedRect(ctx, chartW + 2, tagY, PRICE_AXIS_WIDTH - 4, 19, 3);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#F8FAFC';
          ctx.font = '500 10.5px "IBM Plex Mono", monospace';
          ctx.fillText(formatPrice(hoveredPrice, curPane.symbol), chartW + 7, tagY + 13);
        } else if (crossY > mainH && crossY <= height - TIME_AXIS_HEIGHT) {
          const hitSub = nextSubScales.find((s) => crossY >= s.topY && crossY <= s.topY + s.height);
          if (hitSub) {
            const innerSubH = Math.max(12, hitSub.height - 24);
            const ratio = 1 - (crossY - (hitSub.topY + 18)) / innerSubH;
            const subVal = hitSub.sMin + ratio * (hitSub.sMax - hitSub.sMin);
            const lbl = Math.abs(subVal) > 1000 ? formatCompactVolume(subVal) : subVal.toFixed(2);
            const tagY = Math.max(hitSub.topY + 2, Math.min(hitSub.topY + hitSub.height - 21, crossY - 9.5));
            ctx.fillStyle = tagBg;
            ctx.strokeStyle = tagBorder;
            ctx.lineWidth = 1;
            drawRoundedRect(ctx, chartW + 2, tagY, PRICE_AXIS_WIDTH - 4, 19, 3);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = '#F8FAFC';
            ctx.font = '500 10px "IBM Plex Mono", monospace';
            ctx.fillText(lbl, chartW + 7, tagY + 13);
          }
        }

        // Bottom time axis crosshair timestamp badge
        if (crossTime !== null) {
          const timeLbl = formatAxisTime(crossTime, curPane.timeframe);
          ctx.font = '500 10.5px "IBM Plex Mono", monospace';
          const tw = ctx.measureText(timeLbl).width + 14;
          const bx = Math.max(2, Math.min(chartW - tw, crossX - tw * 0.5));
          const by = height - TIME_AXIS_HEIGHT + 3;
          ctx.fillStyle = tagBg;
          ctx.strokeStyle = tagBorder;
          ctx.lineWidth = 1;
          drawRoundedRect(ctx, bx, by, tw, 20, 3);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#F8FAFC';
          ctx.fillText(timeLbl, bx + 7, height - 9);
        }
      }

      ctx.restore();
    };

    rafId = requestAnimationFrame(drawFrame);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      chartCanvasRegistry.delete(pane.id);
      chartViewportRegistry.delete(pane.id);
    };
  }, [pane.id, getLayoutMetrics, makeTransform, maybeTriggerProgressiveBackfill, snapPoint]);

  /** Updates native canvas cursor cleanly without React re-renders */
  const syncCursor = useCallback(
    (x: number, y: number, width: number, height: number) => {
      const cvs = canvasRef.current;
      if (!cvs) return;
      const cam = camRef.current;
      const { chartW, mainH } = getLayoutMetrics(width, height);
      const { pane: curPane, activeTool: curTool, drawingsHidden: hideDraw } = propsRef.current;

      if (cam.dragMode === 'zoomPriceOnly') {
        cvs.style.cursor = 'ns-resize';
      } else if (cam.dragMode === 'pan2d' || cam.dragMode === 'panTimeOnly') {
        cvs.style.cursor = 'grabbing';
      } else if (cam.dragMode === 'resizePane') {
        cvs.style.cursor = 'row-resize';
      } else if (cam.dragMode === 'drawing') {
        cvs.style.cursor = 'move';
      } else if (cam.dragMode === 'placing' || cam.dragMode === 'brush') {
        cvs.style.cursor = 'crosshair';
      } else if (cam.spacePressed) {
        cvs.style.cursor = 'grab';
      } else if (x < chartW && findDividerAtY(y, width, height) !== -1) {
        cvs.style.cursor = 'row-resize';
      } else if (x >= chartW && y <= mainH) {
        cvs.style.cursor = 'ns-resize';
      } else if (y >= height - TIME_AXIS_HEIGHT && x < chartW) {
        cvs.style.cursor = 'ew-resize';
      } else if (curTool === 'cursor' && !hideDraw && x >= 0 && x < chartW && y >= 0 && y < mainH && curPane.drawings.length > 0) {
        const vp = makeTransform(width, height);
        let hoveredHit: { hit: boolean; handleIndex: number | null } | null = null;
        for (let i = curPane.drawings.length - 1; i >= 0; i--) {
          const res = hitTestDrawing(curPane.drawings[i], x, y, vp);
          if (res.hit) {
            hoveredHit = res;
            break;
          }
        }
        cvs.style.cursor = hoveredHit ? (hoveredHit.handleIndex !== null ? 'pointer' : 'move') : 'crosshair';
      } else {
        cvs.style.cursor = 'crosshair';
      }
    },
    [findDividerAtY, getLayoutMetrics, makeTransform]
  );

  // ── Non-Passive Native Wheel Listener ──────────────────────────────────
  // - Over Price Scale (right axis) -> zoom ONLY price axis (anchored at mouseY)
  // - Over Time Scale (bottom axis) -> zoom ONLY time axis (anchored at mouseX)
  // - Over Sub-Pane -> zoom ONLY time axis (synced across all panes, anchored at mouseX)
  // - Over Main Canvas -> cursor-anchored 2D zoom (time at mouseX + price at mouseY) or trackpad 2-finger pan
  useEffect(() => {
    const cvs = canvasRef.current;
    if (!cvs) return;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = cvs.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const width = rect.width;
      const height = rect.height;
      const cam = camRef.current;
      const n = renderSeriesRef.current.length;
      if (n === 0) return;

      const curPane = propsRef.current.pane;
      const { chartW, mainH, innerH } = getLayoutMetrics(width, height);
      const vp = makeTransform(width, height);
      cam.velocityX = 0;
      cam.velocityY = 0;

      // 1. Wheel / trackpad over Right Price Axis -> zoom ONLY price axis anchored at mouseY
      if (x >= chartW && y <= mainH) {
        const curMin = cam.manualPriceMin ?? lastComputedRangeRef.current.minP;
        const curMax = cam.manualPriceMax ?? lastComputedRangeRef.current.maxP;
        const anchorPrice = vp.yToPrice(y);
        const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
        const factor = Math.exp(-delta * (e.ctrlKey ? 0.0055 : 0.0022));
        const zoomed = zoomPriceRangeAroundAnchor(curMin, curMax, anchorPrice, factor, curPane.logScale);
        cam.manualPriceMin = zoomed.minP;
        cam.manualPriceMax = zoomed.maxP;
        if (curPane.autoScale) setAutoScale(false, curPane.id);
        dirtyRef.current = true;
        return;
      }

      // 2. Wheel / trackpad over Bottom Time Axis -> zoom ONLY time axis anchored at mouseX
      if (y >= height - TIME_AXIS_HEIGHT && x < chartW) {
        const oldSpacing = cam.barSpacing;
        const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
        const zoomFactor = Math.exp(-delta * (e.ctrlKey ? 0.0055 : 0.0018));
        const nextSpacing = Math.max(MIN_BAR_SPACING, Math.min(MAX_BAR_SPACING, oldSpacing * zoomFactor));
        const clampedX = Math.max(0, Math.min(chartW, x));
        const anchorIdx = n - 1 + cam.rightOffset - (chartW - clampedX) / oldSpacing;
        cam.barSpacing = nextSpacing;
        cam.rightOffset = anchorIdx - (n - 1) + (chartW - clampedX) / nextSpacing;
        if (propsRef.current.linkSettings.syncTime) {
          chartSyncBus.emitTimeRange({ sourceId: curPane.id, rightOffset: cam.rightOffset, barSpacing: cam.barSpacing });
        }
        dirtyRef.current = true;
        return;
      }

      // 3. Trackpad 2-finger pan gesture (non-pinch deltaMode=0 with horizontal deltaX)
      const isTrackpadPan =
        !e.ctrlKey && e.deltaMode === 0 && Math.abs(e.deltaX) > 0 && Math.abs(e.deltaX) >= Math.abs(e.deltaY) * 0.35;

      if (isTrackpadPan) {
        cam.rightOffset += e.deltaX / cam.barSpacing;
        if (y <= mainH && Math.abs(e.deltaY) > 0.5) {
          const curMin = cam.manualPriceMin ?? lastComputedRangeRef.current.minP;
          const curMax = cam.manualPriceMax ?? lastComputedRangeRef.current.maxP;
          if (curPane.autoScale) setAutoScale(false, curPane.id);
          const shifted = shiftPriceRangeByPixels(curMin, curMax, -e.deltaY, innerH, curPane.logScale);
          cam.manualPriceMin = shifted.minP;
          cam.manualPriceMax = shifted.maxP;
        }
        if (propsRef.current.linkSettings.syncTime) {
          chartSyncBus.emitTimeRange({ sourceId: curPane.id, rightOffset: cam.rightOffset, barSpacing: cam.barSpacing });
        }
        dirtyRef.current = true;
        return;
      }

      // 4. Main Canvas / Sub-Pane Wheel or Trackpad Pinch (e.ctrlKey) -> Cursor-Anchored Zoom
      const oldSpacing = cam.barSpacing;
      const sensitivity = e.ctrlKey ? 0.0055 : 0.0017;
      const zoomFactor = Math.exp(-e.deltaY * sensitivity);
      const nextSpacing = Math.max(MIN_BAR_SPACING, Math.min(MAX_BAR_SPACING, oldSpacing * zoomFactor));
      const actualZoom = nextSpacing / oldSpacing;

      const clampedX = Math.max(0, Math.min(chartW, x));
      const anchorBarsFromRight = (chartW - clampedX) / oldSpacing;
      const anchorIdx = n - 1 + cam.rightOffset - anchorBarsFromRight;

      cam.barSpacing = nextSpacing;
      cam.rightOffset = anchorIdx - (n - 1) + (chartW - clampedX) / nextSpacing;

      // Anchor exact price under mouseY when zooming from main price pane (manual vertical mode, Shift, or pinch)
      if (y >= 0 && y <= mainH && (!curPane.autoScale || e.shiftKey || e.ctrlKey)) {
        const curMin = cam.manualPriceMin ?? lastComputedRangeRef.current.minP;
        const curMax = cam.manualPriceMax ?? lastComputedRangeRef.current.maxP;
        const anchorPrice = vp.yToPrice(y);
        const zoomed = zoomPriceRangeAroundAnchor(curMin, curMax, anchorPrice, actualZoom, curPane.logScale);
        cam.manualPriceMin = zoomed.minP;
        cam.manualPriceMax = zoomed.maxP;
        if (curPane.autoScale) setAutoScale(false, curPane.id);
      }

      if (propsRef.current.linkSettings.syncTime) {
        chartSyncBus.emitTimeRange({ sourceId: curPane.id, rightOffset: cam.rightOffset, barSpacing: cam.barSpacing });
      }

      dirtyRef.current = true;
    };

    cvs.addEventListener('wheel', onWheel, { passive: false });
    return () => cvs.removeEventListener('wheel', onWheel);
  }, [getLayoutMetrics, makeTransform, setAutoScale]);

  // ── Unified Pointer Events (Mouse + Pen + Touch) with setPointerCapture ──
  // Guarantees zero lost pointerup events, strict tool-mode isolation (pan never steals a draw),
  // e.stopPropagation() on drawing/selection pointerdown, and seamless 2-finger pan/pinch zoom.
  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    setContextMenu(null);

    const cvs = e.currentTarget;
    const rect = cvs.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const width = rect.width;
    const height = rect.height;
    const cam = camRef.current;
    const { chartW, usableH, mainH, innerH } = getLayoutMetrics(width, height);
    const vp = makeTransform(width, height);
    const n = renderSeriesRef.current.length;

    // Right-click cancels active draft; context menu is opened by handleContextMenu
    if (e.pointerType === 'mouse' && e.button === 2) {
      if (cam.draftPoints.length > 0) {
        e.stopPropagation();
        cam.draftPoints = [];
        cam.dragMode = 'none';
        cam.activePointerId = null;
        cam.magnetSnapCoord = null;
        dirtyRef.current = true;
      }
      return;
    }

    // Track active touch pointers for 2-finger pan / pinch-to-zoom
    if (e.pointerType === 'touch') {
      activePointersRef.current.set(e.pointerId, { x, y, pointerType: e.pointerType });
      if (activePointersRef.current.size >= 2 && n > 0) {
        e.stopPropagation();
        const pts = Array.from(activePointersRef.current.values());
        const midX = (pts[0].x + pts[1].x) * 0.5;
        const midY = (pts[0].y + pts[1].y) * 0.5;
        cam.dragMode = 'none';
        cam.activePointerId = null;
        cam.touchMode = 'gesture2';
        cam.pinchEngaged = false;
        cam.pinchStartDist = Math.max(10, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y));
        cam.pinchStartSpacing = cam.barSpacing;
        cam.pinchStartOffset = cam.rightOffset;
        cam.pinchStartMidX = midX;
        cam.pinchStartMidY = midY;
        cam.pinchLastMidX = midX;
        cam.pinchLastMidY = midY;
        cam.pinchAnchorIdx = n - 1 + cam.rightOffset - (chartW - Math.min(chartW, midX)) / cam.barSpacing;
        cam.pinchAnchorPrice = vp.yToPrice(Math.min(mainH, midY));
        cam.pinchStartMin = lastComputedRangeRef.current.minP;
        cam.pinchStartMax = lastComputedRangeRef.current.maxP;
        cam.pinchStartInnerH = innerH;
        try {
          cvs.setPointerCapture(e.pointerId);
        } catch {
          // Ignore capture errors on synthetic events
        }
        return;
      }
    }

    // Middle mouse button OR Space+LeftClick always allows temporary 2D panning even when a tool is armed
    const forcePan =
      (e.pointerType === 'mouse' && e.button === 1) ||
      (e.button === 0 && cam.spacePressed);
    if (e.pointerType === 'mouse' && e.button !== 0 && !forcePan) return;

    // Blur focused toolbar buttons/selects so Delete/Backspace/Escape always reach the chart
    if (document.activeElement instanceof HTMLElement && document.activeElement !== cvs) {
      document.activeElement.blur();
    }

    // Activate this chart pane BEFORE modifying selection so parent handlers never overwrite selection
    if (!isActive) onActivate();

    cam.velocityX = 0;
    cam.velocityY = 0;
    cam.lastPointerX = x;
    cam.lastPointerY = y;
    cam.mouseX = x;
    cam.mouseY = y;
    cam.mouseInside = true;

    const capture = () => {
      cam.activePointerId = e.pointerId;
      try {
        cvs.setPointerCapture(e.pointerId);
      } catch {
        // Ignore capture errors on synthetic events
      }
    };

    // 1. Right Price Column drag -> Vertical Price Zoom In (drag up) / Zoom Out (drag down)
    //    Double-tap on touch resets back to Auto-Scale immediately.
    if (x >= chartW && y <= mainH) {
      e.stopPropagation();
      if (e.pointerType === 'touch') {
        const now = performance.now();
        if (now - cam.lastPriceAxisTapTime < 320 && Math.abs(y - cam.lastPriceAxisTapY) < 28) {
          cam.lastPriceAxisTapTime = 0;
          cam.manualPriceMin = null;
          cam.manualPriceMax = null;
          cam.velocityY = 0;
          setAutoScale(true, pane.id);
          dirtyRef.current = true;
          return;
        }
        cam.lastPriceAxisTapTime = now;
        cam.lastPriceAxisTapY = y;
      }
      capture();
      cam.dragMode = 'zoomPriceOnly';
      cam.dragStartY = y;
      cam.dragStartMin = lastComputedRangeRef.current.minP;
      cam.dragStartMax = lastComputedRangeRef.current.maxP;
      cam.dragStartInnerH = innerH;
      syncCursor(x, y, width, height);
      dirtyRef.current = true;
      return;
    }

    // 2. Bottom Time Axis drag -> Horizontal Pan ONLY
    if (y >= height - TIME_AXIS_HEIGHT && x < chartW) {
      e.stopPropagation();
      capture();
      cam.dragMode = 'panTimeOnly';
      cam.dragStartX = x;
      cam.dragStartOffset = cam.rightOffset;
      syncCursor(x, y, width, height);
      return;
    }

    // 3. Multi-Pane Horizontal Divider Drag -> Smooth Proportional Pane Resize
    if (!forcePan && x < chartW) {
      const dividerIdx = findDividerAtY(y, width, height);
      if (dividerIdx !== -1) {
        e.stopPropagation();
        capture();
        cam.dragMode = 'resizePane';
        cam.resizingDividerIdx = dividerIdx;
        cam.dragStartY = y;
        cam.resizeStartWeights = [...cam.paneWeights];
        cam.resizeStartUsableH = usableH;
        syncCursor(x, y, width, height);
        return;
      }
    }

    // 4. Sub-pane area drag -> Synchronized Horizontal Pan across all panes
    if (x < chartW && y > mainH && y < height - TIME_AXIS_HEIGHT) {
      e.stopPropagation();
      capture();
      cam.dragMode = 'panTimeOnly';
      cam.dragStartX = x;
      cam.dragStartOffset = cam.rightOffset;
      syncCursor(x, y, width, height);
      return;
    }

    // 4b. Bar Replay Select-Bar Mode: allow smooth panning if dragged >= 6px, or commit cut candle on click/tap
    const curReplay = propsRef.current.replay;
    if (
      !forcePan &&
      curReplay.active &&
      curReplay.chartId === pane.id &&
      curReplay.selectingBar &&
      x >= 0 &&
      x < chartW &&
      y >= 0 &&
      y < mainH
    ) {
      e.stopPropagation();
      capture();
      cam.dragMode = 'pan2d';
      cam.selectingReplayClick = true;
      cam.panUnlockedAuto = !pane.autoScale;
      cam.dragStartX = x;
      cam.dragStartY = y;
      cam.dragStartOffset = cam.rightOffset;
      cam.dragStartMin = lastComputedRangeRef.current.minP;
      cam.dragStartMax = lastComputedRangeRef.current.maxP;
      cam.dragStartInnerH = innerH;
      syncCursor(x, y, width, height);
      return;
    }

    // 5. Drawing Tool Placement: when tool !== 'cursor' on the plot, NEVER pan.
    // Supports BOTH click-drag (press -> drag -> release) AND click-click (click -> move -> click).
    const curTool = propsRef.current.activeTool;
    if (!forcePan && curTool !== 'cursor' && x >= 0 && x < chartW && y >= 0 && y < mainH) {
      e.stopPropagation();
      const snapped = snapPoint(x, y, width, height, vp);
      const pt = snapped.point;
      cam.magnetSnapCoord = snapped.snappedCoord;

      if (curTool === 'text') {
        setTextPromptState({
          point: pt,
          x: Math.max(12, Math.min(chartW - 230, x)),
          y: Math.max(16, Math.min(mainH - 48, y)),
          value: '',
        });
        return;
      }

      if (curTool === 'brush') {
        capture();
        cam.dragMode = 'brush';
        cam.dragStartX = x;
        cam.dragStartY = y;
        cam.draftPoints = [pt];
        dirtyRef.current = true;
        return;
      }

      const required = getRequiredPoints(curTool);
      const nextPoints = [...cam.draftPoints, pt];
      if (nextPoints.length >= required) {
        let finalPoints = nextPoints;
        if ((curTool === 'longPosition' || curTool === 'shortPosition') && nextPoints.length === 2) {
          const entry = nextPoints[0].price;
          const dist = Math.abs(nextPoints[1].price - entry) || entry * 0.01;
          const isLong = curTool === 'longPosition';
          const targetP = isLong ? (nextPoints[1].price > entry ? nextPoints[1].price : entry + dist) : (nextPoints[1].price < entry ? nextPoints[1].price : entry - dist);
          const stopP = isLong ? entry - Math.abs(targetP - entry) * 0.5 : entry + Math.abs(targetP - entry) * 0.5;
          finalPoints = [
            nextPoints[0],
            { time: nextPoints[1].time, price: targetP },
            { time: nextPoints[1].time, price: stopP },
          ];
        }
        const newDrawing: DrawingObject = {
          id: `draw_${Math.random().toString(36).slice(2, 9)}`,
          tool: curTool,
          points: finalPoints,
          color: colors.accent,
          lineWidth: 1.5,
          lineStyle: 'solid',
          locked: false,
          visible: true,
        };
        cam.draftPoints = [];
        cam.dragMode = 'none';
        cam.activePointerId = null;
        cam.magnetSnapCoord = null;
        addDrawing(newDrawing, pane.id);
      } else {
        // Arm click-drag ('placing'): releasing >= 6px away commits point 2; releasing in place arms click-click
        capture();
        cam.draftPoints = nextPoints;
        cam.dragMode = 'placing';
        cam.dragStartX = x;
        cam.dragStartY = y;
      }
      dirtyRef.current = true;
      return;
    }

    // 6. Cursor Mode: Hit-test existing drawings in CSS screen pixels (10px stroke & handle tolerance)
    if (!forcePan && curTool === 'cursor' && !drawingsHidden && x >= 0 && x < chartW && y >= 0 && y < mainH) {
      let hitAny = false;
      for (let i = pane.drawings.length - 1; i >= 0; i--) {
        const d = pane.drawings[i];
        const hit = hitTestDrawing(d, x, y, vp);
        if (hit.hit) {
          hitAny = true;
          e.stopPropagation();
          setSelectedDrawingId(d.id);
          if (!d.locked && !drawingsLocked) {
            capture();
            cam.dragMode = 'drawing';
            cam.draggingDrawingId = d.id;
            cam.draggingHandleIdx = hit.handleIndex;
            cam.dragDrawingOrigPoints = d.points.map((p) => ({ ...p }));
            cam.dragStartPoint = { time: vp.xToTime(x), price: vp.yToPrice(y) };
            syncCursor(x, y, width, height);
            dirtyRef.current = true;
            return;
          }
          // Locked drawing stays selected; fall through so user can still pan chart smoothly
          break;
        }
      }
      if (!hitAny) {
        setSelectedDrawingId(null);
        setDrawingSettingsOpen(false);
      }
    }

    // 7. Main Canvas Free 2D Panning (Horizontal + Vertical + Diagonal)
    e.stopPropagation();
    capture();
    cam.dragMode = 'pan2d';
    cam.panUnlockedAuto = !pane.autoScale;
    cam.dragStartX = x;
    cam.dragStartY = y;
    cam.dragStartOffset = cam.rightOffset;
    cam.dragStartMin = lastComputedRangeRef.current.minP;
    cam.dragStartMax = lastComputedRangeRef.current.maxP;
    cam.dragStartInnerH = innerH;
    syncCursor(x, y, width, height);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const cvs = e.currentTarget;
    const rect = cvs.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const width = rect.width;
    const height = rect.height;
    const cam = camRef.current;
    const curPane = propsRef.current.pane;
    const { chartW, mainH } = getLayoutMetrics(width, height);
    const vp = makeTransform(width, height);
    const n = renderSeriesRef.current.length;

    // Handle active 2-finger touch gesture (pan + anchor-aware pinch zoom)
    if (e.pointerType === 'touch' && activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, { x, y, pointerType: e.pointerType });
      if (cam.touchMode === 'gesture2' && activePointersRef.current.size >= 2 && cam.pinchStartDist > 0 && n > 0) {
        const pts = Array.from(activePointersRef.current.values());
        const midX = (pts[0].x + pts[1].x) * 0.5;
        const midY = (pts[0].y + pts[1].y) * 0.5;
        const dist = Math.max(10, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y));
        const rawScale = dist / cam.pinchStartDist;

        if (!cam.pinchEngaged && (Math.abs(dist - cam.pinchStartDist) > 9 || Math.abs(rawScale - 1) > 0.06)) {
          cam.pinchEngaged = true;
        }

        const dxMid = midX - cam.pinchStartMidX;
        const dyMid = midY - cam.pinchStartMidY;

        if (!cam.pinchEngaged) {
          cam.rightOffset = cam.pinchStartOffset - dxMid / cam.barSpacing;
          if (Math.abs(dyMid) > 3 && curPane.autoScale) setAutoScale(false, curPane.id);
          if (!curPane.autoScale || Math.abs(dyMid) > 3) {
            const shifted = shiftPriceRangeByPixels(
              cam.pinchStartMin,
              cam.pinchStartMax,
              dyMid,
              cam.pinchStartInnerH,
              curPane.logScale
            );
            cam.manualPriceMin = shifted.minP;
            cam.manualPriceMax = shifted.maxP;
          }
          cam.velocityX = cam.velocityX * 0.45 + (midX - cam.pinchLastMidX) * 0.55;
          cam.velocityY = cam.velocityY * 0.45 + (midY - cam.pinchLastMidY) * 0.55;
        } else {
          const nextSpacing = Math.max(MIN_BAR_SPACING, Math.min(MAX_BAR_SPACING, cam.pinchStartSpacing * rawScale));
          cam.barSpacing = nextSpacing;
          cam.rightOffset = cam.pinchAnchorIdx - (n - 1) + (chartW - Math.min(chartW, midX)) / nextSpacing;

          if (curPane.autoScale) setAutoScale(false, curPane.id);
          const zoomedY = zoomPriceRangeAroundAnchor(
            cam.pinchStartMin,
            cam.pinchStartMax,
            cam.pinchAnchorPrice,
            rawScale,
            curPane.logScale
          );
          const shiftedY = shiftPriceRangeByPixels(
            zoomedY.minP,
            zoomedY.maxP,
            dyMid,
            cam.pinchStartInnerH,
            curPane.logScale
          );
          cam.manualPriceMin = shiftedY.minP;
          cam.manualPriceMax = shiftedY.maxP;
          cam.velocityX = 0;
          cam.velocityY = 0;
        }

        cam.pinchLastMidX = midX;
        cam.pinchLastMidY = midY;
        dirtyRef.current = true;
        return;
      }
    }

    // Active pointer drag modes (captured via setPointerCapture)
    if (cam.dragMode !== 'none') {
      if (cam.activePointerId !== null && e.pointerId !== cam.activePointerId) return;

      const prevX = cam.lastPointerX;
      const prevY = cam.lastPointerY;
      cam.lastPointerX = x;
      cam.lastPointerY = y;
      cam.mouseX = x;
      cam.mouseY = y;
      cam.mouseInside = true;

      if (cam.dragMode === 'brush') {
        const clampedX = Math.max(0, Math.min(chartW - 1, x));
        const clampedY = Math.max(0, Math.min(mainH - 1, y));
        cam.draftPoints.push({ time: vp.xToTime(clampedX), price: vp.yToPrice(clampedY) });
        dirtyRef.current = true;
        return;
      }

      // Live click-drag preview while placing point 2 (or 3) of a new drawing
      if (cam.dragMode === 'placing') {
        const clampedX = Math.max(0, Math.min(chartW - 1, x));
        const clampedY = Math.max(0, Math.min(mainH - 1, y));
        cam.mouseX = clampedX;
        cam.mouseY = clampedY;
        cam.magnetSnapCoord = propsRef.current.magnetMode
          ? snapPoint(clampedX, clampedY, width, height, vp).snappedCoord
          : null;
        dirtyRef.current = true;
        return;
      }

      if (cam.dragMode === 'drawing' && cam.draggingDrawingId && cam.dragStartPoint) {
        const snapped = snapPoint(x, y, width, height, vp);
        cam.magnetSnapCoord = snapped.snappedCoord;
        const curPt = snapped.point;
        const dTime = curPt.time - cam.dragStartPoint.time;
        const dPrice = curPt.price - cam.dragStartPoint.price;
        const nextPoints = cam.dragDrawingOrigPoints.map((pt, idx) => {
          if (cam.draggingHandleIdx !== null) {
            return idx === cam.draggingHandleIdx ? curPt : pt;
          }
          return { time: pt.time + dTime, price: pt.price + dPrice };
        });
        updateDrawing(cam.draggingDrawingId, { points: nextPoints }, curPane.id);
        dirtyRef.current = true;
        return;
      }

      if (cam.dragMode === 'resizePane' && cam.resizingDividerIdx >= 0) {
        const dy = y - cam.dragStartY;
        const usableH = Math.max(120, cam.resizeStartUsableH);
        const deltaWeight = dy / usableH;
        const aboveIdx = cam.resizingDividerIdx;
        const belowIdx = aboveIdx + 1;
        const nextWeights = [...cam.resizeStartWeights];
        if (belowIdx < nextWeights.length) {
          const minAbove = (aboveIdx === 0 ? MIN_MAIN_PANE_H : MIN_SUB_PANE_H) / usableH;
          const minBelow = MIN_SUB_PANE_H / usableH;
          const combined = nextWeights[aboveIdx] + nextWeights[belowIdx];
          const clampedAbove = Math.max(minAbove, Math.min(combined - minBelow, nextWeights[aboveIdx] + deltaWeight));
          nextWeights[aboveIdx] = clampedAbove;
          nextWeights[belowIdx] = combined - clampedAbove;
          cam.paneWeights = nextWeights;
          dirtyRef.current = true;
        }
        return;
      }

      if (cam.dragMode === 'zoomPriceOnly') {
        const dy = y - cam.dragStartY;
        if (Math.abs(dy) < 2) return;
        if (curPane.autoScale) setAutoScale(false, curPane.id);
        // Drag UP (dy < 0) -> zoom IN vertically (stretch price scale); drag DOWN (dy > 0) -> zoom OUT vertically
        const zoomFactor = Math.exp(-dy / 160);
        const centerPrice =
          curPane.logScale && cam.dragStartMin > 0 && cam.dragStartMax > 0
            ? Math.sqrt(cam.dragStartMin * cam.dragStartMax)
            : (cam.dragStartMin + cam.dragStartMax) * 0.5;
        const zoomed = zoomPriceRangeAroundAnchor(
          cam.dragStartMin,
          cam.dragStartMax,
          centerPrice,
          zoomFactor,
          curPane.logScale
        );
        cam.manualPriceMin = zoomed.minP;
        cam.manualPriceMax = zoomed.maxP;
        cam.velocityX = 0;
        cam.velocityY = 0;
        syncCursor(x, y, width, height);
        dirtyRef.current = true;
        return;
      }

      if (cam.dragMode === 'panTimeOnly') {
        const dx = x - cam.dragStartX;
        cam.rightOffset = cam.dragStartOffset - dx / cam.barSpacing;
        cam.velocityX = cam.velocityX * 0.45 + (x - prevX) * 0.55;
        cam.velocityY = 0;
        if (propsRef.current.linkSettings.syncTime) {
          chartSyncBus.emitTimeRange({ sourceId: curPane.id, rightOffset: cam.rightOffset, barSpacing: cam.barSpacing });
        }
        syncCursor(x, y, width, height);
        dirtyRef.current = true;
        return;
      }

      if (cam.dragMode === 'pan2d') {
        const dx = x - cam.dragStartX;
        const dy = y - cam.dragStartY;

        cam.rightOffset = cam.dragStartOffset - dx / cam.barSpacing;
        cam.velocityX = cam.velocityX * 0.45 + (x - prevX) * 0.55;

        if (!cam.panUnlockedAuto && Math.abs(dy) > 2) {
          cam.panUnlockedAuto = true;
          if (curPane.autoScale) setAutoScale(false, curPane.id);
        }

        if (cam.panUnlockedAuto) {
          const shifted = shiftPriceRangeByPixels(
            cam.dragStartMin,
            cam.dragStartMax,
            dy,
            cam.dragStartInnerH,
            curPane.logScale
          );
          cam.manualPriceMin = shifted.minP;
          cam.manualPriceMax = shifted.maxP;
          cam.velocityY = cam.velocityY * 0.45 + (y - prevY) * 0.55;
        }

        if (propsRef.current.linkSettings.syncTime) {
          chartSyncBus.emitTimeRange({ sourceId: curPane.id, rightOffset: cam.rightOffset, barSpacing: cam.barSpacing });
        }

        syncCursor(x, y, width, height);
        dirtyRef.current = true;
        return;
      }
    }

    // Hover state (no active drag): crosshair, click-click draft preview, divider highlight, magnet snap, OHLC readout
    cam.mouseX = x;
    cam.mouseY = y;
    cam.mouseInside = true;

    const divIdx = x < chartW ? findDividerAtY(y, width, height) : -1;
    if (divIdx !== cam.hoveredDividerIdx) {
      cam.hoveredDividerIdx = divIdx;
    }

    if (propsRef.current.activeTool !== 'cursor' && propsRef.current.magnetMode && x < chartW && y < mainH) {
      cam.magnetSnapCoord = snapPoint(x, y, width, height, vp).snappedCoord;
    } else if (cam.magnetSnapCoord !== null) {
      cam.magnetSnapCoord = null;
    }

    syncCursor(x, y, width, height);

    const arr = renderSeriesRef.current;
    if (arr.length > 0 && x < chartW && y < height - TIME_AXIS_HEIGHT) {
      const idx = Math.max(
        0,
        Math.min(arr.length - 1, Math.round(arr.length - 1 + cam.rightOffset - (chartW - x) / cam.barSpacing))
      );
      if (idx !== cam.hoveredIndex) {
        cam.hoveredIndex = idx;
        updateLegendDom(idx);
      }
      if (linkSettings.syncCrosshair) {
        chartSyncBus.emitCrosshair({
          sourceId: pane.id,
          time: arr[idx].time,
          price: y <= mainH ? vp.yToPrice(y) : null,
          visible: true,
        });
      }
    }
    dirtyRef.current = true;
  };

  const finishPointerInteraction = (e: React.PointerEvent<HTMLCanvasElement>, cancelled: boolean) => {
    const cvs = e.currentTarget;
    const cam = camRef.current;

    if (e.pointerType === 'touch') {
      activePointersRef.current.delete(e.pointerId);
      if (activePointersRef.current.size < 2 && cam.touchMode === 'gesture2') {
        cam.touchMode = 'none';
        cam.pinchStartDist = 0;
        cam.pinchEngaged = false;
      }
    }

    try {
      if (cvs.hasPointerCapture(e.pointerId)) {
        cvs.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore release errors
    }

    if (cam.dragMode === 'none') return;
    if (cam.activePointerId !== null && e.pointerId !== cam.activePointerId) return;

    const curPane = propsRef.current.pane;
    const rect = cvs.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    if (!cancelled) {
      if (cam.dragMode === 'brush') {
        const { chartW, mainH } = getLayoutMetrics(rect.width, rect.height);
        const clampedX = Math.max(0, Math.min(chartW - 1, x));
        const clampedY = Math.max(0, Math.min(mainH - 1, y));
        const vp = makeTransform(rect.width, rect.height);
        const pts = [...cam.draftPoints];
        if (pts.length === 1) {
          pts.push({ time: vp.xToTime(clampedX + 1), price: vp.yToPrice(clampedY) });
        }
        if (pts.length >= 2) {
          addDrawing(
            {
              id: `draw_${Math.random().toString(36).slice(2, 9)}`,
              tool: 'brush',
              points: pts,
              color: propsRef.current.colors.accent,
              lineWidth: 2,
              lineStyle: 'solid',
              locked: false,
              visible: true,
            },
            curPane.id
          );
        }
        cam.draftPoints = [];
      } else if (cam.dragMode === 'placing') {
        const dragDist = Math.hypot(x - cam.dragStartX, y - cam.dragStartY);
        const curTool = propsRef.current.activeTool;

        // Dragged >= 6px -> commit point 2 on pointerup (click-drag).
        // Released < 6px -> keep point 1 armed for click-click with live preview.
        if (dragDist >= 6 && curTool !== 'cursor' && cam.draftPoints.length > 0) {
          const { chartW, mainH } = getLayoutMetrics(rect.width, rect.height);
          const clampedX = Math.max(0, Math.min(chartW - 1, x));
          const clampedY = Math.max(0, Math.min(mainH - 1, y));
          const vp = makeTransform(rect.width, rect.height);
          const snapped = snapPoint(clampedX, clampedY, rect.width, rect.height, vp);
          const nextPts = [...cam.draftPoints, snapped.point];
          const required = getRequiredPoints(curTool);
          if (nextPts.length >= required) {
            let finalPts = nextPts;
            if ((curTool === 'longPosition' || curTool === 'shortPosition') && nextPts.length === 2) {
              const entry = nextPts[0].price;
              const dist = Math.abs(nextPts[1].price - entry) || entry * 0.01;
              const isLong = curTool === 'longPosition';
              const targetP = isLong
                ? nextPts[1].price > entry
                  ? nextPts[1].price
                  : entry + dist
                : nextPts[1].price < entry
                  ? nextPts[1].price
                  : entry - dist;
              const stopP = isLong ? entry - Math.abs(targetP - entry) * 0.5 : entry + Math.abs(targetP - entry) * 0.5;
              finalPts = [
                nextPts[0],
                { time: nextPts[1].time, price: targetP },
                { time: nextPts[1].time, price: stopP },
              ];
            }
            cam.draftPoints = [];
            cam.magnetSnapCoord = null;
            addDrawing(
              {
                id: `draw_${Math.random().toString(36).slice(2, 9)}`,
                tool: curTool,
                points: finalPts,
                color: propsRef.current.colors.accent,
                lineWidth: 1.5,
                lineStyle: 'solid',
                locked: false,
                visible: true,
              },
              curPane.id
            );
          } else {
            cam.draftPoints = nextPts;
          }
        }
      } else if (cam.selectingReplayClick && cam.dragMode === 'pan2d') {
        const moveDist = Math.hypot(x - cam.dragStartX, y - cam.dragStartY);
        const curReplay = propsRef.current.replay;
        const fullArr = fullBarsRef.current;
        if (
          moveDist < 6 &&
          curReplay.active &&
          curReplay.chartId === curPane.id &&
          curReplay.selectingBar &&
          fullArr.length > 0
        ) {
          const { chartW } = getLayoutMetrics(rect.width, rect.height);
          const rawIdx = Math.round(fullArr.length - 1 + cam.rightOffset - (chartW - x) / cam.barSpacing);
          const minIdx = Math.min(19, fullArr.length - 1);
          const cutIdx = Math.max(minIdx, Math.min(fullArr.length - 1, rawIdx));
          const cutBar = fullArr[cutIdx];
          if (cutBar) {
            cam.velocityX = 0;
            cam.velocityY = 0;
            cam.rightOffset = DEFAULT_RIGHT_OFFSET_BARS;
            setReplayCut(cutBar.time, cutIdx, fullArr.length, cutBar.close);
          }
        }
      }
    } else if (cam.dragMode === 'brush' || cam.dragMode === 'placing') {
      cam.draftPoints = [];
    }

    cam.selectingReplayClick = false;
    cam.dragMode = 'none';
    cam.activePointerId = null;
    cam.resizingDividerIdx = -1;
    cam.draggingDrawingId = null;
    cam.draggingHandleIdx = null;
    cam.magnetSnapCoord = null;

    if (e.pointerType === 'touch') {
      cam.mouseInside = false;
      cam.hoveredIndex = -1;
      updateLegendDom(barsRef.current.length - 1);
    }

    syncCursor(cam.mouseX, cam.mouseY, rect.width, rect.height);
    dirtyRef.current = true;
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    finishPointerInteraction(e, false);
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLCanvasElement>) => {
    finishPointerInteraction(e, true);
  };

  // Right-click on an existing drawing opens the Drawing Context Menu (or cancels an active draft)
  const handleContextMenu = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const cam = camRef.current;
    if (cam.draftPoints.length > 0) {
      e.preventDefault();
      cam.draftPoints = [];
      cam.dragMode = 'none';
      cam.activePointerId = null;
      cam.magnetSnapCoord = null;
      dirtyRef.current = true;
      return;
    }

    if (drawingsHidden || pane.drawings.length === 0) return;

    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const { chartW, mainH } = getLayoutMetrics(rect.width, rect.height);
    if (x < 0 || x >= chartW || y < 0 || y >= mainH) return;

    const vp = makeTransform(rect.width, rect.height);
    for (let i = pane.drawings.length - 1; i >= 0; i--) {
      const d = pane.drawings[i];
      if (hitTestDrawing(d, x, y, vp).hit) {
        e.preventDefault();
        if (!isActive) onActivate();
        setActiveTool('cursor');
        setSelectedDrawingId(d.id);
        setContextMenu({
          drawingId: d.id,
          x: Math.max(8, Math.min(rect.width - 196, x)),
          y: Math.max(8, Math.min(rect.height - 236, y)),
        });
        return;
      }
    }
  };

  const handlePointerLeave = () => {
    const cam = camRef.current;
    if (cam.dragMode !== 'none') return;
    cam.mouseInside = false;
    cam.hoveredIndex = -1;
    cam.hoveredDividerIdx = -1;
    cam.magnetSnapCoord = null;
    updateLegendDom();
    chartSyncBus.emitCrosshair({ sourceId: pane.id, time: null, price: null, visible: false });
    dirtyRef.current = true;
  };

  // Distinct double-click resets: Price Axis -> auto-scale; Time Axis -> time range; Chart -> both
  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const { chartW } = getLayoutMetrics(rect.width, rect.height);
    const cam = camRef.current;

    if (x >= chartW) {
      cam.manualPriceMin = null;
      cam.manualPriceMax = null;
      cam.velocityY = 0;
      setAutoScale(true, pane.id);
    } else if (y >= rect.height - TIME_AXIS_HEIGHT) {
      cam.rightOffset = DEFAULT_RIGHT_OFFSET_BARS;
      cam.barSpacing = getDefaultBarSpacing(pane.timeframe, chartW);
      cam.velocityX = 0;
    } else {
      if (propsRef.current.activeTool !== 'cursor') return;
      cam.rightOffset = DEFAULT_RIGHT_OFFSET_BARS;
      cam.barSpacing = getDefaultBarSpacing(pane.timeframe, chartW);
      cam.velocityX = 0;
      cam.velocityY = 0;
      cam.manualPriceMin = null;
      cam.manualPriceMax = null;
      setAutoScale(true, pane.id);
    }
    if (propsRef.current.linkSettings.syncTime) {
      chartSyncBus.emitTimeRange({ sourceId: pane.id, rightOffset: cam.rightOffset, barSpacing: cam.barSpacing });
    }
    dirtyRef.current = true;
  };

  // Keyboard navigation + Spacebar temporary pan hold when drawing tools are active
  useEffect(() => {
    if (!isActive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      const ws = useWorkspaceStore.getState();
      if (
        ws.symbolSearchOpen ||
        ws.settingsModalOpen ||
        ws.alertModalOpen ||
        ws.shortcutsModalOpen ||
        ws.aiModalOpen
      ) {
        return;
      }

      const cam = camRef.current;
      const cvs = canvasRef.current;
      const rect = cvs?.getBoundingClientRect();

      if (e.code === 'Space' && !e.repeat) {
        e.preventDefault();
        cam.spacePressed = true;
        if (rect) syncCursor(cam.mouseX, cam.mouseY, rect.width, rect.height);
        return;
      }

      if (e.key === 'Escape') {
        cam.draftPoints = [];
        cam.magnetSnapCoord = null;
        if (cam.dragMode === 'placing' || cam.dragMode === 'brush') {
          cam.dragMode = 'none';
        }
        setContextMenu(null);
        setDrawingSettingsOpen(false);
        setTextPromptState(null);
        dirtyRef.current = true;
      } else if (e.key === 'ArrowLeft') {
        cam.rightOffset -= 8;
        if (propsRef.current.linkSettings.syncTime) {
          chartSyncBus.emitTimeRange({ sourceId: pane.id, rightOffset: cam.rightOffset, barSpacing: cam.barSpacing });
        }
        dirtyRef.current = true;
      } else if (e.key === 'ArrowRight') {
        cam.rightOffset += 8;
        if (propsRef.current.linkSettings.syncTime) {
          chartSyncBus.emitTimeRange({ sourceId: pane.id, rightOffset: cam.rightOffset, barSpacing: cam.barSpacing });
        }
        dirtyRef.current = true;
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        const curMin = cam.manualPriceMin ?? lastComputedRangeRef.current.minP;
        const curMax = cam.manualPriceMax ?? lastComputedRangeRef.current.maxP;
        const innerH = rect ? getLayoutMetrics(rect.width, rect.height).innerH : 320;
        const dy = e.key === 'ArrowUp' ? 28 : -28;
        if (propsRef.current.pane.autoScale) setAutoScale(false, pane.id);
        const shifted = shiftPriceRangeByPixels(curMin, curMax, dy, innerH, propsRef.current.pane.logScale);
        cam.manualPriceMin = shifted.minP;
        cam.manualPriceMax = shifted.maxP;
        dirtyRef.current = true;
      } else if (e.key === '=' || e.key === '+') {
        cam.barSpacing = Math.min(MAX_BAR_SPACING, cam.barSpacing * 1.18);
        if (propsRef.current.linkSettings.syncTime) {
          chartSyncBus.emitTimeRange({ sourceId: pane.id, rightOffset: cam.rightOffset, barSpacing: cam.barSpacing });
        }
        dirtyRef.current = true;
      } else if (e.key === '-') {
        cam.barSpacing = Math.max(MIN_BAR_SPACING, cam.barSpacing / 1.18);
        if (propsRef.current.linkSettings.syncTime) {
          chartSyncBus.emitTimeRange({ sourceId: pane.id, rightOffset: cam.rightOffset, barSpacing: cam.barSpacing });
        }
        dirtyRef.current = true;
      } else if (e.key === 'End') {
        const chartW = rect ? Math.max(80, rect.width - PRICE_AXIS_WIDTH) : 880;
        cam.rightOffset = DEFAULT_RIGHT_OFFSET_BARS;
        cam.barSpacing = getDefaultBarSpacing(propsRef.current.pane.timeframe, chartW);
        cam.manualPriceMin = null;
        cam.manualPriceMax = null;
        setAutoScale(true, pane.id);
        if (propsRef.current.linkSettings.syncTime) {
          chartSyncBus.emitTimeRange({ sourceId: pane.id, rightOffset: cam.rightOffset, barSpacing: cam.barSpacing });
        }
        dirtyRef.current = true;
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && propsRef.current.selectedDrawingId) {
        e.preventDefault();
        removeDrawing(propsRef.current.selectedDrawingId, pane.id);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        camRef.current.spacePressed = false;
        const rect = canvasRef.current?.getBoundingClientRect();
        if (rect) syncCursor(camRef.current.mouseX, camRef.current.mouseY, rect.width, rect.height);
      }
    };

    const onWindowBlur = () => {
      if (camRef.current.spacePressed) {
        camRef.current.spacePressed = false;
        const rect = canvasRef.current?.getBoundingClientRect();
        if (rect) syncCursor(camRef.current.mouseX, camRef.current.mouseY, rect.width, rect.height);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onWindowBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [isActive, pane.id, removeDrawing, getLayoutMetrics, setAutoScale, syncCursor]);

  const symbolInfo = getSymbolInfo(pane.symbol);
  const selectedDrawing = pane.drawings.find((d) => d.id === selectedDrawingId);
  const contextDrawing = contextMenu ? pane.drawings.find((d) => d.id === contextMenu.drawingId) : null;

  return (
    <div
      ref={containerRef}
      onPointerDown={() => {
        if (!isActive) onActivate();
      }}
      className={`relative w-full h-full overflow-hidden select-none overscroll-none ${
        isActive ? 'ring-1 ring-inset ring-blue-500/70' : 'ring-1 ring-inset ring-slate-200 dark:ring-slate-800/90'
      }`}
    >
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onPointerLeave={handlePointerLeave}
        onDoubleClick={handleDoubleClick}
        onContextMenu={handleContextMenu}
        className="block w-full h-full touch-none cursor-crosshair"
      />

      {/* Top-Left Crisp OHLCV & Indicator Legend (CSS layout containment prevents live-tick reflows) */}
      <div
        className="pointer-events-none absolute left-2.5 top-2 z-10 flex flex-col gap-1 max-w-[calc(100%-96px)]"
        style={{ contain: 'layout style' }}
      >
        <div className="pointer-events-auto flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs">
          <button
            onClick={() => {
              onActivate();
              setModal('symbolSearchOpen', true);
            }}
            className="font-semibold text-slate-900 dark:text-slate-100 hover:text-blue-500 transition-colors whitespace-nowrap"
          >
            {symbolInfo.ticker}
          </button>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            {pane.timeframe} · {symbolInfo.exchange}
          </span>
          {isReplayPane && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-600 text-white text-[10px] font-semibold tracking-tight">
              <Rewind className="w-2.5 h-2.5" />
              Replay
            </span>
          )}

          {barCountDisplay > 0 && (
            <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums">
              <span className="text-slate-500">
                O <span ref={ohlcOpenRef} />
              </span>
              <span className="text-slate-500">
                H <span ref={ohlcHighRef} />
              </span>
              <span className="text-slate-500">
                L <span ref={ohlcLowRef} />
              </span>
              <span className="text-slate-500">
                C <span ref={ohlcCloseRef} />
              </span>
              <span ref={ohlcChgRef} />
              <span ref={ohlcVolWrapRef} style={{ display: 'none' }} className="text-slate-500 hidden sm:inline">
                Vol <span ref={ohlcVolRef} className="text-slate-700 dark:text-slate-300" />
              </span>
            </div>
          )}
        </div>

        {/* Active Indicators Legend */}
        <div className="flex flex-col gap-0.5">
          {pane.indicators.map((inst) => {
            const out = indicatorOutputs.find((o) => o.instanceId === inst.instanceId);
            return (
              <div
                key={inst.instanceId}
                className="pointer-events-auto group inline-flex items-center gap-1.5 text-[11px] w-fit px-1 py-0.5 rounded hover:bg-slate-200/70 dark:hover:bg-slate-800/70 transition-colors"
              >
                <span
                  className="w-2 h-2 rounded-xs shrink-0"
                  style={{ backgroundColor: inst.colors[0] ?? '#3B82F6', opacity: inst.visible ? 1 : 0.3 }}
                />
                <span className={`${inst.visible ? 'text-slate-700 dark:text-slate-300' : 'text-slate-400 line-through'}`}>
                  {out?.label ?? inst.definitionId.toUpperCase()}
                </span>
                {inst.visible && (
                  <span
                    ref={(el) => {
                      if (el) indValRefs.current.set(inst.instanceId, el);
                      else indValRefs.current.delete(inst.instanceId);
                    }}
                    className="font-mono tabular-nums text-[10.5px]"
                    style={{ color: inst.colors[0] }}
                  />
                )}
                <div className="flex items-center gap-0.5 opacity-60 group-hover:opacity-100">
                  <button
                    onClick={() => updateIndicator(inst.instanceId, { visible: !inst.visible }, pane.id)}
                    className="p-0.5 hover:text-blue-500 text-slate-500"
                    title={inst.visible ? 'Hide indicator' : 'Show indicator'}
                  >
                    {inst.visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                  </button>
                  <button
                    onClick={() => {
                      onActivate();
                      setFocusedIndicatorId(inst.instanceId);
                      setModal('indicatorModalOpen', true);
                    }}
                    className="p-0.5 hover:text-blue-500 text-slate-500"
                    title="Edit indicator parameters"
                  >
                    <Settings2 className="w-3 h-3" />
                  </button>
                  <button
                    onClick={() => removeIndicator(inst.instanceId, pane.id)}
                    className="p-0.5 hover:text-rose-500 text-slate-500"
                    title="Remove indicator"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Floating Selected Drawing Toolbar + Expandable Settings / Style Panel */}
      {selectedDrawing && isActive && (
        <div
          className="absolute left-1/2 -translate-x-1/2 top-3 z-20 flex flex-col items-center gap-1.5"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div className="flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-[#161C27]/95 shadow-lg text-xs backdrop-blur-xs">
            {['#3B82F6', '#0ECB81', '#F6465D', '#F59E0B', '#A855F7', '#F8FAFC'].map((hex) => (
              <button
                key={hex}
                onClick={() => updateDrawing(selectedDrawing.id, { color: hex }, pane.id)}
                className={`w-4 h-4 rounded-sm border transition-transform ${
                  selectedDrawing.color.toLowerCase() === hex.toLowerCase()
                    ? 'border-blue-400 scale-110 ring-1 ring-blue-500/50'
                    : 'border-slate-500/30'
                }`}
                style={{ backgroundColor: hex }}
                title="Drawing color"
              />
            ))}
            <div className="w-px h-4 bg-slate-200 dark:bg-slate-700 mx-0.5" />
            <div className="flex items-center gap-0.5" title="Line width">
              {[1, 2, 3, 4].map((w) => (
                <button
                  key={w}
                  onClick={() => updateDrawing(selectedDrawing.id, { lineWidth: w }, pane.id)}
                  className={`px-1 py-0.5 rounded font-mono text-[10px] ${
                    Math.round(selectedDrawing.lineWidth) === w
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {w}px
                </button>
              ))}
            </div>
            <div className="w-px h-4 bg-slate-200 dark:bg-slate-700 mx-0.5" />
            <button
              onClick={() =>
                updateDrawing(
                  selectedDrawing.id,
                  {
                    lineStyle:
                      selectedDrawing.lineStyle === 'solid'
                        ? 'dashed'
                        : selectedDrawing.lineStyle === 'dashed'
                          ? 'dotted'
                          : 'solid',
                  },
                  pane.id
                )
              }
              className="px-1.5 py-0.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 font-mono text-[10px]"
              title="Cycle line style (solid / dashed / dotted)"
            >
              {selectedDrawing.lineStyle}
            </button>
            <select
              defaultValue=""
              onChange={(e) => {
                if (!e.target.value) return;
                applyDrawingTemplate(selectedDrawing.id, e.target.value, pane.id);
                e.target.value = '';
                e.currentTarget.blur();
              }}
              className="px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] text-slate-700 dark:text-slate-200 outline-none max-w-[92px]"
              title="Apply drawing template"
            >
              <option value="">Templates…</option>
              {drawingTemplates.map((tpl) => (
                <option key={tpl.id} value={tpl.id}>
                  {tpl.name}
                </option>
              ))}
            </select>
            <button
              onClick={() => {
                const name = `${selectedDrawing.tool.toUpperCase()} Preset ${drawingTemplates.length + 1}`;
                saveDrawingTemplate(name, selectedDrawing);
                showToast(`Saved drawing template "${name}"`);
              }}
              className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
              title="Save current style as drawing template"
            >
              <BookmarkPlus className="w-3.5 h-3.5" />
            </button>
            <div className="w-px h-4 bg-slate-200 dark:bg-slate-700 mx-0.5" />
            <button
              onClick={() => setDrawingSettingsOpen((v) => !v)}
              className={`p-1 rounded transition-colors ${
                drawingSettingsOpen
                  ? 'bg-blue-600 text-white'
                  : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
              title="Drawing settings & style"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => updateDrawing(selectedDrawing.id, { visible: !selectedDrawing.visible }, pane.id)}
              className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
              title={selectedDrawing.visible ? 'Hide drawing' : 'Show drawing'}
            >
              {selectedDrawing.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5 text-amber-500" />}
            </button>
            <button
              onClick={() => updateDrawing(selectedDrawing.id, { locked: !selectedDrawing.locked }, pane.id)}
              className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
              title={selectedDrawing.locked ? 'Unlock drawing' : 'Lock drawing'}
            >
              {selectedDrawing.locked ? <Lock className="w-3.5 h-3.5 text-amber-500" /> : <Unlock className="w-3.5 h-3.5" />}
            </button>
            <button
              onClick={() => cloneDrawing(selectedDrawing.id, pane.id)}
              className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
              title="Clone drawing"
            >
              <Copy className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => removeDrawing(selectedDrawing.id, pane.id)}
              className="p-1 rounded hover:bg-rose-500/15 text-rose-500"
              title="Delete drawing (Del / Backspace)"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Expandable Full Drawing Style / Settings Panel */}
          {drawingSettingsOpen && (
            <div className="w-72 p-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white/98 dark:bg-[#161C27]/98 shadow-xl text-xs space-y-2.5">
              <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-1.5">
                <span className="font-semibold text-slate-800 dark:text-slate-100">
                  {DRAWING_TOOL_META.find((m) => m.id === selectedDrawing.tool)?.label ?? selectedDrawing.tool} Settings
                </span>
                <button
                  onClick={() => setDrawingSettingsOpen(false)}
                  className="p-0.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Stroke Color */}
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400">Stroke Color</span>
                <div className="flex items-center gap-1.5">
                  <input
                    type="color"
                    value={selectedDrawing.color.startsWith('#') && selectedDrawing.color.length === 7 ? selectedDrawing.color : '#3B82F6'}
                    onChange={(e) => updateDrawing(selectedDrawing.id, { color: e.target.value }, pane.id)}
                    className="w-6 h-5 rounded cursor-pointer border border-slate-300 dark:border-slate-700 bg-transparent"
                  />
                  <span className="font-mono text-[10.5px] text-slate-600 dark:text-slate-300 uppercase">
                    {selectedDrawing.color}
                  </span>
                </div>
              </div>

              {/* Fill Color (for shapes, channels, zones) */}
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400">Fill Color</span>
                <div className="flex items-center gap-1.5">
                  <input
                    type="color"
                    value={
                      selectedDrawing.fillColor && selectedDrawing.fillColor.startsWith('#')
                        ? selectedDrawing.fillColor.slice(0, 7)
                        : selectedDrawing.color.slice(0, 7)
                    }
                    onChange={(e) =>
                      updateDrawing(selectedDrawing.id, { fillColor: `${e.target.value}2E` }, pane.id)
                    }
                    className="w-6 h-5 rounded cursor-pointer border border-slate-300 dark:border-slate-700 bg-transparent"
                  />
                  <button
                    onClick={() => updateDrawing(selectedDrawing.id, { fillColor: undefined }, pane.id)}
                    className="px-1.5 py-0.5 rounded text-[10px] bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700"
                  >
                    Default
                  </button>
                </div>
              </div>

              {/* Line Width Slider */}
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 dark:text-slate-400">Line Width</span>
                  <span className="font-mono text-[10.5px] text-slate-700 dark:text-slate-200">
                    {selectedDrawing.lineWidth}px
                  </span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={5}
                  step={0.5}
                  value={selectedDrawing.lineWidth}
                  onChange={(e) =>
                    updateDrawing(selectedDrawing.id, { lineWidth: parseFloat(e.target.value) }, pane.id)
                  }
                  className="w-full accent-blue-600"
                />
              </div>

              {/* Line Style Selector */}
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400">Line Style</span>
                <div className="flex items-center gap-1">
                  {(['solid', 'dashed', 'dotted'] as const).map((style) => (
                    <button
                      key={style}
                      onClick={() => updateDrawing(selectedDrawing.id, { lineStyle: style }, pane.id)}
                      className={`px-2 py-0.5 rounded text-[10.5px] capitalize ${
                        selectedDrawing.lineStyle === style
                          ? 'bg-blue-600 text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                      }`}
                    >
                      {style}
                    </button>
                  ))}
                </div>
              </div>

              {/* Editable Text Content for Text Annotations */}
              {selectedDrawing.tool === 'text' && (
                <div className="space-y-1">
                  <span className="text-slate-500 dark:text-slate-400">Note Text</span>
                  <input
                    type="text"
                    value={selectedDrawing.text ?? ''}
                    onChange={(e) => updateDrawing(selectedDrawing.id, { text: e.target.value }, pane.id)}
                    className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0E14] text-slate-900 dark:text-slate-100 text-xs outline-none focus:border-blue-500"
                  />
                </div>
              )}

              {/* Quick Actions Footer */}
              <div className="flex items-center justify-between pt-1.5 border-t border-slate-200 dark:border-slate-800">
                <button
                  onClick={() => updateDrawing(selectedDrawing.id, { locked: !selectedDrawing.locked }, pane.id)}
                  className="flex items-center gap-1 px-2 py-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
                >
                  {selectedDrawing.locked ? <Unlock className="w-3 h-3" /> : <Lock className="w-3 h-3" />}
                  <span>{selectedDrawing.locked ? 'Unlock' : 'Lock'}</span>
                </button>
                <button
                  onClick={() => removeDrawing(selectedDrawing.id, pane.id)}
                  className="flex items-center gap-1 px-2 py-1 rounded text-rose-500 hover:bg-rose-500/10 font-medium"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Delete</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Right-Click Context Menu on Existing Drawings */}
      {contextMenu && contextDrawing && (
        <div
          className="absolute z-40 w-48 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white/98 dark:bg-[#161C27]/98 shadow-xl text-xs"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onPointerDown={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
        >
          <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400 border-b border-slate-200 dark:border-slate-800 mb-0.5">
            {DRAWING_TOOL_META.find((m) => m.id === contextDrawing.tool)?.label ?? contextDrawing.tool}
          </div>
          <button
            onClick={() => {
              setSelectedDrawingId(contextDrawing.id);
              setDrawingSettingsOpen(true);
              setContextMenu(null);
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-blue-500" />
            <span>Settings / Style…</span>
          </button>
          <button
            onClick={() => {
              cloneDrawing(contextDrawing.id, pane.id);
              setContextMenu(null);
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Copy className="w-3.5 h-3.5 text-slate-400" />
            <span>Clone Drawing</span>
          </button>
          <div className="my-1 border-t border-slate-200 dark:border-slate-800" />
          <button
            onClick={() => {
              reorderDrawing(contextDrawing.id, 'down', pane.id);
              setContextMenu(null);
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <ArrowUp className="w-3.5 h-3.5 text-slate-400" />
            <span>Bring Forward</span>
          </button>
          <button
            onClick={() => {
              reorderDrawing(contextDrawing.id, 'up', pane.id);
              setContextMenu(null);
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <ArrowDown className="w-3.5 h-3.5 text-slate-400" />
            <span>Send Backward</span>
          </button>
          <div className="my-1 border-t border-slate-200 dark:border-slate-800" />
          <button
            onClick={() => {
              updateDrawing(contextDrawing.id, { locked: !contextDrawing.locked }, pane.id);
              setContextMenu(null);
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            {contextDrawing.locked ? (
              <Unlock className="w-3.5 h-3.5 text-amber-500" />
            ) : (
              <Lock className="w-3.5 h-3.5 text-slate-400" />
            )}
            <span>{contextDrawing.locked ? 'Unlock' : 'Lock'}</span>
          </button>
          <button
            onClick={() => {
              updateDrawing(contextDrawing.id, { visible: false }, pane.id);
              setSelectedDrawingId(null);
              setContextMenu(null);
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <EyeOff className="w-3.5 h-3.5 text-slate-400" />
            <span>Hide</span>
          </button>
          <div className="my-1 border-t border-slate-200 dark:border-slate-800" />
          <button
            onClick={() => {
              removeDrawing(contextDrawing.id, pane.id);
              setContextMenu(null);
            }}
            className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-rose-500 hover:bg-rose-500/10 font-medium"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Delete</span>
          </button>
        </div>
      )}

      {/* Inline Text Note Input */}
      {textPromptState && (
        <div
          className="absolute z-30 flex items-center gap-1 p-1.5 rounded-md border border-blue-500 bg-white dark:bg-[#161C27] shadow-xl"
          style={{ left: textPromptState.x, top: Math.max(12, textPromptState.y - 16) }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <input
            autoFocus
            type="text"
            placeholder="Type note..."
            value={textPromptState.value}
            onChange={(e) => setTextPromptState({ ...textPromptState, value: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && textPromptState.value.trim()) {
                addDrawing(
                  {
                    id: `draw_${Math.random().toString(36).slice(2, 9)}`,
                    tool: 'text',
                    points: [textPromptState.point],
                    text: textPromptState.value.trim(),
                    color: colors.accent,
                    lineWidth: 1.5,
                    lineStyle: 'solid',
                    locked: false,
                    visible: true,
                  },
                  pane.id
                );
                setTextPromptState(null);
              } else if (e.key === 'Escape') {
                setTextPromptState(null);
              }
            }}
            className="w-40 px-2 py-1 text-xs rounded bg-slate-50 dark:bg-[#0B0E14] text-slate-900 dark:text-slate-100 outline-none"
          />
          <button
            onClick={() => {
              if (textPromptState.value.trim()) {
                addDrawing(
                  {
                    id: `draw_${Math.random().toString(36).slice(2, 9)}`,
                    tool: 'text',
                    points: [textPromptState.point],
                    text: textPromptState.value.trim(),
                    color: colors.accent,
                    lineWidth: 1.5,
                    lineStyle: 'solid',
                    locked: false,
                    visible: true,
                  },
                  pane.id
                );
              }
              setTextPromptState(null);
            }}
            className="px-2 py-1 text-xs font-medium bg-blue-600 text-white rounded hover:bg-blue-500"
          >
            Add
          </button>
        </div>
      )}

      {/* Subtle Bottom-Right Scale Quick Controls */}
      <div className="absolute right-[76px] bottom-8 z-10 flex items-center gap-1 text-[10px] font-mono">
        <button
          onClick={() => toggleChartFlag('logScale', pane.id)}
          className={`px-1.5 py-0.5 rounded border transition-colors ${
            pane.logScale
              ? 'border-blue-500 bg-blue-600 text-white'
              : 'border-slate-300/60 dark:border-slate-700/70 bg-white/80 dark:bg-[#11161F]/80 text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
          title="Toggle logarithmic price scale"
        >
          LOG
        </button>
        <button
          onClick={() => {
            camRef.current.manualPriceMin = null;
            camRef.current.manualPriceMax = null;
            camRef.current.velocityY = 0;
            setAutoScale(true, pane.id);
            dirtyRef.current = true;
          }}
          className={`px-1.5 py-0.5 rounded border transition-colors ${
            pane.autoScale
              ? 'border-blue-500 bg-blue-600 text-white'
              : 'border-slate-300/60 dark:border-slate-700/70 bg-white/80 dark:bg-[#11161F]/80 text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
          title="Reset to auto-scale price axis (or double-click price axis)"
        >
          AUTO
        </button>
      </div>

      {/* Loading overlay */}
      {loading && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#0B0E14]/55 backdrop-blur-[1px] z-20">
          <div className="text-xs font-mono text-slate-300">
            Loading real {pane.symbol} {pane.timeframe} bars…
          </div>
        </div>
      )}

      {/* Honest Error State (Zero fabricated fallback data, never substitutes another symbol) */}
      {!loading && loadError && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-white/92 dark:bg-[#0B0E14]/92 z-20 p-6 text-center">
          <div className="text-sm font-semibold font-mono text-slate-900 dark:text-slate-100">
            {loadError.startsWith('No clean data for ') ? loadError : `No data for ${pane.symbol}`}
          </div>
          <button
            onClick={() => setReloadNonce((n) => n + 1)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Retry Live Feed
          </button>
        </div>
      )}
    </div>
  );
};
