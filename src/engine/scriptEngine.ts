import {
  BacktestConfig,
  BacktestResult,
  BacktestTrade,
  KestrelScript,
  OHLCV,
  ScriptPlotOutput,
  Timeframe,
} from '../types/chart';
import {
  calcATR,
  calcEMA,
  calcHMA,
  calcRMA,
  calcRSI,
  calcSMA,
  calcStdev,
  calcWMA,
  extractSource,
  highest,
  lowest,
} from './indicators';
import type { ScriptSandboxAction, ScriptSandboxResponse } from '../workers/scriptSandboxWorker';

export const DEFAULT_SCRIPTS: KestrelScript[] = [
  {
    id: 'script-ema-crossover',
    name: 'Adaptive EMA Crossover Strategy',
    description: 'Dual exponential moving average momentum system with RSI confirmation filter.',
    overlay: true,
    visibility: 'public',
    version: 2,
    author: 'Kestrel Quant',
    updatedAt: Date.now() - 86400_000 * 3,
    code: `// KestrelScript v2 — Adaptive EMA Crossover + RSI Filter
// Helpers: ta.ema, ta.sma, ta.wma, ta.rma, ta.hma, ta.rsi, ta.atr, ta.stdev, ta.vwap, ta.macd, ta.bb, ta.highest, ta.lowest, ta.roc, ta.cci
// Actions: plot(series, name, color, type?, overlay?), strategy.entry(i, "long"|"short"), strategy.close(i)

const fastLen = 12;
const slowLen = 26;
const rsiLen = 14;

const fast = ta.ema(close, fastLen);
const slow = ta.ema(close, slowLen);
const rsi = ta.rsi(close, rsiLen);

plot(fast, "Fast EMA (12)", "#3B82F6");
plot(slow, "Slow EMA (26)", "#F59E0B");

for (let i = 30; i < bars.length; i++) {
  const crossUp = ta.crossover(fast, slow, i);
  const crossDown = ta.crossunder(fast, slow, i);

  if (crossUp && rsi[i] < 68) {
    strategy.entry(i, "long");
  } else if (crossDown || rsi[i] > 78) {
    strategy.close(i);
  }
}`,
  },
  {
    id: 'script-bb-reversion',
    name: 'Bollinger Mean Reversion',
    description: 'Buys oversold lower band touches with RSI confirmation and exits at the mean.',
    overlay: true,
    visibility: 'public',
    version: 2,
    author: 'Kestrel Quant',
    updatedAt: Date.now() - 86400_000 * 6,
    code: `// KestrelScript v2 — Bollinger Band Mean Reversion + Sub-Pane RSI
const { basis, upper, lower } = ta.bb(close, 20, 2.0);
const rsi = ta.rsi(close, 14);

plot(upper, "BB Upper", "#60A5FA", "line", true);
plot(basis, "BB Basis", "#94A3B8", "line", true);
plot(lower, "BB Lower", "#60A5FA", "line", true);
plot(rsi, "RSI (14)", "#A855F7", "line", false);

for (let i = 25; i < bars.length; i++) {
  if (close[i] < lower[i] && rsi[i] < 36) {
    strategy.entry(i, "long");
  } else if (close[i] >= basis[i]) {
    strategy.close(i);
  }
}`,
  },
  {
    id: 'script-hma-breakout',
    name: 'Hull Momentum Long/Short',
    description: 'Low-lag Hull Moving Average reversal system supporting both long and short trends.',
    overlay: true,
    visibility: 'private',
    version: 2,
    author: 'Workspace User',
    updatedAt: Date.now() - 86400_000,
    code: `// KestrelScript v2 — Hull Moving Average Long/Short Reversal
const hmaFast = ta.hma(close, 14);
const hmaSlow = ta.hma(close, 42);

plot(hmaFast, "HMA 14", "#06B6D4");
plot(hmaSlow, "HMA 42", "#A855F7");

for (let i = 50; i < bars.length; i++) {
  if (ta.crossover(hmaFast, hmaSlow, i)) {
    strategy.entry(i, "long");
  } else if (ta.crossunder(hmaFast, hmaSlow, i)) {
    strategy.entry(i, "short");
  }
}`,
  },
];

const FORBIDDEN_PATTERNS: { pattern: RegExp; reason: string }[] = [
  {
    pattern:
      /\b(window|document|globalThis|self|fetch|XMLHttpRequest|WebSocket|importScripts|postMessage|Worker|SharedWorker|caches|indexedDB|localStorage|sessionStorage|eval|Function|import|require|process|Reflect|Proxy)\b/,
    reason: 'Access to browser, worker, or system globals is prohibited in KestrelScript.',
  },
  {
    pattern: /__proto__|constructor\s*(?:\[|\.)|prototype/,
    reason: 'Prototype manipulation is prohibited in KestrelScript.',
  },
];

export function lintKestrelScript(code: string, checkSyntax = true): string[] {
  const errors: string[] = [];
  if (!code.trim()) {
    errors.push('Script body cannot be empty.');
    return errors;
  }
  for (const rule of FORBIDDEN_PATTERNS) {
    if (rule.pattern.test(code)) {
      errors.push(rule.reason);
    }
  }
  if (checkSyntax && errors.length === 0) {
    try {
      new Function(
        'bars',
        'open',
        'high',
        'low',
        'close',
        'volume',
        'ta',
        'plot',
        'strategy',
        `"use strict";\n${code}`
      );
    } catch (err) {
      errors.push(err instanceof Error ? `Syntax error: ${err.message}` : 'Syntax error in script.');
    }
  }
  return errors;
}

const BARS_PER_YEAR_BY_TF: Record<Timeframe, number> = {
  '1m': 525600,
  '5m': 105120,
  '15m': 35040,
  '30m': 17520,
  '1h': 8760,
  '4h': 2190,
  '1D': 252,
  '1W': 52,
};

function makeEmptyResult(
  script: KestrelScript,
  symbol: string,
  timeframe: Timeframe,
  cfg: BacktestConfig,
  errors: string[]
): BacktestResult {
  return {
    scriptName: script.name,
    symbol,
    timeframe,
    initialCapital: cfg.initialCapital,
    finalCapital: cfg.initialCapital,
    netProfit: 0,
    netProfitPercent: 0,
    totalTrades: 0,
    winningTrades: 0,
    losingTrades: 0,
    winRate: 0,
    profitFactor: 0,
    maxDrawdownPercent: 0,
    sharpeRatio: 0,
    sortinoRatio: 0,
    expectancy: 0,
    avgWin: 0,
    avgLoss: 0,
    avgTradePnl: 0,
    openPositionPnl: 0,
    commissionBps: cfg.commissionBps,
    positionSizePct: cfg.positionSizePct,
    equityCurve: [],
    trades: [],
    signals: [],
    plots: [],
    errors,
  };
}

function simulateBacktest(
  script: KestrelScript,
  bars: OHLCV[],
  symbol: string,
  timeframe: Timeframe,
  plots: ScriptPlotOutput[],
  actions: ScriptSandboxAction[],
  cfg: BacktestConfig
): BacktestResult {
  const n = bars.length;
  const { initialCapital, commissionBps, positionSizePct } = cfg;
  const sizeFraction = Math.max(0.05, Math.min(1, positionSizePct / 100));

  // Preserve chronological order and allow multiple actions on the same bar (e.g., close + reverse)
  const actionsByBar = new Map<number, ScriptSandboxAction['kind'][]>();
  for (const act of actions) {
    const list = actionsByBar.get(act.index);
    if (list) list.push(act.kind);
    else actionsByBar.set(act.index, [act.kind]);
  }

  let cash = initialCapital;
  let position: {
    side: 'long' | 'short';
    entryPrice: number;
    entryIndex: number;
    entryTime: number;
    qty: number;
  } | null = null;

  const trades: BacktestTrade[] = [];
  const signals: { index: number; time: number; price: number; type: 'buy' | 'sell' }[] = [];
  const equityCurve: { time: number; equity: number }[] = [];
  const barReturns: number[] = [];

  let peakEquity = initialCapital;
  let maxDrawdownPercent = 0;
  const feeRate = Math.max(0, commissionBps) / 10000;
  let prevBarEquity = initialCapital;
  const sampleEvery = Math.max(1, Math.floor(n / 300));

  const closeCurrentPosition = (bar: OHLCV, barIndex: number, isOpen = false) => {
    if (!position) return 0;
    const exitPrice = bar.close;
    const grossPnl =
      position.side === 'long'
        ? (exitPrice - position.entryPrice) * position.qty
        : (position.entryPrice - exitPrice) * position.qty;
    const fees = (position.entryPrice + exitPrice) * position.qty * feeRate;
    const pnl = grossPnl - fees;
    const notional = position.entryPrice * position.qty;
    cash += pnl;

    trades.push({
      id: trades.length + 1,
      side: position.side,
      entryTime: position.entryTime,
      entryPrice: position.entryPrice,
      exitTime: bar.time,
      exitPrice,
      size: position.qty,
      pnl,
      pnlPercent: notional > 0 ? (pnl / notional) * 100 : 0,
      barsHeld: Math.max(0, barIndex - position.entryIndex),
      isOpen,
    });
    if (!isOpen) {
      signals.push({
        index: barIndex,
        time: bar.time,
        price: exitPrice,
        type: position.side === 'long' ? 'sell' : 'buy',
      });
    }
    position = null;
    return pnl;
  };

  for (let i = 0; i < n; i++) {
    const bar = bars[i];
    const barActs = actionsByBar.get(i);

    if (barActs) {
      for (const act of barActs) {
        if (act === 'close') {
          closeCurrentPosition(bar, i, false);
        } else if (act === 'entry_long' || act === 'entry_short') {
          const desiredSide = act === 'entry_long' ? 'long' : 'short';
          // Support seamless long <-> short reversal on the same bar
          if (position && position.side !== desiredSide) {
            closeCurrentPosition(bar, i, false);
          }
          if (!position && cash > 0 && bar.close > 0) {
            const qty = (cash * sizeFraction) / bar.close;
            position = {
              side: desiredSide,
              entryPrice: bar.close,
              entryIndex: i,
              entryTime: bar.time,
              qty,
            };
            signals.push({
              index: i,
              time: bar.time,
              price: bar.close,
              type: desiredSide === 'long' ? 'buy' : 'sell',
            });
          }
        }
      }
    }

    const unrealized = position
      ? position.side === 'long'
        ? (bar.close - position.entryPrice) * position.qty
        : (position.entryPrice - bar.close) * position.qty
      : 0;
    const equity = cash + unrealized;

    if (equity > peakEquity) peakEquity = equity;
    const dd = peakEquity > 0 ? ((peakEquity - equity) / peakEquity) * 100 : 0;
    if (dd > maxDrawdownPercent) maxDrawdownPercent = dd;

    if (i > 0 && prevBarEquity > 0) {
      barReturns.push((equity - prevBarEquity) / prevBarEquity);
    }
    prevBarEquity = equity;

    if (i % sampleEvery === 0 || i === n - 1) {
      equityCurve.push({ time: bar.time, equity });
    }
  }

  // Mark-to-market any open position at the final bar so trades & net profit stay 100% consistent
  let openPositionPnl = 0;
  if (position) {
    openPositionPnl = closeCurrentPosition(bars[n - 1], n - 1, true);
    if (equityCurve.length > 0) {
      equityCurve[equityCurve.length - 1] = { time: bars[n - 1].time, equity: cash };
    }
  }

  const finalCapital = cash;
  const netProfit = finalCapital - initialCapital;
  const netProfitPercent = initialCapital > 0 ? (netProfit / initialCapital) * 100 : 0;

  let grossWins = 0;
  let grossLosses = 0;
  let winningTrades = 0;
  for (const t of trades) {
    if (t.pnl >= 0) {
      winningTrades++;
      grossWins += t.pnl;
    } else {
      grossLosses += Math.abs(t.pnl);
    }
  }
  const losingTrades = trades.length - winningTrades;
  const winRate = trades.length > 0 ? (winningTrades / trades.length) * 100 : 0;
  const profitFactor = grossLosses > 0 ? grossWins / grossLosses : grossWins > 0 ? 99.9 : 0;
  const avgTradePnl = trades.length > 0 ? trades.reduce((a, b) => a + b.pnl, 0) / trades.length : 0;
  const avgWin = winningTrades > 0 ? grossWins / winningTrades : 0;
  const avgLoss = losingTrades > 0 ? grossLosses / losingTrades : 0;
  const expectancy =
    trades.length > 0 ? (winRate / 100) * avgWin - (1 - winRate / 100) * avgLoss : 0;

  // Accurate timeframe-annualized Sharpe & Sortino computed on full per-bar equity returns
  let sharpeRatio = 0;
  let sortinoRatio = 0;
  if (barReturns.length > 10) {
    const mean = barReturns.reduce((a, b) => a + b, 0) / barReturns.length;
    const variance =
      barReturns.reduce((a, b) => a + (b - mean) * (b - mean), 0) / barReturns.length;
    const sd = Math.sqrt(variance);
    const annualize = Math.sqrt(BARS_PER_YEAR_BY_TF[timeframe] ?? 252);
    if (sd > 1e-10) {
      sharpeRatio = Math.max(-25, Math.min(25, (mean / sd) * annualize));
    }
    const downsideVar =
      barReturns.reduce((a, r) => a + (r < 0 ? r * r : 0), 0) / barReturns.length;
    const downsideSd = Math.sqrt(downsideVar);
    if (downsideSd > 1e-10) {
      sortinoRatio = Math.max(-35, Math.min(35, (mean / downsideSd) * annualize));
    }
  }

  return {
    scriptName: script.name,
    symbol,
    timeframe,
    initialCapital,
    finalCapital,
    netProfit,
    netProfitPercent,
    totalTrades: trades.length,
    winningTrades,
    losingTrades,
    winRate,
    profitFactor,
    maxDrawdownPercent,
    sharpeRatio,
    sortinoRatio,
    expectancy,
    avgWin,
    avgLoss,
    avgTradePnl,
    openPositionPnl,
    commissionBps,
    positionSizePct,
    equityCurve,
    trades,
    signals,
    plots,
    errors: [],
  };
}

function executeScriptInlineFallback(
  script: KestrelScript,
  bars: OHLCV[]
): ScriptSandboxResponse {
  const n = bars.length;
  const open = extractSource(bars, 'open');
  const high = extractSource(bars, 'high');
  const low = extractSource(bars, 'low');
  const close = extractSource(bars, 'close');
  const hlc3 = extractSource(bars, 'hlc3');
  const volume = new Float64Array(n);
  for (let i = 0; i < n; i++) volume[i] = bars[i].volume;

  const toF64 = (arr: Float64Array | number[]): Float64Array =>
    arr instanceof Float64Array ? arr : Float64Array.from(arr);

  const ta = Object.freeze({
    sma: (src: Float64Array | number[], len: number) => calcSMA(toF64(src), len),
    ema: (src: Float64Array | number[], len: number) => calcEMA(toF64(src), len),
    wma: (src: Float64Array | number[], len: number) => calcWMA(toF64(src), len),
    rma: (src: Float64Array | number[], len: number) => calcRMA(toF64(src), len),
    hma: (src: Float64Array | number[], len: number) => calcHMA(toF64(src), len),
    rsi: (src: Float64Array | number[], len: number) => calcRSI(toF64(src), len),
    stdev: (src: Float64Array | number[], len: number) => calcStdev(toF64(src), len),
    atr: (len: number) => calcATR(bars, len),
    highest: (src: Float64Array | number[], len: number) => highest(toF64(src), len),
    lowest: (src: Float64Array | number[], len: number) => lowest(toF64(src), len),
    roc: (src: Float64Array | number[], len: number) => {
      const s = toF64(src);
      const p = Math.max(1, Math.round(len));
      const out = new Float64Array(s.length).fill(NaN);
      for (let i = p; i < s.length; i++) {
        out[i] = s[i - p] !== 0 ? ((s[i] - s[i - p]) / s[i - p]) * 100 : 0;
      }
      return out;
    },
    cci: (len = 20) => {
      const p = Math.max(2, Math.round(len));
      const smaTp = calcSMA(hlc3, p);
      const out = new Float64Array(n).fill(NaN);
      for (let i = p - 1; i < n; i++) {
        let mad = 0;
        for (let j = 0; j < p; j++) mad += Math.abs(hlc3[i - j] - smaTp[i]);
        mad /= p;
        out[i] = mad > 0 ? (hlc3[i] - smaTp[i]) / (0.015 * mad) : 0;
      }
      return out;
    },
    vwap: () => {
      const out = new Float64Array(n).fill(NaN);
      const hasVol = bars.some((b) => b.volume > 0);
      let cumPV = 0;
      let cumV = 0;
      let lastDay = -1;
      for (let i = 0; i < n; i++) {
        const day = Math.floor(bars[i].time / 86400);
        if (day !== lastDay) {
          cumPV = 0;
          cumV = 0;
          lastDay = day;
        }
        const v = hasVol ? bars[i].volume : 1;
        if (v > 0) {
          cumPV += hlc3[i] * v;
          cumV += v;
        }
        if (cumV > 0) out[i] = cumPV / cumV;
      }
      return out;
    },
    macd: (src: Float64Array | number[], fast = 12, slow = 26, signal = 9) => {
      const s = toF64(src);
      const ef = calcEMA(s, fast);
      const es = calcEMA(s, slow);
      const line = new Float64Array(s.length).fill(NaN);
      for (let i = 0; i < s.length; i++) line[i] = ef[i] - es[i];
      const sig = calcEMA(line, signal);
      const hist = new Float64Array(s.length).fill(NaN);
      for (let i = 0; i < s.length; i++) hist[i] = line[i] - sig[i];
      return { macd: line, signal: sig, hist };
    },
    bb: (src: Float64Array | number[], len = 20, mult = 2) => {
      const s = toF64(src);
      const basis = calcSMA(s, len);
      const sd = calcStdev(s, len, basis);
      const upper = new Float64Array(s.length).fill(NaN);
      const lower = new Float64Array(s.length).fill(NaN);
      for (let i = 0; i < s.length; i++) {
        upper[i] = basis[i] + mult * sd[i];
        lower[i] = basis[i] - mult * sd[i];
      }
      return { basis, upper, lower };
    },
    crossover: (a: Float64Array | number[], b: Float64Array | number[], i: number) =>
      i > 0 && a[i - 1] <= b[i - 1] && a[i] > b[i],
    crossunder: (a: Float64Array | number[], b: Float64Array | number[], i: number) =>
      i > 0 && a[i - 1] >= b[i - 1] && a[i] < b[i],
  });

  const plots: ScriptPlotOutput[] = [];
  const plot = (
    values: Float64Array | number[],
    name = 'Plot',
    color = '#3B82F6',
    type: 'line' | 'histogram' = 'line',
    overlay?: boolean
  ) => {
    if (plots.length >= 10) return;
    plots.push({
      name: String(name).slice(0, 40),
      values: toF64(values),
      color: String(color),
      overlay: typeof overlay === 'boolean' ? overlay : script.overlay,
      type: type === 'histogram' ? 'histogram' : 'line',
    });
  };

  const actions: ScriptSandboxAction[] = [];
  const strategy = Object.freeze({
    entry: (index: number, side: 'long' | 'short' = 'long') => {
      const idx = Math.floor(index);
      if (idx >= 0 && idx < n) {
        actions.push({ index: idx, kind: side === 'short' ? 'entry_short' : 'entry_long' });
      }
    },
    close: (index: number) => {
      const idx = Math.floor(index);
      if (idx >= 0 && idx < n) {
        actions.push({ index: idx, kind: 'close' });
      }
    },
  });

  try {
    const fn = new Function(
      'bars',
      'open',
      'high',
      'low',
      'close',
      'volume',
      'ta',
      'plot',
      'strategy',
      'window',
      'document',
      'globalThis',
      'self',
      'fetch',
      'localStorage',
      'sessionStorage',
      `"use strict";\n${script.code}`
    );
    fn(
      bars,
      open,
      high,
      low,
      close,
      volume,
      ta,
      plot,
      strategy,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined
    );
    return { plots, actions };
  } catch (err) {
    return {
      plots: [],
      actions: [],
      error: err instanceof Error ? `Runtime error: ${err.message}` : 'Script execution failed.',
    };
  }
}

/**
 * Isolated Worker-sandboxed KestrelScript execution & backtester with strict 2000ms infinite-loop protection.
 */
export async function runKestrelBacktestAsync(
  script: KestrelScript,
  bars: OHLCV[],
  symbol: string,
  timeframe: Timeframe,
  config: Partial<BacktestConfig> = {},
  timeoutMs = 2000
): Promise<BacktestResult> {
  const cfg: BacktestConfig = {
    initialCapital: Math.max(100, Number(config.initialCapital ?? 10000) || 10000),
    commissionBps: Math.max(0, Math.min(200, Number(config.commissionBps ?? 4) || 0)),
    positionSizePct: Math.max(5, Math.min(100, Number(config.positionSizePct ?? 95) || 95)),
  };

  if (bars.length < 20) {
    return makeEmptyResult(script, symbol, timeframe, cfg, [
      'Not enough historical bars loaded for backtesting.',
    ]);
  }

  const lintErrors = lintKestrelScript(script.code, true);
  if (lintErrors.length > 0) {
    return makeEmptyResult(script, symbol, timeframe, cfg, lintErrors);
  }

  if (typeof window === 'undefined' || typeof Worker === 'undefined') {
    const fallback = executeScriptInlineFallback(script, bars);
    if (fallback.error) {
      return makeEmptyResult(script, symbol, timeframe, cfg, [fallback.error]);
    }
    return simulateBacktest(script, bars, symbol, timeframe, fallback.plots, fallback.actions, cfg);
  }

  const sandboxRes = await new Promise<ScriptSandboxResponse>((resolve) => {
    let settled = false;
    let worker: Worker | null = null;
    try {
      worker = new Worker(new URL('../workers/scriptSandboxWorker.ts', import.meta.url), {
        type: 'module',
      });
    } catch {
      resolve(executeScriptInlineFallback(script, bars));
      return;
    }

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      worker?.terminate();
      resolve({
        plots: [],
        actions: [],
        error: `Script execution timed out after ${timeoutMs}ms (possible infinite loop).`,
      });
    }, timeoutMs);

    worker.onmessage = (evt: MessageEvent<ScriptSandboxResponse>) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      worker?.terminate();
      resolve(evt.data);
    };

    worker.onerror = (evt) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      worker?.terminate();
      resolve({
        plots: [],
        actions: [],
        error: evt.message ? `Sandbox error: ${evt.message}` : 'Script worker execution failed.',
      });
    };

    worker.postMessage({
      code: script.code,
      defaultOverlay: script.overlay,
      bars,
    });
  });

  if (sandboxRes.error) {
    return makeEmptyResult(script, symbol, timeframe, cfg, [sandboxRes.error]);
  }
  return simulateBacktest(
    script,
    bars,
    symbol,
    timeframe,
    sandboxRes.plots,
    sandboxRes.actions,
    cfg
  );
}

/** Synchronous compatibility wrapper */
export function runKestrelBacktest(
  script: KestrelScript,
  bars: OHLCV[],
  symbol: string,
  timeframe: Timeframe,
  initialCapital = 10000,
  commissionBps = 4,
  positionSizePct = 95
): BacktestResult {
  const cfg: BacktestConfig = { initialCapital, commissionBps, positionSizePct };
  if (bars.length < 20) {
    return makeEmptyResult(script, symbol, timeframe, cfg, [
      'Not enough historical bars loaded for backtesting.',
    ]);
  }
  const lintErrors = lintKestrelScript(script.code, true);
  if (lintErrors.length > 0) {
    return makeEmptyResult(script, symbol, timeframe, cfg, lintErrors);
  }
  const res = executeScriptInlineFallback(script, bars);
  if (res.error) {
    return makeEmptyResult(script, symbol, timeframe, cfg, [res.error]);
  }
  return simulateBacktest(script, bars, symbol, timeframe, res.plots, res.actions, cfg);
}
