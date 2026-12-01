export type AssetClass = 'crypto' | 'forex' | 'metals' | 'indices';

export type Timeframe = '1m' | '5m' | '15m' | '30m' | '1h' | '4h' | '1D' | '1W';

export type ChartSeriesType =
  | 'candles'
  | 'hollow'
  | 'heikinAshi'
  | 'bar'
  | 'line'
  | 'area'
  | 'baseline'
  | 'footprint';

export interface OHLCV {
  time: number; // Unix timestamp in seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  buyVolume?: number; // For order flow / footprint
}

export interface SymbolInfo {
  ticker: string;
  name: string;
  exchange: string;
  assetClass: AssetClass;
  precision: number;
  tickSize: number;
  provider: 'binance' | 'yahoo';
  binanceSymbol?: string;
  yahooSymbol?: string;
  sector?: string;
}

export interface DrawingTemplate {
  id: string;
  name: string;
  color: string;
  lineWidth: number;
  lineStyle: 'solid' | 'dashed' | 'dotted';
}

export interface QuoteSnapshot {
  ticker: string;
  price: number;
  prevClose: number;
  change: number;
  changePercent: number;
  high24h: number;
  low24h: number;
  volume24h: number;
  bid: number;
  ask: number;
  sparkline: number[];
  rsi14: number | null;
  trend: 'Bullish' | 'Bearish' | 'Neutral';
  updatedAt: number;
  source: 'binance' | 'yahoo';
}

export type IndicatorCategory =
  | 'Moving Averages'
  | 'Trend & Overlays'
  | 'Momentum & Oscillators'
  | 'Volatility & Strength'
  | 'Volume & Order Flow';

export interface IndicatorParamSchema {
  key: string;
  label: string;
  type: 'number' | 'select' | 'boolean';
  min?: number;
  max?: number;
  step?: number;
  options?: string[];
  defaultValue: number | string | boolean;
}

export interface IndicatorDefinition {
  id: string;
  name: string;
  shortName: string;
  category: IndicatorCategory;
  overlay: boolean; // true = drawn on price pane; false = own sub-pane
  description: string;
  params: IndicatorParamSchema[];
  defaultColors: string[];
  referenceLines?: { value: number; color: string; dashed?: boolean }[];
}

export interface IndicatorInstance {
  instanceId: string;
  definitionId: string;
  visible: boolean;
  params: Record<string, number | string | boolean>;
  colors: string[];
  lineWidth: number;
  paneHeight?: number;
}

export interface IndicatorPlotSeries {
  name: string;
  type: 'line' | 'histogram' | 'area' | 'dots' | 'cloud-upper' | 'cloud-lower' | 'step';
  values: Float64Array;
  color: string;
  secondaryColor?: string;
  lineWidth?: number;
  dashed?: boolean;
  fillToSeriesIndex?: number;
  fillColor?: string;
  bearFillColor?: string;
}

export interface IndicatorOutput {
  instanceId: string;
  definitionId: string;
  label: string;
  overlay: boolean;
  series: IndicatorPlotSeries[];
  referenceLines?: { value: number; color: string; dashed?: boolean }[];
}

export type DrawingToolType =
  | 'cursor'
  | 'trendline'
  | 'ray'
  | 'horizontal'
  | 'vertical'
  | 'channel'
  | 'fibRetracement'
  | 'fibExtension'
  | 'fibFan'
  | 'fibTimeZone'
  | 'pitchfork'
  | 'gannBox'
  | 'rectangle'
  | 'ellipse'
  | 'triangle'
  | 'arrow'
  | 'brush'
  | 'text'
  | 'priceRange'
  | 'dateRange'
  | 'longPosition'
  | 'shortPosition'
  | 'measure';

export interface DrawingPoint {
  time: number; // Unix seconds
  price: number;
}

export interface DrawingObject {
  id: string;
  tool: Exclude<DrawingToolType, 'cursor'>;
  points: DrawingPoint[];
  color: string;
  fillColor?: string;
  lineWidth: number;
  lineStyle: 'solid' | 'dashed' | 'dotted';
  text?: string;
  locked: boolean;
  visible: boolean;
  label?: string;
  stopPrice?: number;
  targetPrice?: number;
}

export type LayoutMode = '1' | '2v' | '2h' | '4';

export interface ChartPaneConfig {
  id: string;
  symbol: string;
  timeframe: Timeframe;
  seriesType: ChartSeriesType;
  showVolume: boolean;
  showVolumeProfile: boolean;
  showGrid: boolean;
  logScale: boolean;
  autoScale: boolean;
  indicators: IndicatorInstance[];
  drawings: DrawingObject[];
  drawingsBySymbol?: Record<string, DrawingObject[]>;
  customScriptOutputs?: ScriptPlotOutput[];
}

export interface WorkspaceLinkSettings {
  syncSymbol: boolean;
  syncTimeframe: boolean;
  syncCrosshair: boolean;
  syncTime: boolean;
}

export type ThemeMode = 'dark' | 'light' | 'high-contrast';

export interface ChartColorSettings {
  bullCandle: string;
  bearCandle: string;
  bullWick: string;
  bearWick: string;
  background: string;
  grid: string;
  crosshair: string;
  accent: string;
}

export interface WatchlistGroup {
  id: string;
  name: string;
  color: string;
  symbols: string[];
  collapsed?: boolean;
}

export type AlertCondition =
  | 'price_above'
  | 'price_below'
  | 'price_cross'
  | 'rsi_overbought'
  | 'rsi_oversold'
  | 'ema_cross_up'
  | 'ema_cross_down'
  | 'script_signal';

export interface PriceAlert {
  id: string;
  symbol: string;
  timeframe: Timeframe;
  condition: AlertCondition;
  targetValue: number;
  name: string;
  webhookUrl?: string;
  notifyBrowser: boolean;
  active: boolean;
  triggeredAt?: number;
  createdAt: number;
}

export interface KestrelScript {
  id: string;
  name: string;
  description: string;
  code: string;
  overlay: boolean;
  visibility: 'private' | 'public';
  version: number;
  author: string;
  updatedAt: number;
}

export interface ScriptPlotOutput {
  name: string;
  values: Float64Array;
  color: string;
  overlay: boolean;
  type: 'line' | 'histogram';
}

export interface BacktestTrade {
  id: number;
  side: 'long' | 'short';
  entryTime: number;
  entryPrice: number;
  exitTime: number;
  exitPrice: number;
  size: number;
  pnl: number;
  pnlPercent: number;
  barsHeld: number;
  isOpen?: boolean;
}

export interface BacktestConfig {
  initialCapital: number;
  commissionBps: number;
  positionSizePct: number;
}

export interface BacktestResult {
  scriptName: string;
  symbol: string;
  timeframe: Timeframe;
  initialCapital: number;
  finalCapital: number;
  netProfit: number;
  netProfitPercent: number;
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  winRate: number;
  profitFactor: number;
  maxDrawdownPercent: number;
  sharpeRatio: number;
  sortinoRatio: number;
  expectancy: number;
  avgWin: number;
  avgLoss: number;
  avgTradePnl: number;
  openPositionPnl: number;
  commissionBps: number;
  positionSizePct: number;
  equityCurve: { time: number; equity: number }[];
  trades: BacktestTrade[];
  signals: { index: number; time: number; price: number; type: 'buy' | 'sell' }[];
  plots: ScriptPlotOutput[];
  errors: string[];
}

export interface MarketNewsItem {
  id: string;
  title: string;
  source: string;
  url: string;
  publishedAt: number;
  symbols: string[];
  category: 'Crypto' | 'Forex' | 'Metals' | 'Indices' | 'Macro';
}

export interface PaperPosition {
  id: string;
  symbol: string;
  side: 'long' | 'short';
  qty: number;
  entryPrice: number;
  openedAt: number;
}

export interface CrosshairState {
  visible: boolean;
  sourceChartId: string | null;
  time: number | null;
  price: number | null;
  barIndex: number | null;
}

export interface PaneViewportSnapshot {
  rightOffset: number;
  barSpacing: number;
  manualPriceMin: number | null;
  manualPriceMax: number | null;
  autoScale: boolean;
}

export interface SavedWorkspaceLayout {
  id: string;
  name: string;
  savedAt: number;
  layoutMode: LayoutMode;
  activeChartId?: string;
  charts: ChartPaneConfig[];
  linkSettings: WorkspaceLinkSettings;
  paneViewports?: Record<string, PaneViewportSnapshot>;
}
