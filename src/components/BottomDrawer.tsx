import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Code2,
  Filter,
  GitFork,
  Globe,
  Loader2,
  Lock,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { AssetClass, QuoteSnapshot } from '../types/chart';
import { marketDataHub } from '../engine/dataProviders';
import { formatCompactVolume, formatPrice, SYMBOLS } from '../engine/symbols';
import { lintKestrelScript, runKestrelBacktestAsync } from '../engine/scriptEngine';
import { BottomPanelTab, useWorkspaceStore } from '../store/useWorkspaceStore';
import { chartBarsRegistry } from './ChartCanvas';

const AUTOCOMPLETE_SNIPPETS = [
  { label: 'ta.ema(close, 21)', detail: 'Exponential Moving Average' },
  { label: 'ta.sma(close, 50)', detail: 'Simple Moving Average' },
  { label: 'ta.wma(close, 20)', detail: 'Weighted Moving Average' },
  { label: 'ta.hma(close, 14)', detail: 'Hull Moving Average' },
  { label: 'ta.rsi(close, 14)', detail: 'Relative Strength Index' },
  { label: 'ta.macd(close, 12, 26, 9)', detail: 'MACD { macd, signal, hist }' },
  { label: 'ta.bb(close, 20, 2)', detail: 'Bollinger Bands { upper, basis, lower }' },
  { label: 'ta.vwap()', detail: 'Session VWAP' },
  { label: 'ta.atr(14)', detail: 'Average True Range' },
  { label: 'ta.highest(high, 20)', detail: 'Rolling Highest High' },
  { label: 'ta.lowest(low, 20)', detail: 'Rolling Lowest Low' },
  { label: 'ta.stdev(close, 20)', detail: 'Standard Deviation' },
  { label: 'ta.crossover(a, b, i)', detail: 'Bullish crossover check' },
  { label: 'ta.crossunder(a, b, i)', detail: 'Bearish crossunder check' },
  { label: 'plot(series, "Name", "#3B82F6")', detail: 'Plot overlay on price chart' },
  { label: 'plot(rsi, "RSI", "#A855F7", "line", false)', detail: 'Plot oscillator in sub-pane' },
  { label: 'strategy.entry(i, "long")', detail: 'Open or reverse long/short position' },
  { label: 'strategy.close(i)', detail: 'Close active position' },
];

type ScreenerSortKey = 'price' | 'changePercent' | 'volume24h' | 'rsi14' | null;

const EquityCurveCanvas: React.FC<{ data: { time: number; equity: number }[]; initial: number }> = ({
  data,
  initial,
}) => {
  const ref = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const cvs = ref.current;
    if (!cvs || data.length < 2) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = cvs.clientWidth;
    const h = cvs.clientHeight;
    cvs.width = Math.max(1, Math.floor(w * dpr));
    cvs.height = Math.max(1, Math.floor(h * dpr));
    const ctx = cvs.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    let min = Infinity;
    let max = -Infinity;
    for (const pt of data) {
      if (pt.equity < min) min = pt.equity;
      if (pt.equity > max) max = pt.equity;
    }
    const pad = (max - min) * 0.1 || 100;
    min -= pad;
    max += pad;

    const toX = (idx: number) => (idx / (data.length - 1)) * (w - 8) + 4;
    const toY = (val: number) => h - 10 - ((val - min) / (max - min)) * (h - 20);

    // Baseline
    const baseY = toY(initial);
    ctx.strokeStyle = 'rgba(148,163,184,0.35)';
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(0, baseY);
    ctx.lineTo(w, baseY);
    ctx.stroke();
    ctx.setLineDash([]);

    const finalEq = data[data.length - 1].equity;
    const strokeCol = finalEq >= initial ? '#0ECB81' : '#F6465D';

    ctx.beginPath();
    data.forEach((pt, idx) => {
      const x = toX(idx);
      const y = toY(pt.equity);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = strokeCol;
    ctx.lineWidth = 1.75;
    ctx.stroke();

    ctx.lineTo(toX(data.length - 1), h);
    ctx.lineTo(toX(0), h);
    ctx.closePath();
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, finalEq >= initial ? 'rgba(14,203,129,0.24)' : 'rgba(246,70,93,0.24)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fill();
  }, [data, initial]);

  return <canvas ref={ref} className="w-full h-32 block rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0E14]" />;
};

export const BottomDrawer: React.FC = () => {
  const bottomTab = useWorkspaceStore((s) => s.bottomTab);
  const bottomHeight = useWorkspaceStore((s) => s.bottomHeight);
  const activeChartId = useWorkspaceStore((s) => s.activeChartId);
  const charts = useWorkspaceStore((s) => s.charts);
  const scripts = useWorkspaceStore((s) => s.scripts);
  const activeScriptId = useWorkspaceStore((s) => s.activeScriptId);
  const lastBacktest = useWorkspaceStore((s) => s.lastBacktest);
  const paperBalance = useWorkspaceStore((s) => s.paperBalance);
  const paperPositions = useWorkspaceStore((s) => s.paperPositions);
  const unavailableSymbols = useWorkspaceStore((s) => s.unavailableSymbols);
  const replay = useWorkspaceStore((s) => s.replay);

  const setBottomTab = useWorkspaceStore((s) => s.setBottomTab);
  const setBottomHeight = useWorkspaceStore((s) => s.setBottomHeight);
  const setActiveScriptId = useWorkspaceStore((s) => s.setActiveScriptId);
  const updateScriptCode = useWorkspaceStore((s) => s.updateScriptCode);
  const createScript = useWorkspaceStore((s) => s.createScript);
  const forkScript = useWorkspaceStore((s) => s.forkScript);
  const toggleScriptVisibility = useWorkspaceStore((s) => s.toggleScriptVisibility);
  const setLastBacktest = useWorkspaceStore((s) => s.setLastBacktest);
  const setChartScriptPlots = useWorkspaceStore((s) => s.setChartScriptPlots);
  const setSymbol = useWorkspaceStore((s) => s.setSymbol);
  const openPaperPosition = useWorkspaceStore((s) => s.openPaperPosition);
  const closePaperPosition = useWorkspaceStore((s) => s.closePaperPosition);
  const closeAllPaperPositions = useWorkspaceStore((s) => s.closeAllPaperPositions);
  const resetPaperAccount = useWorkspaceStore((s) => s.resetPaperAccount);
  const showToast = useWorkspaceStore((s) => s.showToast);

  const activePane = charts.find((c) => c.id === activeChartId) ?? charts[0];
  const activeScript = scripts.find((sc) => sc.id === activeScriptId) ?? scripts[0];

  const [quotes, setQuotes] = useState<Record<string, QuoteSnapshot>>({});
  const [screenerAsset, setScreenerAsset] = useState<AssetClass | 'all'>('all');
  const [screenerRsi, setScreenerRsi] = useState<'all' | 'oversold' | 'overbought'>('all');
  const [screenerQuery, setScreenerQuery] = useState('');
  const [screenerSort, setScreenerSort] = useState<{ key: ScreenerSortKey; dir: 'asc' | 'desc' }>({
    key: null,
    dir: 'desc',
  });
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiGenerating, setAiGenerating] = useState(false);
  const [scriptRunning, setScriptRunning] = useState(false);
  const [btCapital, setBtCapital] = useState('10000');
  const [btFeeBps, setBtFeeBps] = useState('4');
  const [btSizePct, setBtSizePct] = useState('95');
  const [lintErrors, setLintErrors] = useState<string[]>([]);
  const [paperQty, setPaperQty] = useState('1');
  const [showSnippets, setShowSnippets] = useState(false);

  const draggingRef = useRef(false);
  const unavailableSet = useMemo(() => new Set(unavailableSymbols), [unavailableSymbols]);

  useEffect(() => {
    return marketDataHub.subscribeQuotes((snap) => setQuotes(snap));
  }, []);

  // Debounce KestrelScript syntax linting so typing stays snappy
  useEffect(() => {
    if (!activeScript) {
      setLintErrors([]);
      return;
    }
    const timer = window.setTimeout(() => {
      setLintErrors(lintKestrelScript(activeScript.code));
    }, 250);
    return () => window.clearTimeout(timer);
  }, [activeScript?.id, activeScript?.code]);

  const handleRunScript = async (switchToBacktest = false) => {
    if (!activeScript || scriptRunning) return;
    const bars = chartBarsRegistry.get(activePane.id) ?? [];
    setScriptRunning(true);
    try {
      const cap = Math.max(100, parseFloat(btCapital) || 10000);
      const feeBps = Math.max(0, Math.min(500, parseFloat(btFeeBps) || 0));
      const sizePct = Math.max(1, Math.min(100, parseFloat(btSizePct) || 95));
      const res = await runKestrelBacktestAsync(
        activeScript,
        bars,
        activePane.symbol,
        activePane.timeframe,
        { initialCapital: cap, commissionBps: feeBps, positionSizePct: sizePct }
      );
      setLastBacktest(res);
      if (res.errors.length === 0) {
        setChartScriptPlots(res.plots, activePane.id);
        showToast(
          `Executed "${activeScript.name}": ${res.totalTrades} trades (${res.netProfitPercent >= 0 ? '+' : ''}${res.netProfitPercent.toFixed(2)}%)`
        );
        if (switchToBacktest) setBottomTab('backtest');
      } else {
        showToast(res.errors[0]);
      }
    } finally {
      setScriptRunning(false);
    }
  };

  const handleGenerateAiScript = async () => {
    if (!aiPrompt.trim() || aiGenerating) return;
    setAiGenerating(true);
    try {
      const res = await fetch('/api/ai/script', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: aiPrompt.trim() }),
      });
      const data = (await res.json()) as { name?: string; code?: string; error?: string };
      if (!res.ok || !data.code) {
        showToast(data.error ?? 'Failed to generate script');
      } else {
        createScript(data.name || 'AI Strategy', data.code, true);
        setAiPrompt('');
        showToast('AI KestrelScript generated — click Run & Backtest to evaluate');
      }
    } catch {
      showToast('Network error generating AI script');
    } finally {
      setAiGenerating(false);
    }
  };

  const handleResizeStart = (e: React.MouseEvent) => {
    e.preventDefault();
    draggingRef.current = true;
    const startY = e.clientY;
    const startH = bottomHeight;
    const onMove = (ev: MouseEvent) => {
      if (!draggingRef.current) return;
      setBottomHeight(startH + (startY - ev.clientY));
    };
    const onUp = () => {
      draggingRef.current = false;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const toggleScreenerSort = (key: Exclude<ScreenerSortKey, null>) => {
    setScreenerSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === 'desc' ? 'asc' : 'desc' }
        : { key, dir: 'desc' }
    );
  };

  const screenerRows = useMemo(() => {
    const q = screenerQuery.trim().toLowerCase();
    const filtered = SYMBOLS.filter((s) => {
      if (unavailableSet.has(s.ticker)) return false;
      if (screenerAsset !== 'all' && s.assetClass !== screenerAsset) return false;
      if (q && !s.ticker.toLowerCase().includes(q) && !s.name.toLowerCase().includes(q)) return false;
      const snap = quotes[s.ticker];
      if (!snap) return screenerRsi === 'all';
      if (screenerRsi === 'oversold' && (snap.rsi14 === null || snap.rsi14 > 35)) return false;
      if (screenerRsi === 'overbought' && (snap.rsi14 === null || snap.rsi14 < 65)) return false;
      return true;
    });
    if (!screenerSort.key) return filtered;
    const sortKey = screenerSort.key;
    const mult = screenerSort.dir === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) => {
      const qa = quotes[a.ticker];
      const qb = quotes[b.ticker];
      const va = qa ? qa[sortKey] : null;
      const vb = qb ? qb[sortKey] : null;
      if (va === null || va === undefined || !Number.isFinite(va)) return 1;
      if (vb === null || vb === undefined || !Number.isFinite(vb)) return -1;
      return (va - vb) * mult;
    });
  }, [screenerAsset, screenerRsi, screenerQuery, quotes, unavailableSet, screenerSort]);

  const isReplayPricing =
    replay.active &&
    replay.chartId === activePane.id &&
    replay.cutTime !== null &&
    replay.currentPrice !== null;

  const effectiveQuotes = useMemo<Record<string, QuoteSnapshot>>(() => {
    if (!isReplayPricing || replay.currentPrice === null) return quotes;
    const base = quotes[activePane.symbol];
    const rp = replay.currentPrice;
    return {
      ...quotes,
      [activePane.symbol]: {
        ticker: activePane.symbol,
        price: rp,
        prevClose: base?.prevClose ?? rp,
        change: base?.change ?? 0,
        changePercent: base?.changePercent ?? 0,
        high24h: base?.high24h ?? rp,
        low24h: base?.low24h ?? rp,
        volume24h: base?.volume24h ?? 0,
        bid: rp,
        ask: rp,
        sparkline: base?.sparkline ?? [],
        rsi14: base?.rsi14 ?? null,
        trend: base?.trend ?? 'Neutral',
        updatedAt: Date.now(),
        source: base?.source ?? 'yahoo',
      },
    };
  }, [isReplayPricing, replay.currentPrice, quotes, activePane.symbol]);

  const paperMetrics = useMemo(() => {
    let unrealized = 0;
    let usedNotional = 0;
    for (const pos of paperPositions) {
      const mark = effectiveQuotes[pos.symbol]?.price ?? pos.entryPrice;
      unrealized += pos.side === 'long' ? (mark - pos.entryPrice) * pos.qty : (pos.entryPrice - mark) * pos.qty;
      usedNotional += pos.qty * mark;
    }
    const equity = paperBalance + unrealized;
    const buyingPower = Math.max(0, equity * 5 - usedNotional);
    return { unrealized, equity, usedNotional, buyingPower };
  }, [paperBalance, paperPositions, effectiveQuotes]);

  const activeQuote = effectiveQuotes[activePane.symbol];

  const tabs: { id: Exclude<BottomPanelTab, null>; label: string; icon: React.ElementType }[] = [
    { id: 'script', label: 'KestrelScript Editor', icon: Code2 },
    { id: 'backtest', label: 'Strategy Tester', icon: TrendingUp },
    { id: 'screener', label: 'Market Screener', icon: Filter },
    { id: 'paper', label: 'Paper Trading', icon: Activity },
  ];

  return (
    <div className="shrink-0 flex flex-col border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11161F] select-none z-20">
      {/* Resizer handle when open */}
      {bottomTab && (
        <div
          onMouseDown={handleResizeStart}
          className="h-1 w-full cursor-row-resize hover:bg-blue-500/60 transition-colors"
        />
      )}

      {/* Compact Bottom Tab Rail */}
      <div className="h-9 flex items-center justify-between px-2.5 border-b border-slate-200/70 dark:border-slate-800/80 text-xs">
        <div className="flex items-center gap-1 overflow-x-auto">
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = bottomTab === t.id;
            return (
              <button
                key={t.id}
                onClick={() => setBottomTab(t.id)}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-blue-600/15 text-blue-600 dark:text-blue-400 font-semibold'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        <button
          onClick={() => setBottomTab(bottomTab ? null : 'script')}
          className="p-1 rounded text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
          title={bottomTab ? 'Collapse panel' : 'Expand panel'}
        >
          {bottomTab ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
        </button>
      </div>

      {/* Expanded Drawer Content */}
      {bottomTab && (
        <div style={{ height: bottomHeight }} className="overflow-hidden flex flex-col">
          {/* 1. KestrelScript Editor */}
          {bottomTab === 'script' && activeScript && (
            <div className="flex-1 flex flex-col overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0E131B] text-xs">
                <div className="flex items-center gap-2">
                  <select
                    value={activeScript.id}
                    onChange={(e) => setActiveScriptId(e.target.value)}
                    className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#11161F] text-slate-900 dark:text-slate-100 font-medium"
                  >
                    {scripts.map((sc) => (
                      <option key={sc.id} value={sc.id}>
                        {sc.name} (v{sc.version})
                      </option>
                    ))}
                  </select>
                  <button
                    onClick={() =>
                      createScript(
                        `Custom Script ${scripts.length + 1}`,
                        `// KestrelScript v2\nconst ma = ta.ema(close, 20);\nplot(ma, "EMA 20", "#06B6D4");\n`,
                        true
                      )
                    }
                    className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-500"
                    title="New script"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => {
                      forkScript(activeScript.id);
                      showToast('Forked script to your library');
                    }}
                    className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-500"
                    title="Fork script"
                  >
                    <GitFork className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => toggleScriptVisibility(activeScript.id)}
                    className="flex items-center gap-1 px-2 py-1 rounded hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 text-[11px]"
                    title="Toggle script library visibility"
                  >
                    {activeScript.visibility === 'public' ? (
                      <>
                        <Globe className="w-3 h-3 text-emerald-500" />
                        <span>Public</span>
                      </>
                    ) : (
                      <>
                        <Lock className="w-3 h-3 text-slate-400" />
                        <span>Private</span>
                      </>
                    )}
                  </button>
                </div>

                {/* Inline AI Script Generator + Actions */}
                <div className="flex items-center gap-1.5 flex-1 justify-end min-w-[260px]">
                  <div className="flex items-center flex-1 max-w-sm rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0E14] px-2">
                    <Sparkles className="w-3.5 h-3.5 text-blue-500 shrink-0 mr-1.5" />
                    <input
                      type="text"
                      placeholder="Describe indicator or strategy in plain English..."
                      value={aiPrompt}
                      onChange={(e) => setAiPrompt(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleGenerateAiScript();
                      }}
                      className="w-full py-1 text-xs bg-transparent text-slate-900 dark:text-slate-100 outline-none"
                    />
                    <button
                      onClick={handleGenerateAiScript}
                      disabled={aiGenerating}
                      className="text-[11px] font-medium text-blue-500 hover:text-blue-400 pl-1.5 whitespace-nowrap disabled:opacity-50"
                    >
                      {aiGenerating ? 'Generating…' : 'Generate'}
                    </button>
                  </div>

                  <button
                    onClick={() => setShowSnippets((v) => !v)}
                    className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px]"
                  >
                    API Reference
                  </button>

                  <button
                    onClick={() => handleRunScript(true)}
                    disabled={scriptRunning}
                    className="flex items-center gap-1.5 px-3 py-1 rounded bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-medium whitespace-nowrap"
                  >
                    {scriptRunning ? <Loader2 className="w-3 h-3 animate-spin" /> : <Play className="w-3 h-3" />}
                    <span>{scriptRunning ? 'Running…' : 'Add to Chart & Backtest'}</span>
                  </button>
                </div>
              </div>

              <div className="flex-1 flex overflow-hidden">
                <div className="flex-1 flex flex-col overflow-hidden">
                  <textarea
                    value={activeScript.code}
                    onChange={(e) => updateScriptCode(activeScript.id, e.target.value)}
                    spellCheck={false}
                    className="flex-1 w-full p-3 font-mono text-xs leading-relaxed bg-slate-50 dark:bg-[#0B0E14] text-slate-900 dark:text-slate-100 outline-none resize-none select-text"
                  />
                  {lintErrors.length > 0 && (
                    <div className="px-3 py-1.5 bg-rose-500/10 border-t border-rose-500/30 text-rose-500 text-[11px] font-mono">
                      {lintErrors[0]}
                    </div>
                  )}
                </div>

                {showSnippets && (
                  <div className="w-64 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11161F] overflow-y-auto p-2.5 space-y-1.5">
                    <div className="text-[11px] font-semibold text-slate-500">Insert Helper</div>
                    {AUTOCOMPLETE_SNIPPETS.map((sn) => (
                      <button
                        key={sn.label}
                        onClick={() => updateScriptCode(activeScript.id, `${activeScript.code}\n${sn.label};`)}
                        className="w-full text-left p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                      >
                        <div className="font-mono text-[11px] text-blue-500">{sn.label}</div>
                        <div className="text-[10.5px] text-slate-500">{sn.detail}</div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 2. Strategy Backtester */}
          {bottomTab === 'backtest' && (
            <div className="flex-1 overflow-y-auto p-3 space-y-3">
              {!lastBacktest ? (
                <div className="h-full flex flex-col items-center justify-center text-center gap-2 text-xs text-slate-500">
                  <p>Run any KestrelScript strategy to inspect equity curve, Sharpe ratio, drawdown, and trades.</p>
                  <button
                    onClick={() => handleRunScript(true)}
                    className="px-3.5 py-1.5 rounded bg-blue-600 hover:bg-blue-500 text-white font-medium flex items-center gap-1.5"
                  >
                    <Play className="w-3.5 h-3.5" />
                    Run "{activeScript?.name}" on {activePane.symbol} ({activePane.timeframe})
                  </button>
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {lastBacktest.scriptName}
                      </span>
                      <span className="text-slate-500 ml-2 font-mono">
                        {lastBacktest.symbol} · {lastBacktest.timeframe} · Capital ${lastBacktest.initialCapital.toLocaleString()}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      <label className="flex items-center gap-1 text-slate-500">
                        <span>Cap $</span>
                        <input
                          type="number"
                          min="100"
                          step="1000"
                          value={btCapital}
                          onChange={(e) => setBtCapital(e.target.value)}
                          className="w-20 px-1.5 py-0.5 font-mono rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0E14] text-slate-900 dark:text-slate-100"
                        />
                      </label>
                      <label className="flex items-center gap-1 text-slate-500">
                        <span>Fee bps</span>
                        <input
                          type="number"
                          min="0"
                          max="500"
                          step="1"
                          value={btFeeBps}
                          onChange={(e) => setBtFeeBps(e.target.value)}
                          className="w-12 px-1.5 py-0.5 font-mono rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0E14] text-slate-900 dark:text-slate-100"
                        />
                      </label>
                      <label className="flex items-center gap-1 text-slate-500">
                        <span>Size %</span>
                        <input
                          type="number"
                          min="1"
                          max="100"
                          step="5"
                          value={btSizePct}
                          onChange={(e) => setBtSizePct(e.target.value)}
                          className="w-12 px-1.5 py-0.5 font-mono rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0E14] text-slate-900 dark:text-slate-100"
                        />
                      </label>
                      <button
                        onClick={() => handleRunScript(false)}
                        disabled={scriptRunning}
                        className="px-2.5 py-1 rounded bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium flex items-center gap-1"
                      >
                        {scriptRunning ? <Loader2 className="w-3 h-3 animate-spin" /> : <Play className="w-3 h-3" />}
                        Re-run on {activePane.symbol}
                      </button>
                    </div>
                  </div>

                  {/* Performance KPI Strip */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
                    {[
                      {
                        label: 'Net Profit',
                        value: `${lastBacktest.netProfit >= 0 ? '+' : ''}$${lastBacktest.netProfit.toFixed(2)} (${lastBacktest.netProfitPercent.toFixed(2)}%)`,
                        color: lastBacktest.netProfit >= 0 ? 'text-emerald-500' : 'text-rose-500',
                      },
                      { label: 'Trades', value: String(lastBacktest.totalTrades), color: 'text-slate-900 dark:text-slate-100' },
                      { label: 'Win Rate', value: `${lastBacktest.winRate.toFixed(1)}%`, color: 'text-slate-900 dark:text-slate-100' },
                      { label: 'Profit Factor', value: lastBacktest.profitFactor.toFixed(2), color: 'text-slate-900 dark:text-slate-100' },
                      { label: 'Max Drawdown', value: `-${lastBacktest.maxDrawdownPercent.toFixed(2)}%`, color: 'text-rose-500' },
                      { label: 'Sharpe / Sortino', value: `${lastBacktest.sharpeRatio.toFixed(2)} / ${lastBacktest.sortinoRatio.toFixed(2)}`, color: 'text-blue-500' },
                      {
                        label: 'Expectancy',
                        value: `${lastBacktest.expectancy >= 0 ? '+' : ''}$${lastBacktest.expectancy.toFixed(2)}`,
                        color: lastBacktest.expectancy >= 0 ? 'text-emerald-500' : 'text-rose-500',
                      },
                      {
                        label: 'Avg Win / Loss',
                        value: `+$${lastBacktest.avgWin.toFixed(0)} / -$${Math.abs(lastBacktest.avgLoss).toFixed(0)}`,
                        color: 'text-slate-900 dark:text-slate-100',
                      },
                    ].map((m) => (
                      <div
                        key={m.label}
                        className="px-2.5 py-2 rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0E14]"
                      >
                        <div className="text-[10.5px] text-slate-500 truncate">{m.label}</div>
                        <div className={`font-mono tabular-nums text-[11.5px] font-semibold mt-0.5 truncate ${m.color}`}>
                          {m.value}
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Equity Curve + Trade Table */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
                    <div className="lg:col-span-5 space-y-1">
                      <div className="text-[11px] font-medium text-slate-500">Equity Curve</div>
                      <EquityCurveCanvas data={lastBacktest.equityCurve} initial={lastBacktest.initialCapital} />
                    </div>
                    <div className="lg:col-span-7 overflow-x-auto border border-slate-200 dark:border-slate-800 rounded">
                      <table className="w-full text-left text-[11px] font-mono tabular-nums">
                        <thead className="bg-slate-50 dark:bg-[#0E131B] text-slate-500 border-b border-slate-200 dark:border-slate-800">
                          <tr>
                            <th className="px-2.5 py-1.5">#</th>
                            <th className="px-2.5 py-1.5">Side</th>
                            <th className="px-2.5 py-1.5 text-right">Entry</th>
                            <th className="px-2.5 py-1.5 text-right">Exit</th>
                            <th className="px-2.5 py-1.5 text-right">Bars</th>
                            <th className="px-2.5 py-1.5 text-right">Net P&L</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800/70">
                          {lastBacktest.trades.slice(-15).reverse().map((tr) => (
                            <tr key={tr.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                              <td className="px-2.5 py-1 text-slate-500">{tr.id}</td>
                              <td className={`px-2.5 py-1 font-semibold ${tr.side === 'long' ? 'text-emerald-500' : 'text-rose-500'}`}>
                                <span>{tr.side.toUpperCase()}</span>
                                {tr.isOpen && (
                                  <span className="ml-1.5 px-1 py-0.5 rounded bg-amber-500/15 text-amber-500 text-[9.5px] font-sans">
                                    OPEN
                                  </span>
                                )}
                              </td>
                              <td className="px-2.5 py-1 text-right">{formatPrice(tr.entryPrice, lastBacktest.symbol)}</td>
                              <td className="px-2.5 py-1 text-right">{formatPrice(tr.exitPrice, lastBacktest.symbol)}</td>
                              <td className="px-2.5 py-1 text-right text-slate-500">{tr.barsHeld}</td>
                              <td className={`px-2.5 py-1 text-right font-semibold ${tr.pnl >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                                {tr.pnl >= 0 ? '+' : ''}${tr.pnl.toFixed(2)} ({tr.pnlPercent.toFixed(2)}%)
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {/* 3. Multi-Asset Market Screener */}
          {bottomTab === 'screener' && (
            <div className="flex-1 flex flex-col overflow-hidden">
              <div className="flex flex-wrap items-center gap-2 px-3 py-1.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0E131B] text-xs">
                <input
                  type="text"
                  placeholder="Filter symbol or name..."
                  value={screenerQuery}
                  onChange={(e) => setScreenerQuery(e.target.value)}
                  className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0E14] text-slate-900 dark:text-slate-100 w-44"
                />
                <div className="flex items-center gap-1">
                  {(['all', 'crypto', 'forex', 'metals', 'indices'] as const).map((cls) => (
                    <button
                      key={cls}
                      onClick={() => setScreenerAsset(cls)}
                      className={`px-2 py-1 rounded text-[11px] capitalize ${
                        screenerAsset === cls
                          ? 'bg-blue-600 text-white font-medium'
                          : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800'
                      }`}
                    >
                      {cls}
                    </button>
                  ))}
                </div>
                <select
                  value={screenerRsi}
                  onChange={(e) => setScreenerRsi(e.target.value as 'all' | 'oversold' | 'overbought')}
                  className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0E14] text-slate-700 dark:text-slate-200 text-[11px]"
                >
                  <option value="all">RSI: Any</option>
                  <option value="oversold">RSI Oversold (&lt; 35)</option>
                  <option value="overbought">RSI Overbought (&gt; 65)</option>
                </select>
                <span className="ml-auto text-[11px] font-mono text-slate-500">
                  {screenerRows.length} matches
                </span>
              </div>

              <div className="flex-1 overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-white dark:bg-[#11161F] text-[11px] text-slate-500 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="px-3 py-1.5">Symbol</th>
                      <th className="px-3 py-1.5">Exchange</th>
                      {(
                        [
                          { key: 'price', label: 'Last' },
                          { key: 'changePercent', label: '24h Chg %' },
                          { key: 'volume24h', label: 'Volume' },
                          { key: 'rsi14', label: 'RSI (14)' },
                        ] as const
                      ).map((col) => (
                        <th
                          key={col.key}
                          onClick={() => toggleScreenerSort(col.key)}
                          className="px-3 py-1.5 text-right cursor-pointer hover:text-slate-900 dark:hover:text-slate-100 select-none"
                        >
                          <span className="inline-flex items-center justify-end gap-1">
                            {col.label}
                            {screenerSort.key === col.key &&
                              (screenerSort.dir === 'asc' ? (
                                <ArrowUp className="w-3 h-3 text-blue-500" />
                              ) : (
                                <ArrowDown className="w-3 h-3 text-blue-500" />
                              ))}
                          </span>
                        </th>
                      ))}
                      <th className="px-3 py-1.5 text-right">Technical Rating</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800/70 font-mono tabular-nums">
                    {screenerRows.map((s) => {
                      const q = quotes[s.ticker];
                      const up = (q?.changePercent ?? 0) >= 0;
                      return (
                        <tr
                          key={s.ticker}
                          onClick={() => setSymbol(s.ticker)}
                          className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/45 transition-colors"
                        >
                          <td className="px-3 py-1.5">
                            <span className="font-semibold text-slate-900 dark:text-slate-100">{s.ticker}</span>
                            <span className="font-sans text-[11px] text-slate-500 ml-2">{s.name}</span>
                          </td>
                          <td className="px-3 py-1.5 text-slate-500 text-[11px]">{s.exchange}</td>
                          <td className="px-3 py-1.5 text-right text-slate-900 dark:text-slate-100">
                            {q ? formatPrice(q.price, s.ticker) : '—'}
                          </td>
                          <td className={`px-3 py-1.5 text-right font-medium ${up ? 'text-emerald-500' : 'text-rose-500'}`}>
                            {q ? `${up ? '+' : ''}${q.changePercent.toFixed(2)}%` : '—'}
                          </td>
                          <td className="px-3 py-1.5 text-right text-slate-500">
                            {q ? formatCompactVolume(q.volume24h) : '—'}
                          </td>
                          <td className="px-3 py-1.5 text-right">
                            {q && q.rsi14 !== null ? q.rsi14.toFixed(1) : '—'}
                          </td>
                          <td
                            className={`px-3 py-1.5 text-right font-sans font-medium ${
                              q?.trend === 'Bullish'
                                ? 'text-emerald-500'
                                : q?.trend === 'Bearish'
                                  ? 'text-rose-500'
                                  : 'text-slate-400'
                            }`}
                          >
                            {q?.trend ?? 'Neutral'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 4. Paper Trading Simulator */}
          {bottomTab === 'paper' && (
            <div className="flex-1 overflow-y-auto p-3 grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-4 space-y-2.5 border-r border-slate-200 dark:border-slate-800 pr-4">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    Paper Order · {activePane.symbol}
                  </span>
                  <button
                    onClick={() => {
                      resetPaperAccount();
                      showToast('Reset paper account to $100,000');
                    }}
                    className="flex items-center gap-1 text-[11px] text-slate-500 hover:text-blue-500"
                    title="Reset paper account to $100,000"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Reset</span>
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-1.5 font-mono text-[11px] p-2 rounded bg-slate-50 dark:bg-[#0B0E14] border border-slate-200 dark:border-slate-800">
                  <div>
                    <div className="text-[10px] text-slate-500 font-sans">Equity</div>
                    <div className="font-semibold text-slate-900 dark:text-slate-100">
                      ${paperMetrics.equity.toFixed(2)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500 font-sans">Unrealized</div>
                    <div className={`font-semibold ${paperMetrics.unrealized >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                      {paperMetrics.unrealized >= 0 ? '+' : ''}${paperMetrics.unrealized.toFixed(2)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500 font-sans">Buying Power</div>
                    <div className="font-semibold text-slate-700 dark:text-slate-300">
                      ${paperMetrics.buyingPower.toFixed(0)}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <label className="text-xs text-slate-500">Qty</label>
                  <input
                    type="number"
                    min="0.01"
                    step="0.5"
                    value={paperQty}
                    onChange={(e) => setPaperQty(e.target.value)}
                    className="w-24 px-2 py-1 font-mono text-xs rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0E14] text-slate-900 dark:text-slate-100"
                  />
                  {[0.5, 1, 5, 10].map((v) => (
                    <button
                      key={v}
                      onClick={() => setPaperQty(String(v))}
                      className="px-2 py-1 rounded text-[11px] font-mono bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700"
                    >
                      {v}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    onClick={() => {
                      const qty = parseFloat(paperQty);
                      if (!activeQuote || !Number.isFinite(qty) || qty <= 0) return;
                      const ok = openPaperPosition(activePane.symbol, 'long', qty, activeQuote.ask, effectiveQuotes);
                      if (!ok) {
                        showToast('Insufficient paper buying power (5× max leverage)');
                        return;
                      }
                      showToast(
                        `${isReplayPricing ? 'Replay ' : 'Paper '}Long ${qty} ${activePane.symbol} @ ${formatPrice(activeQuote.ask, activePane.symbol)}`
                      );
                    }}
                    className="py-2 px-3 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold font-mono"
                  >
                    Buy / Long {activeQuote ? formatPrice(activeQuote.ask, activePane.symbol) : ''}
                  </button>
                  <button
                    onClick={() => {
                      const qty = parseFloat(paperQty);
                      if (!activeQuote || !Number.isFinite(qty) || qty <= 0) return;
                      const ok = openPaperPosition(activePane.symbol, 'short', qty, activeQuote.bid, effectiveQuotes);
                      if (!ok) {
                        showToast('Insufficient paper buying power (5× max leverage)');
                        return;
                      }
                      showToast(
                        `${isReplayPricing ? 'Replay ' : 'Paper '}Short ${qty} ${activePane.symbol} @ ${formatPrice(activeQuote.bid, activePane.symbol)}`
                      );
                    }}
                    className="py-2 px-3 rounded bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold font-mono"
                  >
                    Sell / Short {activeQuote ? formatPrice(activeQuote.bid, activePane.symbol) : ''}
                  </button>
                </div>
              </div>

              <div className="lg:col-span-8 overflow-x-auto">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-semibold text-slate-500">
                    Open Paper Positions ({paperPositions.length}) · Cash ${paperBalance.toFixed(2)}
                  </span>
                  {paperPositions.length > 0 && (
                    <button
                      onClick={() => {
                        const prices: Record<string, number> = {};
                        for (const pos of paperPositions) {
                          prices[pos.symbol] = effectiveQuotes[pos.symbol]?.price ?? pos.entryPrice;
                        }
                        closeAllPaperPositions(prices);
                        showToast(`Closed all ${paperPositions.length} paper positions`);
                      }}
                      className="px-2 py-0.5 rounded bg-rose-600/15 hover:bg-rose-600 text-rose-500 hover:text-white text-[11px] font-medium transition-colors"
                    >
                      Close All
                    </button>
                  )}
                </div>
                {paperPositions.length === 0 ? (
                  <div className="text-xs text-slate-500 py-6 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded">
                    No open paper positions. Place a simulated Buy or Sell order to track real-time P&L.
                  </div>
                ) : (
                  <table className="w-full text-left text-xs font-mono tabular-nums">
                    <thead className="text-[11px] text-slate-500 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="py-1.5 px-2">Symbol</th>
                        <th className="py-1.5 px-2">Side</th>
                        <th className="py-1.5 px-2 text-right">Qty</th>
                        <th className="py-1.5 px-2 text-right">Entry</th>
                        <th className="py-1.5 px-2 text-right">Mark</th>
                        <th className="py-1.5 px-2 text-right">Unrealized P&L</th>
                        <th className="py-1.5 px-2 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800/70">
                      {paperPositions.map((pos) => {
                        const mark = effectiveQuotes[pos.symbol]?.price ?? pos.entryPrice;
                        const pnl =
                          pos.side === 'long'
                            ? (mark - pos.entryPrice) * pos.qty
                            : (pos.entryPrice - mark) * pos.qty;
                        return (
                          <tr key={pos.id}>
                            <td className="py-1.5 px-2 font-semibold">{pos.symbol}</td>
                            <td className={`py-1.5 px-2 font-semibold ${pos.side === 'long' ? 'text-emerald-500' : 'text-rose-500'}`}>
                              {pos.side.toUpperCase()}
                            </td>
                            <td className="py-1.5 px-2 text-right">{pos.qty}</td>
                            <td className="py-1.5 px-2 text-right">{formatPrice(pos.entryPrice, pos.symbol)}</td>
                            <td className="py-1.5 px-2 text-right">{formatPrice(mark, pos.symbol)}</td>
                            <td className={`py-1.5 px-2 text-right font-semibold ${pnl >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                              {pnl >= 0 ? '+' : ''}${pnl.toFixed(2)}
                            </td>
                            <td className="py-1.5 px-2 text-right">
                              <button
                                onClick={() => {
                                  closePaperPosition(pos.id, mark);
                                  showToast(`Closed ${pos.symbol} paper position (${pnl >= 0 ? '+' : ''}$${pnl.toFixed(2)})`);
                                }}
                                className="px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-800 hover:bg-rose-600 hover:text-white text-[11px] font-sans transition-colors"
                              >
                                Close
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
