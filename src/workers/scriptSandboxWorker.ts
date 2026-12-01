/// <reference lib="webworker" />
import { OHLCV, ScriptPlotOutput } from '../types/chart';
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
} from '../engine/indicators';

export interface ScriptSandboxRequest {
  code: string;
  defaultOverlay: boolean;
  bars: OHLCV[];
}

export interface ScriptSandboxAction {
  index: number;
  kind: 'entry_long' | 'entry_short' | 'close';
}

export interface ScriptSandboxResponse {
  plots: ScriptPlotOutput[];
  actions: ScriptSandboxAction[];
  error?: string;
}

const toF64 = (arr: Float64Array | number[]): Float64Array =>
  arr instanceof Float64Array ? arr : Float64Array.from(arr);

self.onmessage = (event: MessageEvent<ScriptSandboxRequest>) => {
  const { code, defaultOverlay, bars } = event.data;
  const n = bars.length;
  const open = extractSource(bars, 'open');
  const high = extractSource(bars, 'high');
  const low = extractSource(bars, 'low');
  const close = extractSource(bars, 'close');
  const hlc3 = extractSource(bars, 'hlc3');
  const volume = new Float64Array(n);
  for (let i = 0; i < n; i++) volume[i] = bars[i].volume;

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
      overlay: typeof overlay === 'boolean' ? overlay : defaultOverlay,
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
      'XMLHttpRequest',
      'WebSocket',
      'importScripts',
      'postMessage',
      'caches',
      'indexedDB',
      'localStorage',
      'sessionStorage',
      `"use strict";\n${code}`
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
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined
    );
    const resp: ScriptSandboxResponse = { plots, actions };
    self.postMessage(resp);
  } catch (err) {
    const resp: ScriptSandboxResponse = {
      plots: [],
      actions: [],
      error: err instanceof Error ? `Runtime error: ${err.message}` : 'Script execution failed.',
    };
    self.postMessage(resp);
  }
};
