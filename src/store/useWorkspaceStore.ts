import { create } from 'zustand';
import {
  BacktestResult,
  ChartColorSettings,
  ChartPaneConfig,
  ChartSeriesType,
  DrawingObject,
  DrawingTemplate,
  DrawingToolType,
  IndicatorInstance,
  KestrelScript,
  LayoutMode,
  PaneViewportSnapshot,
  PaperPosition,
  PriceAlert,
  SavedWorkspaceLayout,
  ScriptPlotOutput,
  ThemeMode,
  Timeframe,
  WatchlistGroup,
  WorkspaceLinkSettings,
} from '../types/chart';
import { createIndicatorInstance, INDICATOR_TEMPLATES } from '../engine/indicators';
import { DEFAULT_SCRIPTS } from '../engine/scriptEngine';

import { TIMEFRAME_SECONDS } from '../engine/dataProviders';

function makeId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export interface CrosshairBroadcast {
  sourceId: string;
  time: number | null;
  price: number | null;
  visible: boolean;
}

export interface TimeRangeBroadcast {
  sourceId: string;
  rightOffset: number;
  barSpacing: number;
}

/**
 * High-frequency zero-React-rerender event bus for 120fps multi-chart crosshair & viewport sync
 */
class SyncBus {
  private crosshairListeners = new Set<(msg: CrosshairBroadcast) => void>();
  private timeRangeListeners = new Set<(msg: TimeRangeBroadcast) => void>();

  emitCrosshair(msg: CrosshairBroadcast) {
    this.crosshairListeners.forEach((cb) => cb(msg));
  }
  onCrosshair(cb: (msg: CrosshairBroadcast) => void): () => void {
    this.crosshairListeners.add(cb);
    return () => this.crosshairListeners.delete(cb);
  }
  emitTimeRange(msg: TimeRangeBroadcast) {
    this.timeRangeListeners.forEach((cb) => cb(msg));
  }
  onTimeRange(cb: (msg: TimeRangeBroadcast) => void): () => void {
    this.timeRangeListeners.add(cb);
    return () => this.timeRangeListeners.delete(cb);
  }
}

export const chartSyncBus = new SyncBus();

export const THEME_PRESETS: Record<ThemeMode, ChartColorSettings> = {
  dark: {
    bullCandle: '#0ECB81',
    bearCandle: '#F6465D',
    bullWick: '#0ECB81',
    bearWick: '#F6465D',
    background: '#0B0E14',
    grid: 'rgba(148, 163, 184, 0.08)',
    crosshair: 'rgba(148, 163, 184, 0.45)',
    accent: '#3B82F6',
  },
  light: {
    bullCandle: '#059669',
    bearCandle: '#E11D48',
    bullWick: '#059669',
    bearWick: '#E11D48',
    background: '#FFFFFF',
    grid: 'rgba(15, 23, 42, 0.07)',
    crosshair: 'rgba(15, 23, 42, 0.4)',
    accent: '#2563EB',
  },
  'high-contrast': {
    bullCandle: '#00FF9D',
    bearCandle: '#FF2E55',
    bullWick: '#00FF9D',
    bearWick: '#FF2E55',
    background: '#000000',
    grid: 'rgba(255, 255, 255, 0.14)',
    crosshair: 'rgba(255, 255, 255, 0.75)',
    accent: '#60A5FA',
  },
};

function makeDefaultPane(id: string, symbol: string, timeframe: Timeframe, withDefaultIndicators = false): ChartPaneConfig {
  return {
    id,
    symbol,
    timeframe,
    seriesType: 'candles',
    showVolume: true,
    showVolumeProfile: false,
    showGrid: true,
    logScale: false,
    autoScale: true,
    indicators: withDefaultIndicators
      ? [
          createIndicatorInstance('ema', { length: 20, source: 'close' }),
          { ...createIndicatorInstance('ema', { length: 50, source: 'close' }), colors: ['#3B82F6'] },
          createIndicatorInstance('rsi', { length: 14, maLength: 14 }),
        ]
      : [createIndicatorInstance('ema', { length: 21, source: 'close' })],
    drawings: [],
  };
}

const DEFAULT_WATCHLISTS: WatchlistGroup[] = [
  {
    id: 'wl-core',
    name: 'Core Markets',
    color: '#3B82F6',
    symbols: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'EURUSD', 'GBPUSD', 'USDJPY', 'XAUUSD', 'US500', 'US100'],
  },
  {
    id: 'wl-crypto',
    name: 'Crypto Majors',
    color: '#F59E0B',
    symbols: ['BTCUSDT', 'ETHUSDT', 'BNBUSDT', 'SOLUSDT', 'XRPUSDT', 'ADAUSDT', 'DOGEUSDT', 'AVAXUSDT', 'LINKUSDT', 'SUIUSDT'],
  },
  {
    id: 'wl-forex',
    name: 'Forex Majors',
    color: '#10B981',
    symbols: ['EURUSD', 'GBPUSD', 'USDJPY', 'USDCHF', 'AUDUSD', 'NZDUSD', 'USDCAD', 'DXY'],
  },
  {
    id: 'wl-fx-crosses',
    name: 'Forex Minors & Crosses',
    color: '#06B6D4',
    symbols: [
      'EURGBP', 'EURJPY', 'EURCHF', 'EURCAD', 'EURAUD', 'EURNZD',
      'GBPJPY', 'GBPCHF', 'GBPCAD', 'GBPAUD', 'GBPNZD',
      'AUDJPY', 'AUDCHF', 'AUDCAD', 'AUDNZD',
      'NZDJPY', 'NZDCHF', 'NZDCAD',
      'CADJPY', 'CADCHF', 'CHFJPY',
    ],
  },
  {
    id: 'wl-metals-indices',
    name: 'Metals & Indices',
    color: '#8B5CF6',
    symbols: ['XAUUSD', 'XAGUSD', 'DXY', 'US30', 'US100', 'US500', 'DE40', 'UK100', 'JP225'],
  },
];

const DEFAULT_ALERTS: PriceAlert[] = [
  {
    id: 'alert-default-rsi',
    symbol: 'EURUSD',
    timeframe: '1h',
    condition: 'rsi_oversold',
    targetValue: 30,
    name: 'EURUSD RSI Oversold (<30)',
    notifyBrowser: true,
    active: true,
    createdAt: Date.now() - 3600_000 * 6,
  },
];

export type RightPanelTab = 'watchlist' | 'alerts' | 'objects' | 'news' | null;
export type BottomPanelTab = 'script' | 'backtest' | 'screener' | 'paper' | null;

export interface BarReplayState {
  active: boolean;
  chartId: string | null;
  selectingBar: boolean;
  playing: boolean;
  speed: number;
  cutTime: number | null;
  currentIndex: number;
  totalBars: number;
  currentPrice: number | null;
  stepNonce: number;
  jumpLiveNonce: number;
}

export const DEFAULT_REPLAY_STATE: BarReplayState = {
  active: false,
  chartId: null,
  selectingBar: false,
  playing: false,
  speed: 1,
  cutTime: null,
  currentIndex: 0,
  totalBars: 0,
  currentPrice: null,
  stepNonce: 0,
  jumpLiveNonce: 0,
};

interface WorkspaceState {
  // Layout & Charts
  layoutMode: LayoutMode;
  activeChartId: string;
  charts: ChartPaneConfig[];
  linkSettings: WorkspaceLinkSettings;
  barCountLimit: number; // 1500 default, toggleable up to 100000 for high-scale stress testing

  // Theme & Colors
  theme: ThemeMode;
  colors: ChartColorSettings;

  // Drawing Controls
  activeTool: DrawingToolType;
  magnetMode: boolean;
  stayInDrawingMode: boolean;
  drawingsHidden: boolean;
  drawingsLocked: boolean;
  selectedDrawingId: string | null;

  // Panels & Modals
  rightTab: RightPanelTab;
  bottomTab: BottomPanelTab;
  bottomHeight: number;
  symbolSearchOpen: boolean;
  indicatorModalOpen: boolean;
  settingsModalOpen: boolean;
  alertModalOpen: boolean;
  shortcutsModalOpen: boolean;
  aiModalOpen: boolean;

  // User Data
  favoriteIndicators: string[];
  drawingTemplates: DrawingTemplate[];
  watchlists: WatchlistGroup[];
  alerts: PriceAlert[];
  scripts: KestrelScript[];
  activeScriptId: string;
  lastBacktest: BacktestResult | null;
  savedLayouts: SavedWorkspaceLayout[];
  paperBalance: number;
  paperPositions: PaperPosition[];
  toastMessage: string | null;

  // Unavailable Metals/Indices hidden if provider request fails
  unavailableSymbols: string[];
  markSymbolUnavailable: (symbol: string) => void;
  clearSymbolUnavailable: (symbol: string) => void;

  // Bar Replay (Visual Manual Backtesting)
  replay: BarReplayState;
  startBarReplay: () => void;
  exitBarReplay: () => void;
  setReplaySelecting: (selecting: boolean) => void;
  setReplayCut: (cutTime: number, currentIndex: number, totalBars: number, currentPrice: number) => void;
  updateReplayProgress: (currentIndex: number, totalBars: number, cutTime: number, currentPrice: number) => void;
  setReplayPlaying: (playing: boolean) => void;
  setReplaySpeed: (speed: number) => void;
  stepReplayForward: () => void;
  jumpReplayToLive: () => void;

  // Actions
  setLayoutMode: (mode: LayoutMode) => void;
  setActiveChartId: (id: string) => void;
  setSymbol: (symbol: string, chartId?: string, onlyActive?: boolean) => void;
  setTimeframe: (tf: Timeframe, chartId?: string) => void;
  setSeriesType: (type: ChartSeriesType, chartId?: string) => void;
  toggleChartFlag: (flag: 'showVolume' | 'showVolumeProfile' | 'showGrid' | 'logScale' | 'autoScale', chartId?: string) => void;
  setAutoScale: (value: boolean, chartId?: string) => void;
  setLinkSetting: (key: keyof WorkspaceLinkSettings, value: boolean) => void;
  setBarCountLimit: (count: number) => void;

  // Theme
  setTheme: (theme: ThemeMode) => void;
  updateColor: (key: keyof ChartColorSettings, value: string) => void;

  // Indicators (capped at 8 per pane)
  focusedIndicatorId: string | null;
  setFocusedIndicatorId: (instanceId: string | null) => void;
  addIndicator: (definitionId: string, params?: Record<string, number | string | boolean>, chartId?: string) => boolean;
  duplicateIndicator: (instanceId: string, chartId?: string) => boolean;
  updateIndicator: (instanceId: string, patch: Partial<IndicatorInstance>, chartId?: string) => void;
  removeIndicator: (instanceId: string, chartId?: string) => void;
  applyIndicatorTemplate: (templateId: string, chartId?: string) => void;
  toggleFavoriteIndicator: (definitionId: string) => void;
  setChartScriptPlots: (plots: ScriptPlotOutput[], chartId?: string) => void;

  // Drawings
  setActiveTool: (tool: DrawingToolType) => void;
  toggleMagnet: () => void;
  toggleStayInDrawing: () => void;
  toggleHideDrawings: () => void;
  toggleLockDrawings: () => void;
  setSelectedDrawingId: (id: string | null) => void;
  addDrawing: (drawing: DrawingObject, chartId?: string) => void;
  updateDrawing: (drawingId: string, patch: Partial<DrawingObject>, chartId?: string) => void;
  cloneDrawing: (drawingId: string, chartId?: string) => void;
  reorderDrawing: (drawingId: string, direction: 'up' | 'down', chartId?: string) => void;
  removeDrawing: (drawingId: string, chartId?: string) => void;
  clearDrawings: (chartId?: string) => void;
  saveDrawingTemplate: (name: string, drawing: DrawingObject) => void;
  applyDrawingTemplate: (drawingId: string, templateId: string, chartId?: string) => void;

  // UI Navigation
  setRightTab: (tab: RightPanelTab) => void;
  setBottomTab: (tab: BottomPanelTab) => void;
  setBottomHeight: (h: number) => void;
  setModal: (
    modal: 'symbolSearchOpen' | 'indicatorModalOpen' | 'settingsModalOpen' | 'alertModalOpen' | 'shortcutsModalOpen' | 'aiModalOpen',
    open: boolean
  ) => void;

  // Watchlists & Alerts
  addSymbolToWatchlist: (groupId: string, ticker: string) => void;
  removeSymbolFromWatchlist: (groupId: string, ticker: string) => void;
  createWatchlist: (name: string, color: string) => void;
  toggleWatchlistCollapse: (groupId: string) => void;
  addAlert: (alert: Omit<PriceAlert, 'id' | 'createdAt'>) => void;
  toggleAlert: (id: string) => void;
  triggerAlert: (id: string) => void;
  removeAlert: (id: string) => void;

  // Scripts & Backtesting
  setActiveScriptId: (id: string) => void;
  updateScriptCode: (id: string, code: string) => void;
  createScript: (name: string, code: string, overlay?: boolean) => string;
  forkScript: (id: string) => void;
  toggleScriptVisibility: (id: string) => void;
  setLastBacktest: (res: BacktestResult | null) => void;

  // Paper Trading
  openPaperPosition: (symbol: string, side: 'long' | 'short', qty: number, price: number, quotes?: Record<string, { price: number }>) => boolean;
  closePaperPosition: (id: string, currentPrice: number) => void;
  closeAllPaperPositions: (prices: Record<string, number>) => void;
  resetPaperAccount: () => void;

  // Workspace Persistence & Named Layouts (stored in localStorage under kestrel.layouts.v1)
  layoutRestoreNonce: number;
  pendingPaneViewports: Record<string, PaneViewportSnapshot>;
  consumePendingViewport: (chartId: string) => PaneViewportSnapshot | null;
  saveWorkspaceLayout: (name: string, paneViewports?: Record<string, PaneViewportSnapshot>) => void;
  loadWorkspaceLayout: (id: string) => void;
  renameWorkspaceLayout: (id: string, name: string) => void;
  deleteWorkspaceLayout: (id: string) => void;
  hydrateFromSnapshot: (snapshot: Partial<SavedWorkspaceLayout>) => void;
  showToast: (msg: string) => void;
}

const STORAGE_KEY = 'kestrel_workspace_v1';
export const NAMED_LAYOUTS_STORAGE_KEY = 'kestrel.layouts.v1';
export const MAX_INDICATORS_PER_CHART = 8;

function cloneChartPanes(charts: ChartPaneConfig[]): ChartPaneConfig[] {
  return charts.map((c) => {
    const clonedBySym: Record<string, DrawingObject[]> | undefined = c.drawingsBySymbol
      ? Object.fromEntries(
          Object.entries(c.drawingsBySymbol).map(([sym, list]) => [
            sym,
            Array.isArray(list)
              ? list.map((d) => ({ ...d, points: d.points.map((pt) => ({ ...pt })) }))
              : [],
          ])
        )
      : undefined;
    return {
      ...c,
      customScriptOutputs: undefined,
      indicators: (Array.isArray(c.indicators) ? c.indicators : []).map((ind) => ({
        ...ind,
        params: { ...ind.params },
        colors: [...ind.colors],
      })),
      drawings: (Array.isArray(c.drawings) ? c.drawings : []).map((d) => ({
        ...d,
        points: d.points.map((pt) => ({ ...pt })),
      })),
      drawingsBySymbol: clonedBySym,
    };
  });
}

function loadPersisted(): Partial<WorkspaceState> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Partial<WorkspaceState>;
  } catch {
    return {};
  }
}

function loadNamedLayouts(fallbackLegacy?: SavedWorkspaceLayout[]): SavedWorkspaceLayout[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(NAMED_LAYOUTS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed as SavedWorkspaceLayout[];
    }
    if (Array.isArray(fallbackLegacy) && fallbackLegacy.length > 0) {
      window.localStorage.setItem(NAMED_LAYOUTS_STORAGE_KEY, JSON.stringify(fallbackLegacy));
      return fallbackLegacy;
    }
    return [];
  } catch {
    return [];
  }
}

function persistNamedLayouts(layouts: SavedWorkspaceLayout[]) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(NAMED_LAYOUTS_STORAGE_KEY, JSON.stringify(layouts));
  } catch {
    // Ignore quota errors
  }
}

function persistSlice(state: WorkspaceState) {
  if (typeof window === 'undefined') return;
  try {
    const payload = {
      layoutMode: state.layoutMode,
      activeChartId: state.activeChartId,
      charts: state.charts.map((c) => ({ ...c, customScriptOutputs: undefined })),
      linkSettings: state.linkSettings,
      theme: state.theme,
      colors: state.colors,
      favoriteIndicators: state.favoriteIndicators,
      drawingTemplates: state.drawingTemplates,
      watchlists: state.watchlists,
      alerts: state.alerts,
      scripts: state.scripts,
      savedLayouts: state.savedLayouts,
      paperBalance: state.paperBalance,
      paperPositions: state.paperPositions,
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore quota errors
  }
}

const persisted = loadPersisted();
const initialSavedLayouts = loadNamedLayouts(persisted.savedLayouts);

const initialCharts: ChartPaneConfig[] =
  Array.isArray(persisted.charts) && persisted.charts.length === 4
    ? persisted.charts.map((c, i) => ({
        ...makeDefaultPane(c.id || `chart-${i + 1}`, c.symbol || 'BTCUSDT', c.timeframe || '15m', i === 0),
        ...c,
        indicators: Array.isArray(c.indicators) ? c.indicators : [],
        drawings: Array.isArray(c.drawings) ? c.drawings : [],
      }))
    : [
        makeDefaultPane('chart-1', 'BTCUSDT', '15m', true),
        makeDefaultPane('chart-2', 'ETHUSDT', '15m', false),
        makeDefaultPane('chart-3', 'XAUUSD', '1h', false),
        makeDefaultPane('chart-4', 'EURUSD', '1h', false),
      ];

const initialTheme: ThemeMode = persisted.theme ?? 'dark';

export const useWorkspaceStore = create<WorkspaceState>((set, get) => {
  const mutateAndSave = (updater: (s: WorkspaceState) => Partial<WorkspaceState>) => {
    set((s) => {
      const next = { ...s, ...updater(s) };
      persistSlice(next);
      return next;
    });
  };

  const initialLayout: LayoutMode = persisted.layoutMode ?? '1';
  const visibleCount = initialLayout === '1' ? 1 : initialLayout === '2v' || initialLayout === '2h' ? 2 : 4;
  const visibleIds = initialCharts.slice(0, visibleCount).map((c) => c.id);
  const initialActiveChartId =
    persisted.activeChartId && visibleIds.includes(persisted.activeChartId)
      ? persisted.activeChartId
      : initialCharts[0].id;

  return {
    layoutMode: initialLayout,
    activeChartId: initialActiveChartId,
    charts: initialCharts,
    linkSettings: persisted.linkSettings ?? {
      syncSymbol: false,
      syncTimeframe: false,
      syncCrosshair: true,
      syncTime: false,
    },
    barCountLimit: 1000,

    theme: initialTheme,
    colors: persisted.colors ?? { ...THEME_PRESETS[initialTheme] },

    activeTool: 'cursor',
    magnetMode: false,
    stayInDrawingMode: false,
    drawingsHidden: false,
    drawingsLocked: false,
    selectedDrawingId: null,

    rightTab: 'watchlist',
    bottomTab: null,
    bottomHeight: 280,
    symbolSearchOpen: false,
    indicatorModalOpen: false,
    settingsModalOpen: false,
    alertModalOpen: false,
    shortcutsModalOpen: false,
    aiModalOpen: false,

    favoriteIndicators: persisted.favoriteIndicators ?? ['ema', 'sma', 'bb', 'vwap', 'supertrend', 'rsi', 'macd', 'atr'],
    drawingTemplates: persisted.drawingTemplates ?? [
      { id: 'dt-support', name: 'Support Level', color: '#0ECB81', lineWidth: 2, lineStyle: 'solid' },
      { id: 'dt-resistance', name: 'Resistance Level', color: '#F6465D', lineWidth: 2, lineStyle: 'solid' },
      { id: 'dt-trend', name: 'Primary Trend', color: '#3B82F6', lineWidth: 1.5, lineStyle: 'solid' },
      { id: 'dt-trigger', name: 'Alert Trigger', color: '#F59E0B', lineWidth: 1.5, lineStyle: 'dashed' },
    ],
    watchlists: (() => {
      const base = persisted.watchlists ?? DEFAULT_WATCHLISTS;
      if (base.some((w) => w.id === 'wl-fx-crosses')) return base;
      const fxCrosses = DEFAULT_WATCHLISTS.find((w) => w.id === 'wl-fx-crosses');
      if (!fxCrosses) return base;
      const fxIdx = base.findIndex((w) => w.id === 'wl-forex');
      const copy = [...base];
      if (fxIdx >= 0) copy.splice(fxIdx + 1, 0, fxCrosses);
      else copy.push(fxCrosses);
      return copy;
    })(),
    alerts: persisted.alerts ?? DEFAULT_ALERTS,
    scripts: persisted.scripts ?? DEFAULT_SCRIPTS,
    activeScriptId: (persisted.scripts?.[0] ?? DEFAULT_SCRIPTS[0]).id,
    lastBacktest: null,
    savedLayouts: initialSavedLayouts,
    focusedIndicatorId: null,
    layoutRestoreNonce: 0,
    pendingPaneViewports: {},
    paperBalance: persisted.paperBalance ?? 100000,
    paperPositions: persisted.paperPositions ?? [],
    toastMessage: null,

    replay: { ...DEFAULT_REPLAY_STATE },
    startBarReplay: () =>
      set((s) => ({
        activeTool: 'cursor',
        selectedDrawingId: null,
        replay: {
          ...DEFAULT_REPLAY_STATE,
          active: true,
          chartId: s.activeChartId,
          selectingBar: true,
          speed: s.replay.speed || 1,
        },
      })),
    exitBarReplay: () =>
      set((s) => ({
        replay: {
          ...DEFAULT_REPLAY_STATE,
          speed: s.replay.speed || 1,
        },
      })),
    setReplaySelecting: (selecting) =>
      set((s) => ({
        activeTool: selecting ? 'cursor' : s.activeTool,
        replay: {
          ...s.replay,
          selectingBar: selecting,
          playing: selecting ? false : s.replay.playing,
        },
      })),
    setReplayCut: (cutTime, currentIndex, totalBars, currentPrice) =>
      set((s) => ({
        replay: {
          ...s.replay,
          selectingBar: false,
          playing: false,
          cutTime,
          currentIndex,
          totalBars,
          currentPrice,
        },
      })),
    updateReplayProgress: (currentIndex, totalBars, cutTime, currentPrice) =>
      set((s) => ({
        replay: {
          ...s.replay,
          currentIndex,
          totalBars,
          cutTime,
          currentPrice,
        },
      })),
    setReplayPlaying: (playing) =>
      set((s) => ({
        replay: {
          ...s.replay,
          playing: s.replay.cutTime !== null ? playing : false,
          selectingBar: playing ? false : s.replay.selectingBar,
        },
      })),
    setReplaySpeed: (speed) =>
      set((s) => ({
        replay: {
          ...s.replay,
          speed: Math.max(0.5, Math.min(10, speed)),
        },
      })),
    stepReplayForward: () =>
      set((s) => ({
        replay: {
          ...s.replay,
          playing: false,
          selectingBar: false,
          stepNonce: s.replay.stepNonce + 1,
        },
      })),
    jumpReplayToLive: () =>
      set((s) => ({
        replay: {
          ...s.replay,
          playing: false,
          selectingBar: false,
          jumpLiveNonce: s.replay.jumpLiveNonce + 1,
        },
      })),

    setLayoutMode: (mode) =>
      mutateAndSave((s) => {
        const count = mode === '1' ? 1 : mode === '2v' || mode === '2h' ? 2 : 4;
        const allowed = s.charts.slice(0, count).map((c) => c.id);
        return {
          layoutMode: mode,
          activeChartId: allowed.includes(s.activeChartId) ? s.activeChartId : s.charts[0].id,
        };
      }),
    setActiveChartId: (id) =>
      set((s) => (s.activeChartId === id ? s : { activeChartId: id, selectedDrawingId: null })),

    unavailableSymbols: [],
    markSymbolUnavailable: (symbol) =>
      set((s) =>
        s.unavailableSymbols.includes(symbol)
          ? s
          : { unavailableSymbols: [...s.unavailableSymbols, symbol] }
      ),
    clearSymbolUnavailable: (symbol) =>
      set((s) =>
        s.unavailableSymbols.includes(symbol)
          ? { unavailableSymbols: s.unavailableSymbols.filter((x) => x !== symbol) }
          : s
      ),

    setSymbol: (symbol, chartId, onlyActive = false) =>
      mutateAndSave((s) => {
        const targetId = chartId ?? s.activeChartId;
        const affectsReplay =
          s.replay.active &&
          (s.replay.chartId === targetId || (!onlyActive && s.linkSettings.syncSymbol));
        return {
          selectedDrawingId: null,
          ...(affectsReplay
            ? {
                replay: {
                  ...s.replay,
                  selectingBar: true,
                  playing: false,
                  cutTime: null,
                  currentIndex: 0,
                  totalBars: 0,
                  currentPrice: null,
                },
              }
            : {}),
          charts: s.charts.map((c) => {
            const shouldUpdate = (!onlyActive && s.linkSettings.syncSymbol) || c.id === targetId;
            if (!shouldUpdate || c.symbol === symbol) return c;
            const prevMap = { ...(c.drawingsBySymbol ?? {}), [c.symbol]: c.drawings };
            const restoredDrawings = prevMap[symbol] ?? [];
            return {
              ...c,
              symbol,
              drawings: restoredDrawings,
              drawingsBySymbol: prevMap,
              customScriptOutputs: undefined,
            };
          }),
        };
      }),

    setTimeframe: (timeframe, chartId) =>
      mutateAndSave((s) => {
        const targetId = chartId ?? s.activeChartId;
        return {
          charts: s.charts.map((c) =>
            s.linkSettings.syncTimeframe || c.id === targetId
              ? { ...c, timeframe, customScriptOutputs: undefined }
              : c
          ),
        };
      }),

    setSeriesType: (seriesType, chartId) =>
      mutateAndSave((s) => {
        const targetId = chartId ?? s.activeChartId;
        return {
          charts: s.charts.map((c) => (c.id === targetId ? { ...c, seriesType } : c)),
        };
      }),

    toggleChartFlag: (flag, chartId) =>
      mutateAndSave((s) => {
        const targetId = chartId ?? s.activeChartId;
        return {
          charts: s.charts.map((c) => (c.id === targetId ? { ...c, [flag]: !c[flag] } : c)),
        };
      }),

    setAutoScale: (value, chartId) =>
      mutateAndSave((s) => {
        const targetId = chartId ?? s.activeChartId;
        return {
          charts: s.charts.map((c) => (c.id === targetId ? { ...c, autoScale: value } : c)),
        };
      }),

    setLinkSetting: (key, value) =>
      mutateAndSave((s) => ({ linkSettings: { ...s.linkSettings, [key]: value } })),

    setBarCountLimit: (barCountLimit) => set({ barCountLimit }),

    setTheme: (theme) =>
      mutateAndSave(() => ({
        theme,
        colors: { ...THEME_PRESETS[theme] },
      })),

    updateColor: (key, value) =>
      mutateAndSave((s) => ({
        colors: { ...s.colors, [key]: value },
      })),

    setFocusedIndicatorId: (focusedIndicatorId) => set({ focusedIndicatorId }),

    addIndicator: (definitionId, params, chartId) => {
      const state = get();
      const targetId = chartId ?? state.activeChartId;
      const pane = state.charts.find((c) => c.id === targetId);
      if (pane && pane.indicators.length >= MAX_INDICATORS_PER_CHART) {
        state.showToast('Remove one indicator first');
        return false;
      }
      const inst = createIndicatorInstance(definitionId, params);
      mutateAndSave((s) => ({
        charts: s.charts.map((c) =>
          c.id === targetId ? { ...c, indicators: [...c.indicators, inst] } : c
        ),
        focusedIndicatorId: inst.instanceId,
      }));
      return true;
    },

    duplicateIndicator: (instanceId, chartId) => {
      const state = get();
      const targetId = chartId ?? state.activeChartId;
      const pane = state.charts.find((c) => c.id === targetId);
      if (!pane) return false;
      if (pane.indicators.length >= MAX_INDICATORS_PER_CHART) {
        state.showToast('Remove one indicator first');
        return false;
      }
      const orig = pane.indicators.find((i) => i.instanceId === instanceId);
      if (!orig) return false;
      const dup: IndicatorInstance = {
        ...orig,
        instanceId: `${orig.definitionId}_${Math.random().toString(36).slice(2, 8)}`,
        params: { ...orig.params },
        colors: [...orig.colors],
      };
      mutateAndSave((s) => ({
        charts: s.charts.map((c) =>
          c.id === targetId ? { ...c, indicators: [...c.indicators, dup] } : c
        ),
        focusedIndicatorId: dup.instanceId,
      }));
      return true;
    },

    updateIndicator: (instanceId, patch, chartId) =>
      mutateAndSave((s) => {
        const targetId = chartId ?? s.activeChartId;
        return {
          charts: s.charts.map((c) =>
            c.id === targetId
              ? {
                  ...c,
                  indicators: c.indicators.map((ind) =>
                    ind.instanceId === instanceId ? { ...ind, ...patch } : ind
                  ),
                }
              : c
          ),
        };
      }),

    removeIndicator: (instanceId, chartId) =>
      mutateAndSave((s) => {
        const targetId = chartId ?? s.activeChartId;
        return {
          charts: s.charts.map((c) =>
            c.id === targetId
              ? { ...c, indicators: c.indicators.filter((ind) => ind.instanceId !== instanceId) }
              : c
          ),
        };
      }),

    applyIndicatorTemplate: (templateId, chartId) =>
      mutateAndSave((s) => {
        const tpl = INDICATOR_TEMPLATES.find((t) => t.id === templateId);
        if (!tpl) return {};
        const targetId = chartId ?? s.activeChartId;
        const instances = tpl.instances.map((item) => ({
          ...item,
          instanceId: `${item.definitionId}_${Math.random().toString(36).slice(2, 8)}`,
        }));
        return {
          charts: s.charts.map((c) => (c.id === targetId ? { ...c, indicators: instances } : c)),
        };
      }),

    toggleFavoriteIndicator: (definitionId) =>
      mutateAndSave((s) => ({
        favoriteIndicators: s.favoriteIndicators.includes(definitionId)
          ? s.favoriteIndicators.filter((id) => id !== definitionId)
          : [...s.favoriteIndicators, definitionId],
      })),

    setChartScriptPlots: (plots, chartId) =>
      set((s) => {
        const targetId = chartId ?? s.activeChartId;
        return {
          charts: s.charts.map((c) =>
            c.id === targetId ? { ...c, customScriptOutputs: plots } : c
          ),
        };
      }),

    setActiveTool: (activeTool) => set({ activeTool }),
    toggleMagnet: () => set((s) => ({ magnetMode: !s.magnetMode })),
    toggleStayInDrawing: () => set((s) => ({ stayInDrawingMode: !s.stayInDrawingMode })),
    toggleHideDrawings: () => set((s) => ({ drawingsHidden: !s.drawingsHidden })),
    toggleLockDrawings: () => set((s) => ({ drawingsLocked: !s.drawingsLocked })),
    setSelectedDrawingId: (selectedDrawingId) => set({ selectedDrawingId }),

    addDrawing: (drawing, chartId) =>
      mutateAndSave((s) => {
        const targetId = chartId ?? s.activeChartId;
        return {
          charts: s.charts.map((c) =>
            c.id === targetId ? { ...c, drawings: [...c.drawings, drawing] } : c
          ),
          drawingsHidden: false,
          selectedDrawingId: drawing.id,
          activeTool: s.stayInDrawingMode ? s.activeTool : 'cursor',
        };
      }),

    updateDrawing: (drawingId, patch, chartId) =>
      mutateAndSave((s) => {
        const targetId = chartId ?? s.activeChartId;
        return {
          charts: s.charts.map((c) =>
            c.id === targetId
              ? {
                  ...c,
                  drawings: c.drawings.map((d) => (d.id === drawingId ? { ...d, ...patch } : d)),
                }
              : c
          ),
        };
      }),

    cloneDrawing: (drawingId, chartId) =>
      mutateAndSave((s) => {
        const targetId = chartId ?? s.activeChartId;
        const pane = s.charts.find((c) => c.id === targetId);
        const orig = pane?.drawings.find((d) => d.id === drawingId);
        if (!orig || !pane) return {};
        const stepSec = TIMEFRAME_SECONDS[pane.timeframe] ?? 900;
        const timeShift = stepSec * 4;
        const prices = orig.points.map((pt) => pt.price).filter((p) => Number.isFinite(p) && p > 0);
        const minP = prices.length ? Math.min(...prices) : 1;
        const maxP = prices.length ? Math.max(...prices) : 1;
        const spanP = maxP - minP;
        const priceShift = spanP > 0 ? spanP * 0.12 : minP * 0.0025;
        const clone: DrawingObject = {
          ...orig,
          id: makeId('draw'),
          locked: false,
          points: orig.points.map((pt) => ({ time: pt.time + timeShift, price: pt.price + priceShift })),
          ...(orig.stopPrice !== undefined ? { stopPrice: orig.stopPrice + priceShift } : {}),
          ...(orig.targetPrice !== undefined ? { targetPrice: orig.targetPrice + priceShift } : {}),
        };
        return {
          charts: s.charts.map((c) =>
            c.id === targetId ? { ...c, drawings: [...c.drawings, clone] } : c
          ),
          selectedDrawingId: clone.id,
        };
      }),

    reorderDrawing: (drawingId, direction, chartId) =>
      mutateAndSave((s) => {
        const targetId = chartId ?? s.activeChartId;
        return {
          charts: s.charts.map((c) => {
            if (c.id !== targetId) return c;
            const idx = c.drawings.findIndex((d) => d.id === drawingId);
            if (idx < 0) return c;
            const nextIdx = direction === 'up' ? idx - 1 : idx + 1;
            if (nextIdx < 0 || nextIdx >= c.drawings.length) return c;
            const list = c.drawings.slice();
            const [item] = list.splice(idx, 1);
            list.splice(nextIdx, 0, item);
            return { ...c, drawings: list };
          }),
        };
      }),

    removeDrawing: (drawingId, chartId) =>
      mutateAndSave((s) => {
        const targetId = chartId ?? s.activeChartId;
        return {
          charts: s.charts.map((c) =>
            c.id === targetId
              ? { ...c, drawings: c.drawings.filter((d) => d.id !== drawingId) }
              : c
          ),
          selectedDrawingId: s.selectedDrawingId === drawingId ? null : s.selectedDrawingId,
        };
      }),

    clearDrawings: (chartId) =>
      mutateAndSave((s) => {
        const targetId = chartId ?? s.activeChartId;
        return {
          charts: s.charts.map((c) => (c.id === targetId ? { ...c, drawings: [] } : c)),
          selectedDrawingId: null,
        };
      }),

    saveDrawingTemplate: (name, drawing) =>
      mutateAndSave((s) => ({
        drawingTemplates: [
          {
            id: makeId('dt'),
            name: name.trim() || `Template ${s.drawingTemplates.length + 1}`,
            color: drawing.color,
            lineWidth: drawing.lineWidth,
            lineStyle: drawing.lineStyle,
          },
          ...s.drawingTemplates,
        ],
      })),

    applyDrawingTemplate: (drawingId, templateId, chartId) =>
      mutateAndSave((s) => {
        const tpl = s.drawingTemplates.find((t) => t.id === templateId);
        if (!tpl) return {};
        const targetId = chartId ?? s.activeChartId;
        return {
          charts: s.charts.map((c) =>
            c.id === targetId
              ? {
                  ...c,
                  drawings: c.drawings.map((d) =>
                    d.id === drawingId
                      ? { ...d, color: tpl.color, lineWidth: tpl.lineWidth, lineStyle: tpl.lineStyle }
                      : d
                  ),
                }
              : c
          ),
        };
      }),

    setRightTab: (rightTab) =>
      set((s) => {
        const nextTab = s.rightTab === rightTab ? null : rightTab;
        const isNarrow = typeof window !== 'undefined' && window.innerWidth < 1280;
        const shouldCloseIndicators = nextTab !== null && (nextTab === 'objects' || isNarrow);
        return {
          rightTab: nextTab,
          indicatorModalOpen: shouldCloseIndicators ? false : s.indicatorModalOpen,
        };
      }),
    setBottomTab: (bottomTab) => set((s) => ({ bottomTab: s.bottomTab === bottomTab ? null : bottomTab })),
    setBottomHeight: (bottomHeight) => set({ bottomHeight: Math.max(180, Math.min(540, bottomHeight)) }),
    setModal: (modal, open) =>
      set((s) => {
        if (modal === 'indicatorModalOpen' && open) {
          const isNarrow = typeof window !== 'undefined' && window.innerWidth < 1280;
          const shouldCollapseRight = s.rightTab === 'objects' || (isNarrow && s.rightTab !== null);
          return {
            indicatorModalOpen: true,
            rightTab: shouldCollapseRight ? null : s.rightTab,
          };
        }
        return { [modal]: open } as Partial<WorkspaceState>;
      }),

    addSymbolToWatchlist: (groupId, ticker) =>
      mutateAndSave((s) => ({
        watchlists: s.watchlists.map((w) =>
          w.id === groupId && !w.symbols.includes(ticker)
            ? { ...w, symbols: [...w.symbols, ticker] }
            : w
        ),
      })),

    removeSymbolFromWatchlist: (groupId, ticker) =>
      mutateAndSave((s) => ({
        watchlists: s.watchlists.map((w) =>
          w.id === groupId ? { ...w, symbols: w.symbols.filter((sym) => sym !== ticker) } : w
        ),
      })),

    createWatchlist: (name, color) =>
      mutateAndSave((s) => ({
        watchlists: [
          ...s.watchlists,
          { id: makeId('wl'), name: name.trim() || 'Custom List', color, symbols: [] },
        ],
      })),

    toggleWatchlistCollapse: (groupId) =>
      mutateAndSave((s) => ({
        watchlists: s.watchlists.map((w) =>
          w.id === groupId ? { ...w, collapsed: !w.collapsed } : w
        ),
      })),

    addAlert: (alert) =>
      mutateAndSave((s) => ({
        alerts: [
          { ...alert, id: makeId('alert'), createdAt: Date.now() },
          ...s.alerts,
        ],
      })),

    toggleAlert: (id) =>
      mutateAndSave((s) => ({
        alerts: s.alerts.map((a) => (a.id === id ? { ...a, active: !a.active, triggeredAt: undefined } : a)),
      })),

    triggerAlert: (id) =>
      mutateAndSave((s) => ({
        alerts: s.alerts.map((a) =>
          a.id === id ? { ...a, active: false, triggeredAt: Date.now() } : a
        ),
      })),

    removeAlert: (id) =>
      mutateAndSave((s) => ({
        alerts: s.alerts.filter((a) => a.id !== id),
      })),

    setActiveScriptId: (activeScriptId) => set({ activeScriptId }),

    updateScriptCode: (id, code) =>
      mutateAndSave((s) => ({
        scripts: s.scripts.map((sc) =>
          sc.id === id ? { ...sc, code, version: sc.version + 1, updatedAt: Date.now() } : sc
        ),
      })),

    createScript: (name, code, overlay = true) => {
      const id = makeId('script');
      mutateAndSave((s) => ({
        scripts: [
          {
            id,
            name: name.trim() || 'Untitled Script',
            description: 'Custom KestrelScript indicator / strategy.',
            code,
            overlay,
            visibility: 'private',
            version: 1,
            author: 'Workspace User',
            updatedAt: Date.now(),
          },
          ...s.scripts,
        ],
        activeScriptId: id,
      }));
      return id;
    },

    forkScript: (id) => {
      const orig = get().scripts.find((sc) => sc.id === id);
      if (!orig) return;
      const newId = makeId('script');
      mutateAndSave((s) => ({
        scripts: [
          {
            ...orig,
            id: newId,
            name: `${orig.name} (Fork)`,
            visibility: 'private',
            version: 1,
            author: 'Workspace User',
            updatedAt: Date.now(),
          },
          ...s.scripts,
        ],
        activeScriptId: newId,
      }));
    },

    toggleScriptVisibility: (id) =>
      mutateAndSave((s) => ({
        scripts: s.scripts.map((sc) =>
          sc.id === id ? { ...sc, visibility: sc.visibility === 'public' ? 'private' : 'public' } : sc
        ),
      })),

    setLastBacktest: (lastBacktest) => set({ lastBacktest }),

    openPaperPosition: (symbol, side, qty, price, quotes) => {
      const s = get();
      if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price <= 0) {
        s.showToast('Enter a valid quantity and wait for live price');
        return false;
      }
      const orderNotional = qty * price;
      let usedNotional = 0;
      let unrealized = 0;
      for (const p of s.paperPositions) {
        const cur = quotes?.[p.symbol]?.price ?? p.entryPrice;
        usedNotional += p.entryPrice * p.qty;
        unrealized += p.side === 'long' ? (cur - p.entryPrice) * p.qty : (p.entryPrice - cur) * p.qty;
      }
      const equity = s.paperBalance + unrealized;
      const maxBuyingPower = Math.max(0, equity * 5 - usedNotional);
      if (orderNotional > maxBuyingPower) {
        s.showToast(
          `Insufficient buying power ($${maxBuyingPower.toLocaleString(undefined, { maximumFractionDigits: 0 })} available at 5x max leverage)`
        );
        return false;
      }
      mutateAndSave((state) => ({
        paperPositions: [
          {
            id: makeId('pos'),
            symbol,
            side,
            qty,
            entryPrice: price,
            openedAt: Date.now(),
          },
          ...state.paperPositions,
        ],
      }));
      return true;
    },

    closePaperPosition: (id, currentPrice) =>
      mutateAndSave((s) => {
        const pos = s.paperPositions.find((p) => p.id === id);
        if (!pos) return {};
        const pnl =
          pos.side === 'long'
            ? (currentPrice - pos.entryPrice) * pos.qty
            : (pos.entryPrice - currentPrice) * pos.qty;
        return {
          paperBalance: s.paperBalance + pnl,
          paperPositions: s.paperPositions.filter((p) => p.id !== id),
        };
      }),

    closeAllPaperPositions: (prices) =>
      mutateAndSave((s) => {
        if (s.paperPositions.length === 0) return {};
        let totalPnl = 0;
        for (const pos of s.paperPositions) {
          const cur = prices[pos.symbol] ?? pos.entryPrice;
          totalPnl +=
            pos.side === 'long'
              ? (cur - pos.entryPrice) * pos.qty
              : (pos.entryPrice - cur) * pos.qty;
        }
        return {
          paperBalance: s.paperBalance + totalPnl,
          paperPositions: [],
        };
      }),

    resetPaperAccount: () =>
      mutateAndSave(() => ({
        paperBalance: 100000,
        paperPositions: [],
      })),

    consumePendingViewport: (chartId) => {
      const current = get().pendingPaneViewports[chartId];
      if (!current) return null;
      set((s) => {
        const rest = { ...s.pendingPaneViewports };
        delete rest[chartId];
        return { pendingPaneViewports: rest };
      });
      return current;
    },

    saveWorkspaceLayout: (name, paneViewports) =>
      mutateAndSave((s) => {
        const snapshot: SavedWorkspaceLayout = {
          id: makeId('layout'),
          name: name.trim() || `Layout ${s.savedLayouts.length + 1}`,
          savedAt: Date.now(),
          layoutMode: s.layoutMode,
          activeChartId: s.activeChartId,
          charts: cloneChartPanes(s.charts),
          linkSettings: { ...s.linkSettings },
          paneViewports: paneViewports ? { ...paneViewports } : undefined,
        };
        const nextLayouts = [snapshot, ...s.savedLayouts];
        persistNamedLayouts(nextLayouts);
        return { savedLayouts: nextLayouts };
      }),

    loadWorkspaceLayout: (id) =>
      mutateAndSave((s) => {
        const found = s.savedLayouts.find((l) => l.id === id);
        if (!found) return {};
        const restoredCharts = cloneChartPanes(found.charts);
        const count = found.layoutMode === '1' ? 1 : found.layoutMode === '2v' || found.layoutMode === '2h' ? 2 : 4;
        const allowedIds = restoredCharts.slice(0, count).map((c) => c.id);
        const nextActiveId =
          found.activeChartId && allowedIds.includes(found.activeChartId)
            ? found.activeChartId
            : restoredCharts[0]?.id ?? 'chart-1';
        return {
          layoutMode: found.layoutMode,
          charts: restoredCharts,
          linkSettings: { ...found.linkSettings },
          activeChartId: nextActiveId,
          selectedDrawingId: null,
          pendingPaneViewports: found.paneViewports ? { ...found.paneViewports } : {},
          layoutRestoreNonce: s.layoutRestoreNonce + 1,
        };
      }),

    renameWorkspaceLayout: (id, name) =>
      mutateAndSave((s) => {
        const trimmed = name.trim();
        if (!trimmed) return {};
        const nextLayouts = s.savedLayouts.map((l) => (l.id === id ? { ...l, name: trimmed } : l));
        persistNamedLayouts(nextLayouts);
        return { savedLayouts: nextLayouts };
      }),

    deleteWorkspaceLayout: (id) =>
      mutateAndSave((s) => {
        const nextLayouts = s.savedLayouts.filter((l) => l.id !== id);
        persistNamedLayouts(nextLayouts);
        return { savedLayouts: nextLayouts };
      }),

    hydrateFromSnapshot: (snap) =>
      mutateAndSave((s) => {
        const validModes: LayoutMode[] = ['1', '2v', '2h', '4'];
        const nextMode: LayoutMode =
          snap.layoutMode && validModes.includes(snap.layoutMode) ? snap.layoutMode : s.layoutMode;
        let nextCharts = s.charts;
        if (Array.isArray(snap.charts) && snap.charts.length > 0) {
          const cloned = cloneChartPanes(snap.charts.slice(0, 4));
          // Ensure 4 panes always exist so switching to 2/4-pane layout afterwards works seamlessly
          while (cloned.length < 4) {
            const fallback = s.charts[cloned.length] ?? makeDefaultPane(`chart-${cloned.length + 1}`, 'EURUSD', '1h', false);
            cloned.push(cloneChartPanes([fallback])[0]);
          }
          nextCharts = cloned;
        }
        return {
          layoutMode: nextMode,
          charts: nextCharts,
          activeChartId: nextCharts[0]?.id ?? s.activeChartId,
          selectedDrawingId: null,
          linkSettings: snap.linkSettings ? { ...s.linkSettings, ...snap.linkSettings } : s.linkSettings,
        };
      }),

    showToast: (msg) => {
      set({ toastMessage: msg });
      setTimeout(() => {
        if (get().toastMessage === msg) {
          set({ toastMessage: null });
        }
      }, 3000);
    },
  };
});
