import {
  IndicatorDefinition,
  IndicatorInstance,
  IndicatorOutput,
  IndicatorPlotSeries,
  OHLCV,
} from '../types/chart';

// ── Primitive Vector Math (Float64Array for zero-GC speed) ─────────────────

export function extractSource(bars: OHLCV[], source: string = 'close'): Float64Array {
  const n = bars.length;
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const b = bars[i];
    switch (source) {
      case 'open':
        out[i] = b.open;
        break;
      case 'high':
        out[i] = b.high;
        break;
      case 'low':
        out[i] = b.low;
        break;
      case 'hl2':
        out[i] = (b.high + b.low) * 0.5;
        break;
      case 'hlc3':
        out[i] = (b.high + b.low + b.close) / 3;
        break;
      case 'ohlc4':
        out[i] = (b.open + b.high + b.low + b.close) * 0.25;
        break;
      default:
        out[i] = b.close;
    }
  }
  return out;
}

export function calcSMA(src: Float64Array, period: number): Float64Array {
  const n = src.length;
  const p = Math.max(1, Math.round(period));
  const out = new Float64Array(n).fill(NaN);
  let sum = 0;
  let valid = 0;
  for (let i = 0; i < n; i++) {
    const v = src[i];
    if (!Number.isNaN(v)) {
      sum += v;
      valid++;
    }
    if (i >= p) {
      const old = src[i - p];
      if (!Number.isNaN(old)) {
        sum -= old;
        valid--;
      }
    }
    if (i >= p - 1 && valid === p) {
      out[i] = sum / p;
    }
  }
  return out;
}

export function calcEMA(src: Float64Array, period: number): Float64Array {
  const n = src.length;
  const p = Math.max(1, Math.round(period));
  const out = new Float64Array(n).fill(NaN);
  const k = 2 / (p + 1);
  let prev = NaN;
  let sum = 0;
  let count = 0;

  for (let i = 0; i < n; i++) {
    const v = src[i];
    if (Number.isNaN(v)) continue;
    if (Number.isNaN(prev)) {
      sum += v;
      count++;
      if (count === p) {
        prev = sum / p;
        out[i] = prev;
      }
    } else {
      prev = (v - prev) * k + prev;
      out[i] = prev;
    }
  }
  return out;
}

export function calcRMA(src: Float64Array, period: number): Float64Array {
  const n = src.length;
  const p = Math.max(1, Math.round(period));
  const out = new Float64Array(n).fill(NaN);
  const alpha = 1 / p;
  let prev = NaN;
  let sum = 0;
  let count = 0;

  for (let i = 0; i < n; i++) {
    const v = src[i];
    if (Number.isNaN(v)) continue;
    if (Number.isNaN(prev)) {
      sum += v;
      count++;
      if (count === p) {
        prev = sum / p;
        out[i] = prev;
      }
    } else {
      prev = alpha * v + (1 - alpha) * prev;
      out[i] = prev;
    }
  }
  return out;
}

export function calcWMA(src: Float64Array, period: number): Float64Array {
  const n = src.length;
  const p = Math.max(1, Math.round(period));
  const out = new Float64Array(n).fill(NaN);
  const denom = (p * (p + 1)) / 2;
  for (let i = p - 1; i < n; i++) {
    let weighted = 0;
    let ok = true;
    for (let j = 0; j < p; j++) {
      const v = src[i - j];
      if (Number.isNaN(v)) {
        ok = false;
        break;
      }
      weighted += v * (p - j);
    }
    if (ok) out[i] = weighted / denom;
  }
  return out;
}

export function calcHMA(src: Float64Array, period: number): Float64Array {
  const p = Math.max(2, Math.round(period));
  const half = calcWMA(src, Math.max(1, Math.floor(p / 2)));
  const full = calcWMA(src, p);
  const diff = new Float64Array(src.length);
  for (let i = 0; i < src.length; i++) {
    diff[i] = 2 * half[i] - full[i];
  }
  return calcWMA(diff, Math.max(1, Math.round(Math.sqrt(p))));
}

export function calcStdev(src: Float64Array, period: number, mean?: Float64Array): Float64Array {
  const n = src.length;
  const p = Math.max(1, Math.round(period));
  const sma = mean ?? calcSMA(src, p);
  const out = new Float64Array(n).fill(NaN);
  for (let i = p - 1; i < n; i++) {
    const m = sma[i];
    if (Number.isNaN(m)) continue;
    let sumSq = 0;
    for (let j = 0; j < p; j++) {
      const d = src[i - j] - m;
      sumSq += d * d;
    }
    out[i] = Math.sqrt(sumSq / p);
  }
  return out;
}

export function calcTrueRange(bars: OHLCV[]): Float64Array {
  const n = bars.length;
  const tr = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const b = bars[i];
    if (i === 0) {
      tr[i] = b.high - b.low;
    } else {
      const pc = bars[i - 1].close;
      tr[i] = Math.max(b.high - b.low, Math.abs(b.high - pc), Math.abs(b.low - pc));
    }
  }
  return tr;
}

export function calcATR(bars: OHLCV[], period: number): Float64Array {
  return calcRMA(calcTrueRange(bars), period);
}

export function calcRSI(src: Float64Array, period: number): Float64Array {
  const n = src.length;
  const p = Math.max(2, Math.round(period));
  const gains = new Float64Array(n);
  const losses = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    const diff = src[i] - src[i - 1];
    gains[i] = diff > 0 ? diff : 0;
    losses[i] = diff < 0 ? -diff : 0;
  }
  const avgGain = calcRMA(gains, p);
  const avgLoss = calcRMA(losses, p);
  const out = new Float64Array(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    if (Number.isNaN(avgGain[i]) || Number.isNaN(avgLoss[i])) continue;
    if (avgLoss[i] === 0) out[i] = avgGain[i] === 0 ? 50 : 100;
    else out[i] = 100 - 100 / (1 + avgGain[i] / avgLoss[i]);
  }
  return out;
}

export function highest(src: Float64Array, period: number): Float64Array {
  const n = src.length;
  const p = Math.max(1, Math.round(period));
  const out = new Float64Array(n).fill(NaN);
  for (let i = p - 1; i < n; i++) {
    let m = -Infinity;
    let valid = true;
    for (let j = 0; j < p; j++) {
      const v = src[i - j];
      if (Number.isNaN(v)) {
        valid = false;
        break;
      }
      if (v > m) m = v;
    }
    if (valid) out[i] = m;
  }
  return out;
}

export function lowest(src: Float64Array, period: number): Float64Array {
  const n = src.length;
  const p = Math.max(1, Math.round(period));
  const out = new Float64Array(n).fill(NaN);
  for (let i = p - 1; i < n; i++) {
    let m = Infinity;
    let valid = true;
    for (let j = 0; j < p; j++) {
      const v = src[i - j];
      if (Number.isNaN(v)) {
        valid = false;
        break;
      }
      if (v < m) m = v;
    }
    if (valid) out[i] = m;
  }
  return out;
}

// ── 46 Built-in Indicator Definitions ──────────────────────────────────────

const SOURCE_OPTIONS = ['close', 'open', 'high', 'low', 'hl2', 'hlc3', 'ohlc4'];

export const INDICATOR_DEFINITIONS: IndicatorDefinition[] = [
  // Moving Averages (10)
  {
    id: 'sma',
    name: 'Simple Moving Average',
    shortName: 'SMA',
    category: 'Moving Averages',
    overlay: true,
    description: 'Arithmetic mean of prices over the selected lookback window.',
    params: [
      { key: 'length', label: 'Length', type: 'number', min: 2, max: 500, step: 1, defaultValue: 20 },
      { key: 'source', label: 'Source', type: 'select', options: SOURCE_OPTIONS, defaultValue: 'close' },
    ],
    defaultColors: ['#3B82F6'],
  },
  {
    id: 'ema',
    name: 'Exponential Moving Average',
    shortName: 'EMA',
    category: 'Moving Averages',
    overlay: true,
    description: 'Exponentially weighted moving average giving higher weight to recent bars.',
    params: [
      { key: 'length', label: 'Length', type: 'number', min: 2, max: 500, step: 1, defaultValue: 21 },
      { key: 'source', label: 'Source', type: 'select', options: SOURCE_OPTIONS, defaultValue: 'close' },
    ],
    defaultColors: ['#F59E0B'],
  },
  {
    id: 'wma',
    name: 'Weighted Moving Average',
    shortName: 'WMA',
    category: 'Moving Averages',
    overlay: true,
    description: 'Linearly weighted moving average emphasizing recent closes.',
    params: [
      { key: 'length', label: 'Length', type: 'number', min: 2, max: 300, step: 1, defaultValue: 20 },
      { key: 'source', label: 'Source', type: 'select', options: SOURCE_OPTIONS, defaultValue: 'close' },
    ],
    defaultColors: ['#8B5CF6'],
  },
  {
    id: 'hma',
    name: 'Hull Moving Average',
    shortName: 'HMA',
    category: 'Moving Averages',
    overlay: true,
    description: 'Ultra-responsive moving average engineered to eliminate lag.',
    params: [
      { key: 'length', label: 'Length', type: 'number', min: 4, max: 200, step: 1, defaultValue: 16 },
    ],
    defaultColors: ['#06B6D4'],
  },
  {
    id: 'dema',
    name: 'Double Exponential MA',
    shortName: 'DEMA',
    category: 'Moving Averages',
    overlay: true,
    description: 'Combines single and double EMA to cut phase lag.',
    params: [{ key: 'length', label: 'Length', type: 'number', min: 2, max: 200, step: 1, defaultValue: 20 }],
    defaultColors: ['#EC4899'],
  },
  {
    id: 'tema',
    name: 'Triple Exponential MA',
    shortName: 'TEMA',
    category: 'Moving Averages',
    overlay: true,
    description: 'Triple-smoothed EMA for faster trend inflection detection.',
    params: [{ key: 'length', label: 'Length', type: 'number', min: 2, max: 200, step: 1, defaultValue: 20 }],
    defaultColors: ['#10B981'],
  },
  {
    id: 'vwma',
    name: 'Volume Weighted MA',
    shortName: 'VWMA',
    category: 'Moving Averages',
    overlay: true,
    description: 'Weights each bar price by its traded volume.',
    params: [{ key: 'length', label: 'Length', type: 'number', min: 2, max: 200, step: 1, defaultValue: 20 }],
    defaultColors: ['#14B8A6'],
  },
  {
    id: 'rma',
    name: 'Smoothed Moving Average (RMA)',
    shortName: 'RMA',
    category: 'Moving Averages',
    overlay: true,
    description: 'Wilder smoothed moving average used in RSI and ATR.',
    params: [{ key: 'length', label: 'Length', type: 'number', min: 2, max: 300, step: 1, defaultValue: 50 }],
    defaultColors: ['#F97316'],
  },
  {
    id: 'kama',
    name: 'Kaufman Adaptive MA',
    shortName: 'KAMA',
    category: 'Moving Averages',
    overlay: true,
    description: 'Adapts smoothing speed dynamically based on market efficiency ratio.',
    params: [
      { key: 'length', label: 'Efficiency Period', type: 'number', min: 4, max: 100, step: 1, defaultValue: 10 },
      { key: 'fast', label: 'Fast EMA', type: 'number', min: 2, max: 20, step: 1, defaultValue: 2 },
      { key: 'slow', label: 'Slow EMA', type: 'number', min: 10, max: 100, step: 1, defaultValue: 30 },
    ],
    defaultColors: ['#6366F1'],
  },
  {
    id: 'mcginley',
    name: 'McGinley Dynamic',
    shortName: 'McG',
    category: 'Moving Averages',
    overlay: true,
    description: 'Self-adjusting moving average tracking market speed automatically.',
    params: [{ key: 'length', label: 'Length', type: 'number', min: 4, max: 100, step: 1, defaultValue: 14 }],
    defaultColors: ['#A855F7'],
  },

  // Trend & Overlays (11)
  {
    id: 'bb',
    name: 'Bollinger Bands',
    shortName: 'BB',
    category: 'Trend & Overlays',
    overlay: true,
    description: 'Volatility envelope set at standard deviations above and below a moving average.',
    params: [
      { key: 'length', label: 'Length', type: 'number', min: 5, max: 200, step: 1, defaultValue: 20 },
      { key: 'mult', label: 'StdDev Mult', type: 'number', min: 0.5, max: 5, step: 0.1, defaultValue: 2 },
    ],
    defaultColors: ['#3B82F6', '#60A5FA', '#3B82F6'],
  },
  {
    id: 'kc',
    name: 'Keltner Channels',
    shortName: 'KC',
    category: 'Trend & Overlays',
    overlay: true,
    description: 'ATR-based volatility channel centered on an EMA.',
    params: [
      { key: 'length', label: 'Length', type: 'number', min: 5, max: 100, step: 1, defaultValue: 20 },
      { key: 'mult', label: 'ATR Mult', type: 'number', min: 0.5, max: 5, step: 0.1, defaultValue: 2 },
    ],
    defaultColors: ['#06B6D4', '#22D3EE', '#06B6D4'],
  },
  {
    id: 'dc',
    name: 'Donchian Channels',
    shortName: 'DC',
    category: 'Trend & Overlays',
    overlay: true,
    description: 'Highest high and lowest low breakout channel over N periods.',
    params: [{ key: 'length', label: 'Length', type: 'number', min: 5, max: 200, step: 1, defaultValue: 20 }],
    defaultColors: ['#10B981', '#94A3B8', '#F43F5E'],
  },
  {
    id: 'supertrend',
    name: 'Supertrend',
    shortName: 'ST',
    category: 'Trend & Overlays',
    overlay: true,
    description: 'ATR trailing trend-following overlay flipping between support and resistance.',
    params: [
      { key: 'length', label: 'ATR Period', type: 'number', min: 3, max: 50, step: 1, defaultValue: 10 },
      { key: 'mult', label: 'Factor', type: 'number', min: 1, max: 8, step: 0.1, defaultValue: 3 },
    ],
    defaultColors: ['#0ECB81', '#F6465D'],
  },
  {
    id: 'psar',
    name: 'Parabolic SAR',
    shortName: 'PSAR',
    category: 'Trend & Overlays',
    overlay: true,
    description: 'Stop-and-reverse dots tracking trend acceleration.',
    params: [
      { key: 'step', label: 'Start / Step', type: 'number', min: 0.005, max: 0.1, step: 0.005, defaultValue: 0.02 },
      { key: 'max', label: 'Max AF', type: 'number', min: 0.05, max: 0.5, step: 0.05, defaultValue: 0.2 },
    ],
    defaultColors: ['#F59E0B'],
  },
  {
    id: 'ichimoku',
    name: 'Ichimoku Cloud',
    shortName: 'Ichimoku',
    category: 'Trend & Overlays',
    overlay: true,
    description: 'Complete equilibrium system with Tenkan, Kijun, Senkou Span A/B cloud.',
    params: [
      { key: 'tenkan', label: 'Conversion', type: 'number', min: 2, max: 50, step: 1, defaultValue: 9 },
      { key: 'kijun', label: 'Base', type: 'number', min: 5, max: 100, step: 1, defaultValue: 26 },
      { key: 'senkou', label: 'Span B', type: 'number', min: 10, max: 150, step: 1, defaultValue: 52 },
    ],
    defaultColors: ['#3B82F6', '#EF4444', '#0ECB81', '#F6465D'],
  },
  {
    id: 'vwap',
    name: 'VWAP (Session)',
    shortName: 'VWAP',
    category: 'Trend & Overlays',
    overlay: true,
    description: 'Rolling session Volume Weighted Average Price with standard deviation bands.',
    params: [
      { key: 'bands', label: 'Show Bands', type: 'boolean', defaultValue: true },
      { key: 'mult', label: 'Band Mult', type: 'number', min: 0.5, max: 3, step: 0.5, defaultValue: 1.5 },
    ],
    defaultColors: ['#EAB308', '#CA8A04'],
  },
  {
    id: 'pivots',
    name: 'Pivot Points Standard',
    shortName: 'Pivots',
    category: 'Trend & Overlays',
    overlay: true,
    description: 'Rolling period Pivot, R1, and S1 institutional reference levels.',
    params: [{ key: 'period', label: 'Lookback Bars', type: 'number', min: 10, max: 100, step: 2, defaultValue: 24 }],
    defaultColors: ['#EAB308', '#F6465D', '#0ECB81'],
  },
  {
    id: 'envelopes',
    name: 'Moving Average Envelopes',
    shortName: 'Env',
    category: 'Trend & Overlays',
    overlay: true,
    description: 'Fixed percentage envelopes above and below a central SMA.',
    params: [
      { key: 'length', label: 'Length', type: 'number', min: 5, max: 100, step: 1, defaultValue: 20 },
      { key: 'percent', label: 'Percent %', type: 'number', min: 0.2, max: 15, step: 0.2, defaultValue: 2.5 },
    ],
    defaultColors: ['#6366F1', '#94A3B8', '#6366F1'],
  },
  {
    id: 'alligator',
    name: 'Williams Alligator',
    shortName: 'Alligator',
    category: 'Trend & Overlays',
    overlay: true,
    description: 'Three smoothed moving averages (Jaw, Teeth, Lips) identifying trend phases.',
    params: [
      { key: 'jaw', label: 'Jaw', type: 'number', min: 5, max: 30, step: 1, defaultValue: 13 },
      { key: 'teeth', label: 'Teeth', type: 'number', min: 3, max: 20, step: 1, defaultValue: 8 },
      { key: 'lips', label: 'Lips', type: 'number', min: 2, max: 15, step: 1, defaultValue: 5 },
    ],
    defaultColors: ['#3B82F6', '#EF4444', '#0ECB81'],
  },
  {
    id: 'linreg',
    name: 'Linear Regression Curve',
    shortName: 'LinReg',
    category: 'Trend & Overlays',
    overlay: true,
    description: 'Least-squares linear regression endpoint plotted across each bar.',
    params: [{ key: 'length', label: 'Length', type: 'number', min: 5, max: 150, step: 1, defaultValue: 25 }],
    defaultColors: ['#F43F5E'],
  },

  // Momentum & Oscillators (14)
  {
    id: 'rsi',
    name: 'Relative Strength Index',
    shortName: 'RSI',
    category: 'Momentum & Oscillators',
    overlay: false,
    description: 'Bounded momentum oscillator measuring velocity of directional price moves.',
    params: [
      { key: 'length', label: 'Length', type: 'number', min: 2, max: 100, step: 1, defaultValue: 14 },
      { key: 'maLength', label: 'Signal SMA', type: 'number', min: 2, max: 50, step: 1, defaultValue: 14 },
    ],
    defaultColors: ['#8B5CF6', '#F59E0B'],
    referenceLines: [
      { value: 70, color: '#F6465D', dashed: true },
      { value: 50, color: '#64748B', dashed: true },
      { value: 30, color: '#0ECB81', dashed: true },
    ],
  },
  {
    id: 'macd',
    name: 'MACD',
    shortName: 'MACD',
    category: 'Momentum & Oscillators',
    overlay: false,
    description: 'Moving Average Convergence Divergence with Signal line and Momentum Histogram.',
    params: [
      { key: 'fast', label: 'Fast EMA', type: 'number', min: 2, max: 50, step: 1, defaultValue: 12 },
      { key: 'slow', label: 'Slow EMA', type: 'number', min: 5, max: 100, step: 1, defaultValue: 26 },
      { key: 'signal', label: 'Signal', type: 'number', min: 2, max: 50, step: 1, defaultValue: 9 },
    ],
    defaultColors: ['#3B82F6', '#F97316', '#0ECB81', '#F6465D'],
    referenceLines: [{ value: 0, color: '#64748B', dashed: true }],
  },
  {
    id: 'stoch',
    name: 'Stochastic Oscillator',
    shortName: 'Stoch',
    category: 'Momentum & Oscillators',
    overlay: false,
    description: 'Compares closing price relative to its high-low range over N bars.',
    params: [
      { key: 'k', label: '%K Length', type: 'number', min: 3, max: 50, step: 1, defaultValue: 14 },
      { key: 'smoothK', label: 'Smooth K', type: 'number', min: 1, max: 10, step: 1, defaultValue: 3 },
      { key: 'd', label: '%D Smoothing', type: 'number', min: 1, max: 10, step: 1, defaultValue: 3 },
    ],
    defaultColors: ['#3B82F6', '#F97316'],
    referenceLines: [
      { value: 80, color: '#F6465D', dashed: true },
      { value: 20, color: '#0ECB81', dashed: true },
    ],
  },
  {
    id: 'stochrsi',
    name: 'Stochastic RSI',
    shortName: 'StochRSI',
    category: 'Momentum & Oscillators',
    overlay: false,
    description: 'Applies Stochastic formula to RSI values for sensitive turning points.',
    params: [
      { key: 'rsiLen', label: 'RSI Length', type: 'number', min: 3, max: 50, step: 1, defaultValue: 14 },
      { key: 'stochLen', label: 'Stoch Length', type: 'number', min: 3, max: 50, step: 1, defaultValue: 14 },
      { key: 'k', label: 'Smooth K', type: 'number', min: 1, max: 10, step: 1, defaultValue: 3 },
      { key: 'd', label: 'Smooth D', type: 'number', min: 1, max: 10, step: 1, defaultValue: 3 },
    ],
    defaultColors: ['#06B6D4', '#F59E0B'],
    referenceLines: [
      { value: 80, color: '#F6465D', dashed: true },
      { value: 20, color: '#0ECB81', dashed: true },
    ],
  },
  {
    id: 'cci',
    name: 'Commodity Channel Index',
    shortName: 'CCI',
    category: 'Momentum & Oscillators',
    overlay: false,
    description: 'Measures deviation of typical price from its statistical mean.',
    params: [{ key: 'length', label: 'Length', type: 'number', min: 5, max: 100, step: 1, defaultValue: 20 }],
    defaultColors: ['#06B6D4'],
    referenceLines: [
      { value: 100, color: '#F6465D', dashed: true },
      { value: 0, color: '#64748B', dashed: true },
      { value: -100, color: '#0ECB81', dashed: true },
    ],
  },
  {
    id: 'willr',
    name: 'Williams %R',
    shortName: '%R',
    category: 'Momentum & Oscillators',
    overlay: false,
    description: 'Momentum oscillator oscillating between 0 and -100.',
    params: [{ key: 'length', label: 'Length', type: 'number', min: 3, max: 50, step: 1, defaultValue: 14 }],
    defaultColors: ['#EC4899'],
    referenceLines: [
      { value: -20, color: '#F6465D', dashed: true },
      { value: -80, color: '#0ECB81', dashed: true },
    ],
  },
  {
    id: 'roc',
    name: 'Rate of Change',
    shortName: 'ROC',
    category: 'Momentum & Oscillators',
    overlay: false,
    description: 'Percentage change in price between current bar and N bars ago.',
    params: [{ key: 'length', label: 'Length', type: 'number', min: 1, max: 100, step: 1, defaultValue: 12 }],
    defaultColors: ['#3B82F6'],
    referenceLines: [{ value: 0, color: '#64748B', dashed: true }],
  },
  {
    id: 'mom',
    name: 'Momentum',
    shortName: 'MOM',
    category: 'Momentum & Oscillators',
    overlay: false,
    description: 'Raw price difference over N periods.',
    params: [{ key: 'length', label: 'Length', type: 'number', min: 1, max: 100, step: 1, defaultValue: 10 }],
    defaultColors: ['#10B981'],
    referenceLines: [{ value: 0, color: '#64748B', dashed: true }],
  },
  {
    id: 'ao',
    name: 'Awesome Oscillator',
    shortName: 'AO',
    category: 'Momentum & Oscillators',
    overlay: false,
    description: 'Difference between 5-period and 34-period SMA of median price.',
    params: [
      { key: 'fast', label: 'Fast', type: 'number', min: 2, max: 20, step: 1, defaultValue: 5 },
      { key: 'slow', label: 'Slow', type: 'number', min: 10, max: 60, step: 1, defaultValue: 34 },
    ],
    defaultColors: ['#0ECB81', '#F6465D'],
    referenceLines: [{ value: 0, color: '#64748B', dashed: true }],
  },
  {
    id: 'uo',
    name: 'Ultimate Oscillator',
    shortName: 'UO',
    category: 'Momentum & Oscillators',
    overlay: false,
    description: 'Multi-timeframe buying pressure oscillator combining 3 lookbacks.',
    params: [
      { key: 'p1', label: 'Fast', type: 'number', min: 3, max: 15, step: 1, defaultValue: 7 },
      { key: 'p2', label: 'Medium', type: 'number', min: 8, max: 30, step: 1, defaultValue: 14 },
      { key: 'p3', label: 'Slow', type: 'number', min: 15, max: 60, step: 1, defaultValue: 28 },
    ],
    defaultColors: ['#F59E0B'],
    referenceLines: [
      { value: 70, color: '#F6465D', dashed: true },
      { value: 30, color: '#0ECB81', dashed: true },
    ],
  },
  {
    id: 'trix',
    name: 'TRIX',
    shortName: 'TRIX',
    category: 'Momentum & Oscillators',
    overlay: false,
    description: '1-bar rate of change of a triple exponentially smoothed moving average.',
    params: [{ key: 'length', label: 'Length', type: 'number', min: 3, max: 50, step: 1, defaultValue: 15 }],
    defaultColors: ['#6366F1'],
    referenceLines: [{ value: 0, color: '#64748B', dashed: true }],
  },
  {
    id: 'cmo',
    name: 'Chande Momentum Oscillator',
    shortName: 'CMO',
    category: 'Momentum & Oscillators',
    overlay: false,
    description: 'Captures pure up vs down momentum from -100 to +100.',
    params: [{ key: 'length', label: 'Length', type: 'number', min: 3, max: 50, step: 1, defaultValue: 14 }],
    defaultColors: ['#14B8A6'],
    referenceLines: [
      { value: 50, color: '#F6465D', dashed: true },
      { value: 0, color: '#64748B', dashed: true },
      { value: -50, color: '#0ECB81', dashed: true },
    ],
  },
  {
    id: 'fisher',
    name: 'Fisher Transform',
    shortName: 'Fisher',
    category: 'Momentum & Oscillators',
    overlay: false,
    description: 'Transforms prices into a Gaussian normal distribution for crisp reversals.',
    params: [{ key: 'length', label: 'Length', type: 'number', min: 3, max: 30, step: 1, defaultValue: 9 }],
    defaultColors: ['#3B82F6', '#F97316'],
    referenceLines: [{ value: 0, color: '#64748B', dashed: true }],
  },
  {
    id: 'dpo',
    name: 'Detrended Price Oscillator',
    shortName: 'DPO',
    category: 'Momentum & Oscillators',
    overlay: false,
    description: 'Strips out long-term trends to isolate short-term price cycles.',
    params: [{ key: 'length', label: 'Length', type: 'number', min: 5, max: 60, step: 1, defaultValue: 20 }],
    defaultColors: ['#A855F7'],
    referenceLines: [{ value: 0, color: '#64748B', dashed: true }],
  },

  // Volatility & Strength (6)
  {
    id: 'atr',
    name: 'Average True Range',
    shortName: 'ATR',
    category: 'Volatility & Strength',
    overlay: false,
    description: 'Wilder smoothed volatility range including overnight gaps.',
    params: [{ key: 'length', label: 'Length', type: 'number', min: 2, max: 100, step: 1, defaultValue: 14 }],
    defaultColors: ['#F97316'],
  },
  {
    id: 'adx',
    name: 'Average Directional Index',
    shortName: 'ADX',
    category: 'Volatility & Strength',
    overlay: false,
    description: 'Measures trend strength alongside +DI and -DI directional lines.',
    params: [{ key: 'length', label: 'Length', type: 'number', min: 4, max: 50, step: 1, defaultValue: 14 }],
    defaultColors: ['#EAB308', '#0ECB81', '#F6465D'],
    referenceLines: [{ value: 25, color: '#64748B', dashed: true }],
  },
  {
    id: 'bbw',
    name: 'Bollinger Band Width',
    shortName: 'BBW',
    category: 'Volatility & Strength',
    overlay: false,
    description: 'Normalized spread between upper and lower Bollinger Bands for squeeze detection.',
    params: [
      { key: 'length', label: 'Length', type: 'number', min: 5, max: 100, step: 1, defaultValue: 20 },
      { key: 'mult', label: 'Mult', type: 'number', min: 1, max: 4, step: 0.1, defaultValue: 2 },
    ],
    defaultColors: ['#3B82F6'],
  },
  {
    id: 'bbp',
    name: 'Bollinger %B',
    shortName: '%B',
    category: 'Volatility & Strength',
    overlay: false,
    description: 'Quantifies price position relative to Bollinger Bands (0 = lower, 1 = upper).',
    params: [
      { key: 'length', label: 'Length', type: 'number', min: 5, max: 100, step: 1, defaultValue: 20 },
      { key: 'mult', label: 'Mult', type: 'number', min: 1, max: 4, step: 0.1, defaultValue: 2 },
    ],
    defaultColors: ['#8B5CF6'],
    referenceLines: [
      { value: 1, color: '#F6465D', dashed: true },
      { value: 0.5, color: '#64748B', dashed: true },
      { value: 0, color: '#0ECB81', dashed: true },
    ],
  },
  {
    id: 'hvol',
    name: 'Historical Volatility',
    shortName: 'HVol',
    category: 'Volatility & Strength',
    overlay: false,
    description: 'Annualized standard deviation of log returns.',
    params: [{ key: 'length', label: 'Length', type: 'number', min: 5, max: 100, step: 1, defaultValue: 20 }],
    defaultColors: ['#EC4899'],
  },
  {
    id: 'chaikin_vol',
    name: 'Chaikin Volatility',
    shortName: 'CV',
    category: 'Volatility & Strength',
    overlay: false,
    description: 'Rate of change of the EMA of high-low bar spreads.',
    params: [
      { key: 'emaLen', label: 'EMA Length', type: 'number', min: 3, max: 50, step: 1, defaultValue: 10 },
      { key: 'rocLen', label: 'ROC Length', type: 'number', min: 3, max: 50, step: 1, defaultValue: 10 },
    ],
    defaultColors: ['#06B6D4'],
    referenceLines: [{ value: 0, color: '#64748B', dashed: true }],
  },

  // Volume & Order Flow (5)
  {
    id: 'obv',
    name: 'On-Balance Volume',
    shortName: 'OBV',
    category: 'Volume & Order Flow',
    overlay: false,
    description: 'Cumulative volume flow adding on up closes and subtracting on down closes.',
    params: [{ key: 'maLen', label: 'Signal SMA', type: 'number', min: 5, max: 50, step: 1, defaultValue: 20 }],
    defaultColors: ['#3B82F6', '#F59E0B'],
  },
  {
    id: 'cmf',
    name: 'Chaikin Money Flow',
    shortName: 'CMF',
    category: 'Volume & Order Flow',
    overlay: false,
    description: 'Volume-weighted accumulation/distribution oscillator over N periods.',
    params: [{ key: 'length', label: 'Length', type: 'number', min: 5, max: 60, step: 1, defaultValue: 20 }],
    defaultColors: ['#0ECB81'],
    referenceLines: [{ value: 0, color: '#64748B', dashed: true }],
  },
  {
    id: 'mfi',
    name: 'Money Flow Index',
    shortName: 'MFI',
    category: 'Volume & Order Flow',
    overlay: false,
    description: 'Volume-weighted RSI measuring institutional buying and selling pressure.',
    params: [{ key: 'length', label: 'Length', type: 'number', min: 3, max: 50, step: 1, defaultValue: 14 }],
    defaultColors: ['#14B8A6'],
    referenceLines: [
      { value: 80, color: '#F6465D', dashed: true },
      { value: 20, color: '#0ECB81', dashed: true },
    ],
  },
  {
    id: 'adl',
    name: 'Accumulation / Distribution',
    shortName: 'A/D',
    category: 'Volume & Order Flow',
    overlay: false,
    description: 'Cumulative money flow line capturing close location value times volume.',
    params: [],
    defaultColors: ['#8B5CF6'],
  },
  {
    id: 'eom',
    name: 'Ease of Movement',
    shortName: 'EOM',
    category: 'Volume & Order Flow',
    overlay: false,
    description: 'Relates price change to volume to identify low-resistance trends.',
    params: [{ key: 'length', label: 'Length', type: 'number', min: 3, max: 50, step: 1, defaultValue: 14 }],
    defaultColors: ['#F59E0B'],
    referenceLines: [{ value: 0, color: '#64748B', dashed: true }],
  },

  // Extended Institutional Suite (+16 indicators -> 62 total)
  {
    id: 'zlema',
    name: 'Zero-Lag EMA',
    shortName: 'ZLEMA',
    category: 'Moving Averages',
    overlay: true,
    description: 'De-lagged exponential moving average compensating for phase delay.',
    params: [{ key: 'length', label: 'Length', type: 'number', min: 3, max: 200, step: 1, defaultValue: 21 }],
    defaultColors: ['#22D3EE'],
  },
  {
    id: 'lsma',
    name: 'Least Squares Moving Average',
    shortName: 'LSMA',
    category: 'Moving Averages',
    overlay: true,
    description: 'Regression-projected moving average tracking linear trend slope.',
    params: [{ key: 'length', label: 'Length', type: 'number', min: 5, max: 200, step: 1, defaultValue: 25 }],
    defaultColors: ['#FB7185'],
  },
  {
    id: 'tma',
    name: 'Triangular Moving Average',
    shortName: 'TMA',
    category: 'Moving Averages',
    overlay: true,
    description: 'Double-smoothed moving average emphasizing the middle of the window.',
    params: [{ key: 'length', label: 'Length', type: 'number', min: 4, max: 200, step: 1, defaultValue: 20 }],
    defaultColors: ['#34D399'],
  },
  {
    id: 'vidya',
    name: 'Chande VIDYA',
    shortName: 'VIDYA',
    category: 'Trend & Overlays',
    overlay: true,
    description: 'Variable Index Dynamic Average adapting alpha via Chande Momentum.',
    params: [{ key: 'length', label: 'Length', type: 'number', min: 4, max: 100, step: 1, defaultValue: 14 }],
    defaultColors: ['#818CF8'],
  },
  {
    id: 'chandelier',
    name: 'Chandelier Exit',
    shortName: 'Chandelier',
    category: 'Trend & Overlays',
    overlay: true,
    description: 'ATR-based long and short trailing stops anchored to period highs/lows.',
    params: [
      { key: 'length', label: 'Lookback', type: 'number', min: 5, max: 60, step: 1, defaultValue: 22 },
      { key: 'mult', label: 'ATR Mult', type: 'number', min: 1, max: 6, step: 0.2, defaultValue: 3 },
    ],
    defaultColors: ['#0ECB81', '#F6465D'],
  },
  {
    id: 'ema_ribbon',
    name: 'EMA Trend Ribbon (5-Band)',
    shortName: 'Ribbon',
    category: 'Trend & Overlays',
    overlay: true,
    description: 'Five Fibonacci-spaced EMAs (8, 13, 21, 34, 55) visualizing trend expansion.',
    params: [{ key: 'base', label: 'Fastest EMA', type: 'number', min: 3, max: 20, step: 1, defaultValue: 8 }],
    defaultColors: ['#60A5FA', '#3B82F6', '#6366F1', '#8B5CF6', '#A855F7'],
  },
  {
    id: 'price_channel',
    name: 'Price Channel (Median)',
    shortName: 'PCh',
    category: 'Trend & Overlays',
    overlay: true,
    description: 'Rolling N-bar high/low channel with dashed equilibrium midline.',
    params: [{ key: 'length', label: 'Length', type: 'number', min: 5, max: 150, step: 1, defaultValue: 30 }],
    defaultColors: ['#38BDF8', '#94A3B8', '#38BDF8'],
  },
  {
    id: 'ppo',
    name: 'Percentage Price Oscillator',
    shortName: 'PPO',
    category: 'Momentum & Oscillators',
    overlay: false,
    description: 'Percentage-normalized MACD enabling cross-asset momentum comparison.',
    params: [
      { key: 'fast', label: 'Fast EMA', type: 'number', min: 2, max: 50, step: 1, defaultValue: 12 },
      { key: 'slow', label: 'Slow EMA', type: 'number', min: 5, max: 100, step: 1, defaultValue: 26 },
      { key: 'signal', label: 'Signal', type: 'number', min: 2, max: 40, step: 1, defaultValue: 9 },
    ],
    defaultColors: ['#3B82F6', '#F97316', '#0ECB81', '#F6465D'],
    referenceLines: [{ value: 0, color: '#64748B', dashed: true }],
  },
  {
    id: 'aroon',
    name: 'Aroon Up / Down',
    shortName: 'Aroon',
    category: 'Momentum & Oscillators',
    overlay: false,
    description: 'Measures bars since highest high and lowest low to spot emerging trends.',
    params: [{ key: 'length', label: 'Length', type: 'number', min: 5, max: 60, step: 1, defaultValue: 14 }],
    defaultColors: ['#0ECB81', '#F6465D'],
    referenceLines: [
      { value: 70, color: '#0ECB81', dashed: true },
      { value: 30, color: '#F6465D', dashed: true },
    ],
  },
  {
    id: 'kst',
    name: 'Know Sure Thing (KST)',
    shortName: 'KST',
    category: 'Momentum & Oscillators',
    overlay: false,
    description: 'Martin Pring summed multi-cycle smoothed rate-of-change oscillator.',
    params: [{ key: 'signal', label: 'Signal SMA', type: 'number', min: 3, max: 25, step: 1, defaultValue: 9 }],
    defaultColors: ['#06B6D4', '#F59E0B'],
    referenceLines: [{ value: 0, color: '#64748B', dashed: true }],
  },
  {
    id: 'coppock',
    name: 'Coppock Curve',
    shortName: 'Coppock',
    category: 'Momentum & Oscillators',
    overlay: false,
    description: 'WMA-smoothed sum of 14-bar and 11-bar rate-of-change for long-cycle turns.',
    params: [
      { key: 'wmaLen', label: 'WMA Length', type: 'number', min: 4, max: 30, step: 1, defaultValue: 10 },
      { key: 'longRoc', label: 'Long ROC', type: 'number', min: 5, max: 30, step: 1, defaultValue: 14 },
      { key: 'shortRoc', label: 'Short ROC', type: 'number', min: 3, max: 20, step: 1, defaultValue: 11 },
    ],
    defaultColors: ['#10B981'],
    referenceLines: [{ value: 0, color: '#64748B', dashed: true }],
  },
  {
    id: 'natr',
    name: 'Normalized ATR (%)',
    shortName: 'NATR',
    category: 'Volatility & Strength',
    overlay: false,
    description: 'Average True Range expressed as a percentage of closing price.',
    params: [{ key: 'length', label: 'Length', type: 'number', min: 2, max: 100, step: 1, defaultValue: 14 }],
    defaultColors: ['#FB923C'],
  },
  {
    id: 'mass_index',
    name: 'Mass Index',
    shortName: 'MassIdx',
    category: 'Volatility & Strength',
    overlay: false,
    description: 'Detects volatility reversal bulges using EMA ratios of bar range.',
    params: [
      { key: 'emaLen', label: 'EMA Length', type: 'number', min: 4, max: 20, step: 1, defaultValue: 9 },
      { key: 'sumLen', label: 'Sum Window', type: 'number', min: 10, max: 40, step: 1, defaultValue: 25 },
    ],
    defaultColors: ['#A855F7'],
    referenceLines: [
      { value: 27, color: '#F6465D', dashed: true },
      { value: 26.5, color: '#F59E0B', dashed: true },
    ],
  },
  {
    id: 'rvi',
    name: 'Relative Volatility Index',
    shortName: 'RVI',
    category: 'Volatility & Strength',
    overlay: false,
    description: 'Applies RSI smoothing to directional standard deviation of closes.',
    params: [{ key: 'length', label: 'Length', type: 'number', min: 5, max: 40, step: 1, defaultValue: 14 }],
    defaultColors: ['#38BDF8'],
    referenceLines: [
      { value: 60, color: '#0ECB81', dashed: true },
      { value: 40, color: '#F6465D', dashed: true },
    ],
  },
  {
    id: 'klinger',
    name: 'Klinger Volume Oscillator',
    shortName: 'KVO',
    category: 'Volume & Order Flow',
    overlay: false,
    description: 'Tracks long-term money flow force against short-term volume fluctuations.',
    params: [
      { key: 'fast', label: 'Fast EMA', type: 'number', min: 10, max: 60, step: 1, defaultValue: 34 },
      { key: 'slow', label: 'Slow EMA', type: 'number', min: 20, max: 100, step: 1, defaultValue: 55 },
      { key: 'signal', label: 'Signal', type: 'number', min: 3, max: 30, step: 1, defaultValue: 13 },
    ],
    defaultColors: ['#3B82F6', '#F59E0B'],
    referenceLines: [{ value: 0, color: '#64748B', dashed: true }],
  },
  {
    id: 'vroc',
    name: 'Volume Rate of Change',
    shortName: 'VROC',
    category: 'Volume & Order Flow',
    overlay: false,
    description: 'Measures percentage expansion or contraction in bar volume over N bars.',
    params: [{ key: 'length', label: 'Length', type: 'number', min: 2, max: 60, step: 1, defaultValue: 14 }],
    defaultColors: ['#0ECB81', '#F6465D'],
    referenceLines: [{ value: 0, color: '#64748B', dashed: true }],
  },
];

export const INDICATOR_MAP: Record<string, IndicatorDefinition> = Object.fromEntries(
  INDICATOR_DEFINITIONS.map((d) => [d.id, d])
);

export interface IndicatorTemplate {
  id: string;
  name: string;
  description: string;
  instances: Omit<IndicatorInstance, 'instanceId'>[];
}

export const INDICATOR_TEMPLATES: IndicatorTemplate[] = [
  {
    id: 'tpl-momentum',
    name: 'Momentum Desk',
    description: 'EMA 9/21 ribbon + VWAP + RSI 14 + MACD',
    instances: [
      { definitionId: 'ema', visible: true, params: { length: 9, source: 'close' }, colors: ['#3B82F6'], lineWidth: 1.5 },
      { definitionId: 'ema', visible: true, params: { length: 21, source: 'close' }, colors: ['#F59E0B'], lineWidth: 1.5 },
      { definitionId: 'vwap', visible: true, params: { bands: false, mult: 1.5 }, colors: ['#EAB308', '#CA8A04'], lineWidth: 1.5 },
      { definitionId: 'rsi', visible: true, params: { length: 14, maLength: 14 }, colors: ['#8B5CF6', '#F59E0B'], lineWidth: 1.5 },
      { definitionId: 'macd', visible: true, params: { fast: 12, slow: 26, signal: 9 }, colors: ['#3B82F6', '#F97316', '#0ECB81', '#F6465D'], lineWidth: 1.5 },
    ],
  },
  {
    id: 'tpl-swing',
    name: 'Swing Trend Follower',
    description: 'EMA 50 & 200 + Supertrend + ADX 14',
    instances: [
      { definitionId: 'ema', visible: true, params: { length: 50, source: 'close' }, colors: ['#06B6D4'], lineWidth: 1.75 },
      { definitionId: 'sma', visible: true, params: { length: 200, source: 'close' }, colors: ['#EF4444'], lineWidth: 1.75 },
      { definitionId: 'supertrend', visible: true, params: { length: 10, mult: 3 }, colors: ['#0ECB81', '#F6465D'], lineWidth: 2 },
      { definitionId: 'adx', visible: true, params: { length: 14 }, colors: ['#EAB308', '#0ECB81', '#F6465D'], lineWidth: 1.5 },
    ],
  },
  {
    id: 'tpl-mean-rev',
    name: 'Volatility Mean Reversion',
    description: 'Bollinger Bands + Keltner Squeeze + Stochastic RSI',
    instances: [
      { definitionId: 'bb', visible: true, params: { length: 20, mult: 2 }, colors: ['#3B82F6', '#60A5FA', '#3B82F6'], lineWidth: 1.5 },
      { definitionId: 'kc', visible: true, params: { length: 20, mult: 1.5 }, colors: ['#06B6D4', '#22D3EE', '#06B6D4'], lineWidth: 1.2 },
      { definitionId: 'stochrsi', visible: true, params: { rsiLen: 14, stochLen: 14, k: 3, d: 3 }, colors: ['#06B6D4', '#F59E0B'], lineWidth: 1.5 },
    ],
  },
  {
    id: 'tpl-ichimoku',
    name: 'Ichimoku Institutional',
    description: 'Full Ichimoku Cloud + Money Flow Index',
    instances: [
      { definitionId: 'ichimoku', visible: true, params: { tenkan: 9, kijun: 26, senkou: 52 }, colors: ['#3B82F6', '#EF4444', '#0ECB81', '#F6465D'], lineWidth: 1.5 },
      { definitionId: 'mfi', visible: true, params: { length: 14 }, colors: ['#14B8A6'], lineWidth: 1.5 },
    ],
  },
];

export function createIndicatorInstance(definitionId: string, overrideParams?: Record<string, number | string | boolean>): IndicatorInstance {
  const def = INDICATOR_MAP[definitionId] ?? INDICATOR_DEFINITIONS[0];
  const params: Record<string, number | string | boolean> = {};
  for (const p of def.params) {
    params[p.key] = overrideParams?.[p.key] ?? p.defaultValue;
  }
  return {
    instanceId: `${def.id}_${Math.random().toString(36).slice(2, 8)}`,
    definitionId: def.id,
    visible: true,
    params,
    colors: [...def.defaultColors],
    lineWidth: 1.5,
  };
}

// ── Main Evaluator ─────────────────────────────────────────────────────────

export function computeIndicator(bars: OHLCV[], inst: IndicatorInstance): IndicatorOutput | null {
  const def = INDICATOR_MAP[inst.definitionId];
  if (!def || bars.length === 0) return null;

  const n = bars.length;
  const p = inst.params;
  const num = (k: string, fb: number) => (typeof p[k] === 'number' ? (p[k] as number) : fb);
  const str = (k: string, fb: string) => (typeof p[k] === 'string' ? (p[k] as string) : fb);
  const bool = (k: string, fb: boolean) => (typeof p[k] === 'boolean' ? (p[k] as boolean) : fb);
  const c = (idx: number, fb: string) => inst.colors[idx] ?? def.defaultColors[idx] ?? fb;
  const lw = inst.lineWidth || 1.5;

  const closes = extractSource(bars, 'close');
  const highs = extractSource(bars, 'high');
  const lows = extractSource(bars, 'low');
  const hl2 = extractSource(bars, 'hl2');
  const hlc3 = extractSource(bars, 'hlc3');

  const series: IndicatorPlotSeries[] = [];
  let label = def.shortName;

  switch (def.id) {
    case 'sma': {
      const len = num('length', 20);
      const src = extractSource(bars, str('source', 'close'));
      label = `SMA(${len})`;
      series.push({ name: label, type: 'line', values: calcSMA(src, len), color: c(0, '#3B82F6'), lineWidth: lw });
      break;
    }
    case 'ema': {
      const len = num('length', 21);
      const src = extractSource(bars, str('source', 'close'));
      label = `EMA(${len})`;
      series.push({ name: label, type: 'line', values: calcEMA(src, len), color: c(0, '#F59E0B'), lineWidth: lw });
      break;
    }
    case 'wma': {
      const len = num('length', 20);
      const src = extractSource(bars, str('source', 'close'));
      label = `WMA(${len})`;
      series.push({ name: label, type: 'line', values: calcWMA(src, len), color: c(0, '#8B5CF6'), lineWidth: lw });
      break;
    }
    case 'hma': {
      const len = num('length', 16);
      label = `HMA(${len})`;
      series.push({ name: label, type: 'line', values: calcHMA(closes, len), color: c(0, '#06B6D4'), lineWidth: lw });
      break;
    }
    case 'dema': {
      const len = num('length', 20);
      const e1 = calcEMA(closes, len);
      const e2 = calcEMA(e1, len);
      const out = new Float64Array(n).fill(NaN);
      for (let i = 0; i < n; i++) out[i] = 2 * e1[i] - e2[i];
      label = `DEMA(${len})`;
      series.push({ name: label, type: 'line', values: out, color: c(0, '#EC4899'), lineWidth: lw });
      break;
    }
    case 'tema': {
      const len = num('length', 20);
      const e1 = calcEMA(closes, len);
      const e2 = calcEMA(e1, len);
      const e3 = calcEMA(e2, len);
      const out = new Float64Array(n).fill(NaN);
      for (let i = 0; i < n; i++) out[i] = 3 * e1[i] - 3 * e2[i] + e3[i];
      label = `TEMA(${len})`;
      series.push({ name: label, type: 'line', values: out, color: c(0, '#10B981'), lineWidth: lw });
      break;
    }
    case 'vwma': {
      const len = Math.max(2, Math.round(num('length', 20)));
      const out = new Float64Array(n).fill(NaN);
      let pv = 0;
      let vv = 0;
      for (let i = 0; i < n; i++) {
        pv += bars[i].close * bars[i].volume;
        vv += bars[i].volume;
        if (i >= len) {
          pv -= bars[i - len].close * bars[i - len].volume;
          vv -= bars[i - len].volume;
        }
        if (i >= len - 1 && vv > 0) out[i] = pv / vv;
      }
      label = `VWMA(${len})`;
      series.push({ name: label, type: 'line', values: out, color: c(0, '#14B8A6'), lineWidth: lw });
      break;
    }
    case 'rma': {
      const len = num('length', 50);
      label = `RMA(${len})`;
      series.push({ name: label, type: 'line', values: calcRMA(closes, len), color: c(0, '#F97316'), lineWidth: lw });
      break;
    }
    case 'kama': {
      const len = Math.max(2, Math.round(num('length', 10)));
      const fastSC = 2 / (num('fast', 2) + 1);
      const slowSC = 2 / (num('slow', 30) + 1);
      const out = new Float64Array(n).fill(NaN);
      if (n > len) {
        out[len] = closes[len];
        for (let i = len + 1; i < n; i++) {
          const change = Math.abs(closes[i] - closes[i - len]);
          let volatility = 0;
          for (let j = 0; j < len; j++) {
            volatility += Math.abs(closes[i - j] - closes[i - j - 1]);
          }
          const er = volatility > 0 ? change / volatility : 0;
          const sc = Math.pow(er * (fastSC - slowSC) + slowSC, 2);
          out[i] = out[i - 1] + sc * (closes[i] - out[i - 1]);
        }
      }
      label = `KAMA(${len})`;
      series.push({ name: label, type: 'line', values: out, color: c(0, '#6366F1'), lineWidth: lw });
      break;
    }
    case 'mcginley': {
      const len = Math.max(2, num('length', 14));
      const out = new Float64Array(n).fill(NaN);
      out[0] = closes[0];
      for (let i = 1; i < n; i++) {
        const prev = out[i - 1];
        const ratio = prev > 0 ? closes[i] / prev : 1;
        out[i] = prev + (closes[i] - prev) / (len * Math.pow(ratio, 4));
      }
      label = `McG(${len})`;
      series.push({ name: label, type: 'line', values: out, color: c(0, '#A855F7'), lineWidth: lw });
      break;
    }

    // Trend & Overlays
    case 'bb': {
      const len = num('length', 20);
      const mult = num('mult', 2);
      const basis = calcSMA(closes, len);
      const sd = calcStdev(closes, len, basis);
      const upper = new Float64Array(n).fill(NaN);
      const lower = new Float64Array(n).fill(NaN);
      for (let i = 0; i < n; i++) {
        upper[i] = basis[i] + mult * sd[i];
        lower[i] = basis[i] - mult * sd[i];
      }
      label = `BB(${len}, ${mult})`;
      series.push({ name: 'Upper', type: 'line', values: upper, color: c(0, '#3B82F6'), lineWidth: lw, fillToSeriesIndex: 2, fillColor: 'rgba(59,130,246,0.08)' });
      series.push({ name: 'Basis', type: 'line', values: basis, color: c(1, '#60A5FA'), lineWidth: 1, dashed: true });
      series.push({ name: 'Lower', type: 'line', values: lower, color: c(2, '#3B82F6'), lineWidth: lw });
      break;
    }
    case 'kc': {
      const len = num('length', 20);
      const mult = num('mult', 2);
      const basis = calcEMA(closes, len);
      const atr = calcATR(bars, len);
      const upper = new Float64Array(n).fill(NaN);
      const lower = new Float64Array(n).fill(NaN);
      for (let i = 0; i < n; i++) {
        upper[i] = basis[i] + mult * atr[i];
        lower[i] = basis[i] - mult * atr[i];
      }
      label = `KC(${len}, ${mult})`;
      series.push({ name: 'Upper', type: 'line', values: upper, color: c(0, '#06B6D4'), lineWidth: lw, fillToSeriesIndex: 2, fillColor: 'rgba(6,182,212,0.07)' });
      series.push({ name: 'Basis', type: 'line', values: basis, color: c(1, '#22D3EE'), lineWidth: 1, dashed: true });
      series.push({ name: 'Lower', type: 'line', values: lower, color: c(2, '#06B6D4'), lineWidth: lw });
      break;
    }
    case 'dc': {
      const len = num('length', 20);
      const upper = highest(highs, len);
      const lower = lowest(lows, len);
      const mid = new Float64Array(n).fill(NaN);
      for (let i = 0; i < n; i++) mid[i] = (upper[i] + lower[i]) * 0.5;
      label = `DC(${len})`;
      series.push({ name: 'High', type: 'line', values: upper, color: c(0, '#10B981'), lineWidth: lw, fillToSeriesIndex: 2, fillColor: 'rgba(16,185,129,0.06)' });
      series.push({ name: 'Mid', type: 'line', values: mid, color: c(1, '#94A3B8'), lineWidth: 1, dashed: true });
      series.push({ name: 'Low', type: 'line', values: lower, color: c(2, '#F43F5E'), lineWidth: lw });
      break;
    }
    case 'supertrend': {
      const len = num('length', 10);
      const mult = num('mult', 3);
      const atr = calcATR(bars, len);
      const upSeries = new Float64Array(n).fill(NaN);
      const downSeries = new Float64Array(n).fill(NaN);
      let finalUpper = 0;
      let finalLower = 0;
      let dir = 1;
      for (let i = 0; i < n; i++) {
        if (Number.isNaN(atr[i])) continue;
        const basicUpper = hl2[i] + mult * atr[i];
        const basicLower = hl2[i] - mult * atr[i];
        if (i === 0 || finalUpper === 0) {
          finalUpper = basicUpper;
          finalLower = basicLower;
        } else {
          finalUpper = basicUpper < finalUpper || bars[i - 1].close > finalUpper ? basicUpper : finalUpper;
          finalLower = basicLower > finalLower || bars[i - 1].close < finalLower ? basicLower : finalLower;
        }
        if (dir === 1 && bars[i].close < finalLower) dir = -1;
        else if (dir === -1 && bars[i].close > finalUpper) dir = 1;

        if (dir === 1) upSeries[i] = finalLower;
        else downSeries[i] = finalUpper;
      }
      label = `Supertrend(${len}, ${mult})`;
      series.push({ name: 'Bull', type: 'line', values: upSeries, color: c(0, '#0ECB81'), lineWidth: lw + 0.5 });
      series.push({ name: 'Bear', type: 'line', values: downSeries, color: c(1, '#F6465D'), lineWidth: lw + 0.5 });
      break;
    }
    case 'psar': {
      const step = num('step', 0.02);
      const maxAf = num('max', 0.2);
      const out = new Float64Array(n).fill(NaN);
      if (n > 2) {
        let isLong = true;
        let sar = lows[0];
        let ep = highs[0];
        let af = step;
        out[0] = sar;
        for (let i = 1; i < n; i++) {
          sar = sar + af * (ep - sar);
          if (isLong) {
            if (lows[i] < sar) {
              isLong = false;
              sar = ep;
              ep = lows[i];
              af = step;
            } else {
              if (highs[i] > ep) {
                ep = highs[i];
                af = Math.min(maxAf, af + step);
              }
              sar = Math.min(sar, lows[i - 1], i > 1 ? lows[i - 2] : lows[i - 1]);
            }
          } else {
            if (highs[i] > sar) {
              isLong = true;
              sar = ep;
              ep = highs[i];
              af = step;
            } else {
              if (lows[i] < ep) {
                ep = lows[i];
                af = Math.min(maxAf, af + step);
              }
              sar = Math.max(sar, highs[i - 1], i > 1 ? highs[i - 2] : highs[i - 1]);
            }
          }
          out[i] = sar;
        }
      }
      label = `PSAR(${step})`;
      series.push({ name: label, type: 'dots', values: out, color: c(0, '#F59E0B'), lineWidth: lw });
      break;
    }
    case 'ichimoku': {
      const tLen = Math.max(2, Math.round(num('tenkan', 9)));
      const kLen = Math.max(2, Math.round(num('kijun', 26)));
      const sLen = Math.max(2, Math.round(num('senkou', 52)));
      const tH = highest(highs, tLen);
      const tL = lowest(lows, tLen);
      const kH = highest(highs, kLen);
      const kL = lowest(lows, kLen);
      const sH = highest(highs, sLen);
      const sL = lowest(lows, sLen);
      const tenkan = new Float64Array(n).fill(NaN);
      const kijun = new Float64Array(n).fill(NaN);
      const spanA = new Float64Array(n).fill(NaN);
      const spanB = new Float64Array(n).fill(NaN);
      for (let i = 0; i < n; i++) {
        tenkan[i] = (tH[i] + tL[i]) * 0.5;
        kijun[i] = (kH[i] + kL[i]) * 0.5;
        // Standard Ichimoku displacement: Senkou Span A & B shifted forward by kijun period (26 bars)
        const targetIdx = i + kLen;
        if (targetIdx < n) {
          spanA[targetIdx] = (tenkan[i] + kijun[i]) * 0.5;
          spanB[targetIdx] = (sH[i] + sL[i]) * 0.5;
        }
      }
      label = `Ichimoku(${tLen},${kLen},${sLen})`;
      series.push({ name: 'Tenkan', type: 'line', values: tenkan, color: c(0, '#3B82F6'), lineWidth: lw });
      series.push({ name: 'Kijun', type: 'line', values: kijun, color: c(1, '#EF4444'), lineWidth: lw });
      series.push({
        name: 'Span A',
        type: 'line',
        values: spanA,
        color: c(2, '#0ECB81'),
        lineWidth: 1,
        fillToSeriesIndex: 3,
        fillColor: 'rgba(14,203,129,0.14)',
        bearFillColor: 'rgba(246,70,93,0.14)',
      });
      series.push({ name: 'Span B', type: 'line', values: spanB, color: c(3, '#F6465D'), lineWidth: 1 });
      break;
    }
    case 'vwap': {
      const showBands = bool('bands', true);
      const mult = num('mult', 1.5);
      const vwap = new Float64Array(n).fill(NaN);
      const up = new Float64Array(n).fill(NaN);
      const dn = new Float64Array(n).fill(NaN);
      const hasRealVolume = bars.some((b) => b.volume > 0);
      let cumPV = 0;
      let cumV = 0;
      let cumPV2 = 0;
      let lastDay = -1;
      for (let i = 0; i < n; i++) {
        const day = Math.floor(bars[i].time / 86400);
        if (day !== lastDay) {
          cumPV = 0;
          cumV = 0;
          cumPV2 = 0;
          lastDay = day;
        }
        const tp = hlc3[i];
        const v = hasRealVolume ? bars[i].volume : 1;
        if (v > 0) {
          cumPV += tp * v;
          cumV += v;
          cumPV2 += tp * tp * v;
        }
        if (cumV > 0) {
          const mean = cumPV / cumV;
          vwap[i] = mean;
          const variance = Math.max(0, cumPV2 / cumV - mean * mean);
          const sd = Math.sqrt(variance);
          up[i] = mean + mult * sd;
          dn[i] = mean - mult * sd;
        }
      }
      label = hasRealVolume ? 'VWAP' : 'VWAP (TWAP)';
      series.push({ name: 'VWAP', type: 'line', values: vwap, color: c(0, '#EAB308'), lineWidth: lw + 0.25 });
      if (showBands) {
        series.push({ name: '+Band', type: 'line', values: up, color: c(1, '#CA8A04'), lineWidth: 1, dashed: true });
        series.push({ name: '-Band', type: 'line', values: dn, color: c(1, '#CA8A04'), lineWidth: 1, dashed: true });
      }
      break;
    }
    case 'pivots': {
      const period = Math.max(6, Math.round(num('period', 24)));
      const piv = new Float64Array(n).fill(NaN);
      const r1 = new Float64Array(n).fill(NaN);
      const s1 = new Float64Array(n).fill(NaN);
      let curP = NaN;
      let curR1 = NaN;
      let curS1 = NaN;
      for (let i = period; i < n; i++) {
        if (i % period === 0) {
          let ph = -Infinity;
          let pl = Infinity;
          for (let j = i - period; j < i; j++) {
            if (highs[j] > ph) ph = highs[j];
            if (lows[j] < pl) pl = lows[j];
          }
          const pc = closes[i - 1];
          curP = (ph + pl + pc) / 3;
          curR1 = 2 * curP - pl;
          curS1 = 2 * curP - ph;
        }
        piv[i] = curP;
        r1[i] = curR1;
        s1[i] = curS1;
      }
      label = `Pivots(${period})`;
      series.push({ name: 'P', type: 'step', values: piv, color: c(0, '#EAB308'), lineWidth: 1.25 });
      series.push({ name: 'R1', type: 'step', values: r1, color: c(1, '#F6465D'), lineWidth: 1, dashed: true });
      series.push({ name: 'S1', type: 'step', values: s1, color: c(2, '#0ECB81'), lineWidth: 1, dashed: true });
      break;
    }
    case 'envelopes': {
      const len = num('length', 20);
      const pct = num('percent', 2.5) / 100;
      const basis = calcSMA(closes, len);
      const up = new Float64Array(n).fill(NaN);
      const dn = new Float64Array(n).fill(NaN);
      for (let i = 0; i < n; i++) {
        up[i] = basis[i] * (1 + pct);
        dn[i] = basis[i] * (1 - pct);
      }
      label = `Env(${len}, ${(pct * 100).toFixed(1)}%)`;
      series.push({ name: 'Upper', type: 'line', values: up, color: c(0, '#6366F1'), lineWidth: lw });
      series.push({ name: 'Basis', type: 'line', values: basis, color: c(1, '#94A3B8'), lineWidth: 1, dashed: true });
      series.push({ name: 'Lower', type: 'line', values: dn, color: c(2, '#6366F1'), lineWidth: lw });
      break;
    }
    case 'alligator': {
      const shiftForward = (arr: Float64Array, offset: number): Float64Array => {
        const shifted = new Float64Array(n).fill(NaN);
        for (let i = 0; i + offset < n; i++) shifted[i + offset] = arr[i];
        return shifted;
      };
      const jaw = shiftForward(calcRMA(hl2, num('jaw', 13)), 8);
      const teeth = shiftForward(calcRMA(hl2, num('teeth', 8)), 5);
      const lips = shiftForward(calcRMA(hl2, num('lips', 5)), 3);
      label = 'Alligator';
      series.push({ name: 'Jaw', type: 'line', values: jaw, color: c(0, '#3B82F6'), lineWidth: lw });
      series.push({ name: 'Teeth', type: 'line', values: teeth, color: c(1, '#EF4444'), lineWidth: lw });
      series.push({ name: 'Lips', type: 'line', values: lips, color: c(2, '#0ECB81'), lineWidth: lw });
      break;
    }
    case 'linreg': {
      const len = Math.max(3, Math.round(num('length', 25)));
      const out = new Float64Array(n).fill(NaN);
      const sumX = (len * (len - 1)) / 2;
      const sumX2 = ((len - 1) * len * (2 * len - 1)) / 6;
      const denom = len * sumX2 - sumX * sumX;
      for (let i = len - 1; i < n; i++) {
        let sumY = 0;
        let sumXY = 0;
        for (let j = 0; j < len; j++) {
          const y = closes[i - len + 1 + j];
          sumY += y;
          sumXY += j * y;
        }
        const slope = (len * sumXY - sumX * sumY) / denom;
        const intercept = (sumY - slope * sumX) / len;
        out[i] = intercept + slope * (len - 1);
      }
      label = `LinReg(${len})`;
      series.push({ name: label, type: 'line', values: out, color: c(0, '#F43F5E'), lineWidth: lw });
      break;
    }

    // Momentum & Oscillators
    case 'rsi': {
      const len = num('length', 14);
      const maLen = num('maLength', 14);
      const rsi = calcRSI(closes, len);
      const sig = calcSMA(rsi, maLen);
      label = `RSI(${len})`;
      series.push({ name: 'RSI', type: 'line', values: rsi, color: c(0, '#8B5CF6'), lineWidth: lw });
      series.push({ name: 'Signal', type: 'line', values: sig, color: c(1, '#F59E0B'), lineWidth: 1 });
      break;
    }
    case 'macd': {
      const fast = num('fast', 12);
      const slow = num('slow', 26);
      const sigLen = num('signal', 9);
      const ef = calcEMA(closes, fast);
      const es = calcEMA(closes, slow);
      const macdLine = new Float64Array(n).fill(NaN);
      for (let i = 0; i < n; i++) macdLine[i] = ef[i] - es[i];
      const signalLine = calcEMA(macdLine, sigLen);
      const hist = new Float64Array(n).fill(NaN);
      for (let i = 0; i < n; i++) hist[i] = macdLine[i] - signalLine[i];
      label = `MACD(${fast},${slow},${sigLen})`;
      series.push({ name: 'Hist', type: 'histogram', values: hist, color: c(2, '#0ECB81'), secondaryColor: c(3, '#F6465D') });
      series.push({ name: 'MACD', type: 'line', values: macdLine, color: c(0, '#3B82F6'), lineWidth: lw });
      series.push({ name: 'Signal', type: 'line', values: signalLine, color: c(1, '#F97316'), lineWidth: 1.25 });
      break;
    }
    case 'stoch': {
      const kLen = num('k', 14);
      const smoothK = num('smoothK', 3);
      const dLen = num('d', 3);
      const hh = highest(highs, kLen);
      const ll = lowest(lows, kLen);
      const rawK = new Float64Array(n).fill(NaN);
      for (let i = 0; i < n; i++) {
        if (Number.isNaN(hh[i]) || Number.isNaN(ll[i])) continue;
        const range = hh[i] - ll[i];
        rawK[i] = range > 0 ? ((closes[i] - ll[i]) / range) * 100 : 50;
      }
      const kLine = calcSMA(rawK, smoothK);
      const dLine = calcSMA(kLine, dLen);
      label = `Stoch(${kLen},${smoothK},${dLen})`;
      series.push({ name: '%K', type: 'line', values: kLine, color: c(0, '#3B82F6'), lineWidth: lw });
      series.push({ name: '%D', type: 'line', values: dLine, color: c(1, '#F97316'), lineWidth: 1.25 });
      break;
    }
    case 'stochrsi': {
      const rLen = num('rsiLen', 14);
      const sLen = num('stochLen', 14);
      const kLen = num('k', 3);
      const dLen = num('d', 3);
      const rsi = calcRSI(closes, rLen);
      const hh = highest(rsi, sLen);
      const ll = lowest(rsi, sLen);
      const raw = new Float64Array(n).fill(NaN);
      for (let i = 0; i < n; i++) {
        if (Number.isNaN(rsi[i]) || Number.isNaN(hh[i]) || Number.isNaN(ll[i])) continue;
        const rng = hh[i] - ll[i];
        raw[i] = rng > 0 ? ((rsi[i] - ll[i]) / rng) * 100 : 50;
      }
      const kLine = calcSMA(raw, kLen);
      const dLine = calcSMA(kLine, dLen);
      label = `StochRSI(${rLen},${sLen})`;
      series.push({ name: 'K', type: 'line', values: kLine, color: c(0, '#06B6D4'), lineWidth: lw });
      series.push({ name: 'D', type: 'line', values: dLine, color: c(1, '#F59E0B'), lineWidth: 1.25 });
      break;
    }
    case 'cci': {
      const len = Math.max(2, Math.round(num('length', 20)));
      const smaTp = calcSMA(hlc3, len);
      const out = new Float64Array(n).fill(NaN);
      for (let i = len - 1; i < n; i++) {
        let mad = 0;
        for (let j = 0; j < len; j++) mad += Math.abs(hlc3[i - j] - smaTp[i]);
        mad /= len;
        out[i] = mad > 0 ? (hlc3[i] - smaTp[i]) / (0.015 * mad) : 0;
      }
      label = `CCI(${len})`;
      series.push({ name: label, type: 'line', values: out, color: c(0, '#06B6D4'), lineWidth: lw });
      break;
    }
    case 'willr': {
      const len = num('length', 14);
      const hh = highest(highs, len);
      const ll = lowest(lows, len);
      const out = new Float64Array(n).fill(NaN);
      for (let i = 0; i < n; i++) {
        if (Number.isNaN(hh[i]) || Number.isNaN(ll[i])) continue;
        const rng = hh[i] - ll[i];
        out[i] = rng > 0 ? ((hh[i] - closes[i]) / rng) * -100 : -50;
      }
      label = `%R(${len})`;
      series.push({ name: label, type: 'line', values: out, color: c(0, '#EC4899'), lineWidth: lw });
      break;
    }
    case 'roc': {
      const len = Math.max(1, Math.round(num('length', 12)));
      const out = new Float64Array(n).fill(NaN);
      for (let i = len; i < n; i++) {
        out[i] = closes[i - len] !== 0 ? ((closes[i] - closes[i - len]) / closes[i - len]) * 100 : 0;
      }
      label = `ROC(${len})`;
      series.push({ name: label, type: 'line', values: out, color: c(0, '#3B82F6'), lineWidth: lw });
      break;
    }
    case 'mom': {
      const len = Math.max(1, Math.round(num('length', 10)));
      const out = new Float64Array(n).fill(NaN);
      for (let i = len; i < n; i++) out[i] = closes[i] - closes[i - len];
      label = `MOM(${len})`;
      series.push({ name: label, type: 'line', values: out, color: c(0, '#10B981'), lineWidth: lw });
      break;
    }
    case 'ao': {
      const fast = calcSMA(hl2, num('fast', 5));
      const slow = calcSMA(hl2, num('slow', 34));
      const out = new Float64Array(n).fill(NaN);
      for (let i = 0; i < n; i++) out[i] = fast[i] - slow[i];
      label = 'AO';
      series.push({ name: 'AO', type: 'histogram', values: out, color: c(0, '#0ECB81'), secondaryColor: c(1, '#F6465D') });
      break;
    }
    case 'uo': {
      const p1 = Math.round(num('p1', 7));
      const p2 = Math.round(num('p2', 14));
      const p3 = Math.round(num('p3', 28));
      const bp = new Float64Array(n);
      const tr = calcTrueRange(bars);
      for (let i = 1; i < n; i++) {
        bp[i] = closes[i] - Math.min(lows[i], closes[i - 1]);
      }
      const out = new Float64Array(n).fill(NaN);
      const sumRange = (arr: Float64Array, i: number, len: number) => {
        let s = 0;
        for (let j = 0; j < len; j++) s += arr[i - j];
        return s;
      };
      for (let i = p3; i < n; i++) {
        const a1 = sumRange(bp, i, p1) / (sumRange(tr, i, p1) || 1);
        const a2 = sumRange(bp, i, p2) / (sumRange(tr, i, p2) || 1);
        const a3 = sumRange(bp, i, p3) / (sumRange(tr, i, p3) || 1);
        out[i] = 100 * ((4 * a1 + 2 * a2 + a3) / 7);
      }
      label = `UO(${p1},${p2},${p3})`;
      series.push({ name: label, type: 'line', values: out, color: c(0, '#F59E0B'), lineWidth: lw });
      break;
    }
    case 'trix': {
      const len = num('length', 15);
      const e3 = calcEMA(calcEMA(calcEMA(closes, len), len), len);
      const out = new Float64Array(n).fill(NaN);
      for (let i = 1; i < n; i++) {
        if (!Number.isNaN(e3[i]) && !Number.isNaN(e3[i - 1]) && e3[i - 1] !== 0) {
          out[i] = ((e3[i] - e3[i - 1]) / e3[i - 1]) * 100;
        }
      }
      label = `TRIX(${len})`;
      series.push({ name: label, type: 'line', values: out, color: c(0, '#6366F1'), lineWidth: lw });
      break;
    }
    case 'cmo': {
      const len = Math.max(2, Math.round(num('length', 14)));
      const out = new Float64Array(n).fill(NaN);
      for (let i = len; i < n; i++) {
        let up = 0;
        let dn = 0;
        for (let j = 0; j < len; j++) {
          const d = closes[i - j] - closes[i - j - 1];
          if (d > 0) up += d;
          else dn -= d;
        }
        out[i] = up + dn > 0 ? ((up - dn) / (up + dn)) * 100 : 0;
      }
      label = `CMO(${len})`;
      series.push({ name: label, type: 'line', values: out, color: c(0, '#14B8A6'), lineWidth: lw });
      break;
    }
    case 'fisher': {
      const len = num('length', 9);
      const hh = highest(hl2, len);
      const ll = lowest(hl2, len);
      const fish = new Float64Array(n).fill(NaN);
      const trigger = new Float64Array(n).fill(NaN);
      let val = 0;
      let prevFish = 0;
      for (let i = len; i < n; i++) {
        const rng = hh[i] - ll[i];
        const norm = rng > 0 ? 2 * ((hl2[i] - ll[i]) / rng - 0.5) : 0;
        val = Math.max(-0.999, Math.min(0.999, 0.33 * norm + 0.67 * val));
        const f = 0.5 * Math.log((1 + val) / (1 - val)) + 0.5 * prevFish;
        fish[i] = f;
        trigger[i] = prevFish;
        prevFish = f;
      }
      label = `Fisher(${len})`;
      series.push({ name: 'Fisher', type: 'line', values: fish, color: c(0, '#3B82F6'), lineWidth: lw });
      series.push({ name: 'Trigger', type: 'line', values: trigger, color: c(1, '#F97316'), lineWidth: 1.2 });
      break;
    }
    case 'dpo': {
      const len = Math.max(4, Math.round(num('length', 20)));
      const sma = calcSMA(closes, len);
      const shift = Math.floor(len / 2) + 1;
      const out = new Float64Array(n).fill(NaN);
      for (let i = shift; i < n; i++) {
        out[i] = closes[i] - sma[i - shift];
      }
      label = `DPO(${len})`;
      series.push({ name: label, type: 'line', values: out, color: c(0, '#A855F7'), lineWidth: lw });
      break;
    }

    // Volatility & Strength
    case 'atr': {
      const len = num('length', 14);
      label = `ATR(${len})`;
      series.push({ name: label, type: 'line', values: calcATR(bars, len), color: c(0, '#F97316'), lineWidth: lw });
      break;
    }
    case 'adx': {
      const len = num('length', 14);
      const tr = calcTrueRange(bars);
      const plusDM = new Float64Array(n);
      const minusDM = new Float64Array(n);
      for (let i = 1; i < n; i++) {
        const up = highs[i] - highs[i - 1];
        const dn = lows[i - 1] - lows[i];
        plusDM[i] = up > dn && up > 0 ? up : 0;
        minusDM[i] = dn > up && dn > 0 ? dn : 0;
      }
      const smTR = calcRMA(tr, len);
      const smP = calcRMA(plusDM, len);
      const smM = calcRMA(minusDM, len);
      const pDI = new Float64Array(n).fill(NaN);
      const mDI = new Float64Array(n).fill(NaN);
      const dx = new Float64Array(n).fill(NaN);
      for (let i = 0; i < n; i++) {
        if (smTR[i] > 0) {
          pDI[i] = (smP[i] / smTR[i]) * 100;
          mDI[i] = (smM[i] / smTR[i]) * 100;
          const sum = pDI[i] + mDI[i];
          dx[i] = sum > 0 ? (Math.abs(pDI[i] - mDI[i]) / sum) * 100 : 0;
        }
      }
      const adx = calcRMA(dx, len);
      label = `ADX(${len})`;
      series.push({ name: 'ADX', type: 'line', values: adx, color: c(0, '#EAB308'), lineWidth: lw + 0.25 });
      series.push({ name: '+DI', type: 'line', values: pDI, color: c(1, '#0ECB81'), lineWidth: 1.1 });
      series.push({ name: '-DI', type: 'line', values: mDI, color: c(2, '#F6465D'), lineWidth: 1.1 });
      break;
    }
    case 'bbw': {
      const len = num('length', 20);
      const mult = num('mult', 2);
      const basis = calcSMA(closes, len);
      const sd = calcStdev(closes, len, basis);
      const out = new Float64Array(n).fill(NaN);
      for (let i = 0; i < n; i++) {
        out[i] = basis[i] > 0 ? ((2 * mult * sd[i]) / basis[i]) * 100 : NaN;
      }
      label = `BBW(${len})`;
      series.push({ name: label, type: 'line', values: out, color: c(0, '#3B82F6'), lineWidth: lw });
      break;
    }
    case 'bbp': {
      const len = num('length', 20);
      const mult = num('mult', 2);
      const basis = calcSMA(closes, len);
      const sd = calcStdev(closes, len, basis);
      const out = new Float64Array(n).fill(NaN);
      for (let i = 0; i < n; i++) {
        const span = 2 * mult * sd[i];
        out[i] = span > 0 ? (closes[i] - (basis[i] - mult * sd[i])) / span : NaN;
      }
      label = `%B(${len})`;
      series.push({ name: label, type: 'line', values: out, color: c(0, '#8B5CF6'), lineWidth: lw });
      break;
    }
    case 'hvol': {
      const len = Math.max(3, Math.round(num('length', 20)));
      const logRet = new Float64Array(n).fill(NaN);
      const deltas: number[] = [];
      for (let i = 1; i < n; i++) {
        logRet[i] = closes[i - 1] > 0 ? Math.log(closes[i] / closes[i - 1]) : 0;
        const dt = bars[i].time - bars[i - 1].time;
        if (dt > 0 && i >= n - 60) deltas.push(dt);
      }
      deltas.sort((a, b) => a - b);
      const medianStep = deltas.length > 0 ? deltas[Math.floor(deltas.length / 2)] : 86400;
      const barsPerYear = medianStep >= 86400
        ? Math.max(12, Math.round((252 * 86400) / medianStep))
        : Math.max(252, Math.round((252 * 86400) / Math.max(60, medianStep)));
      const sd = calcStdev(logRet, len);
      const out = new Float64Array(n).fill(NaN);
      const annualFactor = Math.sqrt(barsPerYear) * 100;
      for (let i = 0; i < n; i++) out[i] = sd[i] * annualFactor;
      label = `HVol(${len})`;
      series.push({ name: label, type: 'line', values: out, color: c(0, '#EC4899'), lineWidth: lw });
      break;
    }
    case 'chaikin_vol': {
      const eLen = num('emaLen', 10);
      const rLen = Math.max(1, Math.round(num('rocLen', 10)));
      const hl = new Float64Array(n);
      for (let i = 0; i < n; i++) hl[i] = highs[i] - lows[i];
      const emaHL = calcEMA(hl, eLen);
      const out = new Float64Array(n).fill(NaN);
      for (let i = rLen; i < n; i++) {
        if (emaHL[i - rLen] > 0) out[i] = ((emaHL[i] - emaHL[i - rLen]) / emaHL[i - rLen]) * 100;
      }
      label = `CV(${eLen},${rLen})`;
      series.push({ name: label, type: 'line', values: out, color: c(0, '#06B6D4'), lineWidth: lw });
      break;
    }

    // Volume & Order Flow
    case 'obv': {
      const maLen = num('maLen', 20);
      const obv = new Float64Array(n);
      for (let i = 1; i < n; i++) {
        if (closes[i] > closes[i - 1]) obv[i] = obv[i - 1] + bars[i].volume;
        else if (closes[i] < closes[i - 1]) obv[i] = obv[i - 1] - bars[i].volume;
        else obv[i] = obv[i - 1];
      }
      const sig = calcSMA(obv, maLen);
      label = 'OBV';
      series.push({ name: 'OBV', type: 'line', values: obv, color: c(0, '#3B82F6'), lineWidth: lw });
      series.push({ name: `SMA(${maLen})`, type: 'line', values: sig, color: c(1, '#F59E0B'), lineWidth: 1 });
      break;
    }
    case 'cmf': {
      const len = Math.max(2, Math.round(num('length', 20)));
      const mfv = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        const hl = highs[i] - lows[i];
        const mfm = hl > 0 ? ((closes[i] - lows[i]) - (highs[i] - closes[i])) / hl : 0;
        mfv[i] = mfm * bars[i].volume;
      }
      const out = new Float64Array(n).fill(NaN);
      let sumMFV = 0;
      let sumVol = 0;
      for (let i = 0; i < n; i++) {
        sumMFV += mfv[i];
        sumVol += bars[i].volume;
        if (i >= len) {
          sumMFV -= mfv[i - len];
          sumVol -= bars[i - len].volume;
        }
        if (i >= len - 1 && sumVol > 0) out[i] = sumMFV / sumVol;
      }
      label = `CMF(${len})`;
      series.push({ name: label, type: 'histogram', values: out, color: c(0, '#0ECB81'), secondaryColor: '#F6465D' });
      break;
    }
    case 'mfi': {
      const len = Math.max(2, Math.round(num('length', 14)));
      const pos = new Float64Array(n);
      const neg = new Float64Array(n);
      for (let i = 1; i < n; i++) {
        const rawMF = hlc3[i] * bars[i].volume;
        if (hlc3[i] > hlc3[i - 1]) pos[i] = rawMF;
        else if (hlc3[i] < hlc3[i - 1]) neg[i] = rawMF;
      }
      const out = new Float64Array(n).fill(NaN);
      for (let i = len; i < n; i++) {
        let pSum = 0;
        let nSum = 0;
        for (let j = 0; j < len; j++) {
          pSum += pos[i - j];
          nSum += neg[i - j];
        }
        if (pSum === 0 && nSum === 0) out[i] = NaN;
        else out[i] = nSum === 0 ? 100 : 100 - 100 / (1 + pSum / nSum);
      }
      label = `MFI(${len})`;
      series.push({ name: label, type: 'line', values: out, color: c(0, '#14B8A6'), lineWidth: lw });
      break;
    }
    case 'adl': {
      const out = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        const hl = highs[i] - lows[i];
        const mfm = hl > 0 ? ((closes[i] - lows[i]) - (highs[i] - closes[i])) / hl : 0;
        out[i] = (i > 0 ? out[i - 1] : 0) + mfm * bars[i].volume;
      }
      label = 'A/D';
      series.push({ name: label, type: 'line', values: out, color: c(0, '#8B5CF6'), lineWidth: lw });
      break;
    }
    case 'eom': {
      const len = num('length', 14);
      const raw = new Float64Array(n).fill(NaN);
      for (let i = 1; i < n; i++) {
        const dm = (highs[i] + lows[i]) * 0.5 - (highs[i - 1] + lows[i - 1]) * 0.5;
        const br = bars[i].volume / 1e6 / Math.max(1e-6, highs[i] - lows[i]);
        raw[i] = br !== 0 ? dm / br : 0;
      }
      label = `EOM(${len})`;
      series.push({ name: label, type: 'line', values: calcSMA(raw, len), color: c(0, '#F59E0B'), lineWidth: lw });
      break;
    }

    // Extended Institutional Suite (+16)
    case 'zlema': {
      const len = Math.max(3, Math.round(num('length', 21)));
      const lag = Math.floor((len - 1) / 2);
      const deLagged = new Float64Array(n).fill(NaN);
      for (let i = lag; i < n; i++) deLagged[i] = closes[i] + (closes[i] - closes[i - lag]);
      label = `ZLEMA(${len})`;
      series.push({ name: label, type: 'line', values: calcEMA(deLagged, len), color: c(0, '#22D3EE'), lineWidth: lw });
      break;
    }
    case 'lsma': {
      const len = Math.max(3, Math.round(num('length', 25)));
      const out = new Float64Array(n).fill(NaN);
      const sumX = (len * (len - 1)) / 2;
      const sumX2 = ((len - 1) * len * (2 * len - 1)) / 6;
      const denom = len * sumX2 - sumX * sumX;
      for (let i = len - 1; i < n; i++) {
        let sumY = 0;
        let sumXY = 0;
        for (let j = 0; j < len; j++) {
          const y = closes[i - len + 1 + j];
          sumY += y;
          sumXY += j * y;
        }
        const slope = (len * sumXY - sumX * sumY) / denom;
        const intercept = (sumY - slope * sumX) / len;
        out[i] = intercept + slope * (len - 1);
      }
      label = `LSMA(${len})`;
      series.push({ name: label, type: 'line', values: out, color: c(0, '#FB7185'), lineWidth: lw });
      break;
    }
    case 'tma': {
      const len = Math.max(4, Math.round(num('length', 20)));
      const half = Math.max(2, Math.ceil((len + 1) / 2));
      label = `TMA(${len})`;
      series.push({ name: label, type: 'line', values: calcSMA(calcSMA(closes, half), half), color: c(0, '#34D399'), lineWidth: lw });
      break;
    }
    case 'vidya': {
      const len = Math.max(4, Math.round(num('length', 14)));
      const sc = 2 / (len + 1);
      const out = new Float64Array(n).fill(NaN);
      if (n > len) {
        out[len] = closes[len];
        for (let i = len + 1; i < n; i++) {
          let up = 0;
          let dn = 0;
          for (let j = 0; j < len; j++) {
            const d = closes[i - j] - closes[i - j - 1];
            if (d > 0) up += d;
            else dn -= d;
          }
          const cmoAbs = up + dn > 0 ? Math.abs(up - dn) / (up + dn) : 0;
          out[i] = sc * cmoAbs * closes[i] + (1 - sc * cmoAbs) * out[i - 1];
        }
      }
      label = `VIDYA(${len})`;
      series.push({ name: label, type: 'line', values: out, color: c(0, '#818CF8'), lineWidth: lw });
      break;
    }
    case 'chandelier': {
      const len = Math.max(5, Math.round(num('length', 22)));
      const mult = num('mult', 3);
      const hh = highest(highs, len);
      const ll = lowest(lows, len);
      const atr = calcATR(bars, len);
      const longExit = new Float64Array(n).fill(NaN);
      const shortExit = new Float64Array(n).fill(NaN);
      for (let i = 0; i < n; i++) {
        longExit[i] = hh[i] - mult * atr[i];
        shortExit[i] = ll[i] + mult * atr[i];
      }
      label = `Chandelier(${len},${mult})`;
      series.push({ name: 'Long Stop', type: 'line', values: longExit, color: c(0, '#0ECB81'), lineWidth: lw });
      series.push({ name: 'Short Stop', type: 'line', values: shortExit, color: c(1, '#F6465D'), lineWidth: lw });
      break;
    }
    case 'ema_ribbon': {
      const base = Math.max(3, Math.round(num('base', 8)));
      const steps = [base, Math.round(base * 1.62), Math.round(base * 2.62), Math.round(base * 4.24), Math.round(base * 6.85)];
      label = `Ribbon(${steps.join('/')})`;
      steps.forEach((st, idx) => {
        series.push({
          name: `EMA ${st}`,
          type: 'line',
          values: calcEMA(closes, st),
          color: c(idx, '#3B82F6'),
          lineWidth: 1.25,
        });
      });
      break;
    }
    case 'price_channel': {
      const len = num('length', 30);
      const up = highest(highs, len);
      const dn = lowest(lows, len);
      const mid = new Float64Array(n).fill(NaN);
      for (let i = 0; i < n; i++) mid[i] = (up[i] + dn[i]) * 0.5;
      label = `PCh(${len})`;
      series.push({ name: 'Upper', type: 'line', values: up, color: c(0, '#38BDF8'), lineWidth: lw, fillToSeriesIndex: 2, fillColor: 'rgba(56,189,248,0.06)' });
      series.push({ name: 'Mid', type: 'line', values: mid, color: c(1, '#94A3B8'), lineWidth: 1, dashed: true });
      series.push({ name: 'Lower', type: 'line', values: dn, color: c(2, '#38BDF8'), lineWidth: lw });
      break;
    }
    case 'ppo': {
      const fast = num('fast', 12);
      const slow = num('slow', 26);
      const sigLen = num('signal', 9);
      const ef = calcEMA(closes, fast);
      const es = calcEMA(closes, slow);
      const ppo = new Float64Array(n).fill(NaN);
      for (let i = 0; i < n; i++) ppo[i] = es[i] > 0 ? ((ef[i] - es[i]) / es[i]) * 100 : NaN;
      const sig = calcEMA(ppo, sigLen);
      const hist = new Float64Array(n).fill(NaN);
      for (let i = 0; i < n; i++) hist[i] = ppo[i] - sig[i];
      label = `PPO(${fast},${slow},${sigLen})`;
      series.push({ name: 'Hist', type: 'histogram', values: hist, color: c(2, '#0ECB81'), secondaryColor: c(3, '#F6465D') });
      series.push({ name: 'PPO', type: 'line', values: ppo, color: c(0, '#3B82F6'), lineWidth: lw });
      series.push({ name: 'Signal', type: 'line', values: sig, color: c(1, '#F97316'), lineWidth: 1.2 });
      break;
    }
    case 'aroon': {
      const len = Math.max(3, Math.round(num('length', 14)));
      const up = new Float64Array(n).fill(NaN);
      const dn = new Float64Array(n).fill(NaN);
      for (let i = len; i < n; i++) {
        let hiIdx = 0;
        let loIdx = 0;
        let hiVal = -Infinity;
        let loVal = Infinity;
        for (let j = 0; j <= len; j++) {
          if (highs[i - j] > hiVal) {
            hiVal = highs[i - j];
            hiIdx = j;
          }
          if (lows[i - j] < loVal) {
            loVal = lows[i - j];
            loIdx = j;
          }
        }
        up[i] = ((len - hiIdx) / len) * 100;
        dn[i] = ((len - loIdx) / len) * 100;
      }
      label = `Aroon(${len})`;
      series.push({ name: 'Up', type: 'line', values: up, color: c(0, '#0ECB81'), lineWidth: lw });
      series.push({ name: 'Down', type: 'line', values: dn, color: c(1, '#F6465D'), lineWidth: lw });
      break;
    }
    case 'kst': {
      const sigLen = num('signal', 9);
      const roc = (len: number) => {
        const arr = new Float64Array(n).fill(NaN);
        for (let i = len; i < n; i++) {
          arr[i] = closes[i - len] !== 0 ? ((closes[i] - closes[i - len]) / closes[i - len]) * 100 : 0;
        }
        return arr;
      };
      const r1 = calcSMA(roc(10), 10);
      const r2 = calcSMA(roc(15), 10);
      const r3 = calcSMA(roc(20), 10);
      const r4 = calcSMA(roc(30), 15);
      const kst = new Float64Array(n).fill(NaN);
      for (let i = 0; i < n; i++) kst[i] = r1[i] + 2 * r2[i] + 3 * r3[i] + 4 * r4[i];
      const sig = calcSMA(kst, sigLen);
      label = `KST(${sigLen})`;
      series.push({ name: 'KST', type: 'line', values: kst, color: c(0, '#06B6D4'), lineWidth: lw });
      series.push({ name: 'Signal', type: 'line', values: sig, color: c(1, '#F59E0B'), lineWidth: 1.2 });
      break;
    }
    case 'coppock': {
      const wmaLen = num('wmaLen', 10);
      const lRoc = Math.max(2, Math.round(num('longRoc', 14)));
      const sRoc = Math.max(2, Math.round(num('shortRoc', 11)));
      const sumRoc = new Float64Array(n).fill(NaN);
      for (let i = Math.max(lRoc, sRoc); i < n; i++) {
        const a = closes[i - lRoc] !== 0 ? ((closes[i] - closes[i - lRoc]) / closes[i - lRoc]) * 100 : 0;
        const b = closes[i - sRoc] !== 0 ? ((closes[i] - closes[i - sRoc]) / closes[i - sRoc]) * 100 : 0;
        sumRoc[i] = a + b;
      }
      label = `Coppock(${wmaLen})`;
      series.push({ name: label, type: 'line', values: calcWMA(sumRoc, wmaLen), color: c(0, '#10B981'), lineWidth: lw });
      break;
    }
    case 'natr': {
      const len = num('length', 14);
      const atr = calcATR(bars, len);
      const out = new Float64Array(n).fill(NaN);
      for (let i = 0; i < n; i++) out[i] = closes[i] > 0 ? (atr[i] / closes[i]) * 100 : NaN;
      label = `NATR(${len})`;
      series.push({ name: label, type: 'line', values: out, color: c(0, '#FB923C'), lineWidth: lw });
      break;
    }
    case 'mass_index': {
      const emaLen = num('emaLen', 9);
      const sumLen = Math.max(5, Math.round(num('sumLen', 25)));
      const hl = new Float64Array(n);
      for (let i = 0; i < n; i++) hl[i] = highs[i] - lows[i];
      const e1 = calcEMA(hl, emaLen);
      const e2 = calcEMA(e1, emaLen);
      const ratio = new Float64Array(n).fill(NaN);
      for (let i = 0; i < n; i++) ratio[i] = e2[i] > 0 ? e1[i] / e2[i] : NaN;
      const out = new Float64Array(n).fill(NaN);
      for (let i = sumLen - 1; i < n; i++) {
        let s = 0;
        let ok = true;
        for (let j = 0; j < sumLen; j++) {
          if (Number.isNaN(ratio[i - j])) {
            ok = false;
            break;
          }
          s += ratio[i - j];
        }
        if (ok) out[i] = s;
      }
      label = `MassIdx(${emaLen},${sumLen})`;
      series.push({ name: label, type: 'line', values: out, color: c(0, '#A855F7'), lineWidth: lw });
      break;
    }
    case 'rvi': {
      const len = num('length', 14);
      const sd = calcStdev(closes, 10);
      const up = new Float64Array(n);
      const dn = new Float64Array(n);
      for (let i = 1; i < n; i++) {
        if (!Number.isNaN(sd[i])) {
          if (closes[i] >= closes[i - 1]) up[i] = sd[i];
          else dn[i] = sd[i];
        }
      }
      const smUp = calcRMA(up, len);
      const smDn = calcRMA(dn, len);
      const out = new Float64Array(n).fill(NaN);
      for (let i = 0; i < n; i++) {
        const denom = smUp[i] + smDn[i];
        out[i] = denom > 0 ? (100 * smUp[i]) / denom : NaN;
      }
      label = `RVI(${len})`;
      series.push({ name: label, type: 'line', values: out, color: c(0, '#38BDF8'), lineWidth: lw });
      break;
    }
    case 'klinger': {
      const fast = num('fast', 34);
      const slow = num('slow', 55);
      const sigLen = num('signal', 13);
      const vf = new Float64Array(n);
      let prevTrend = 1;
      let prevDm = n > 0 ? Math.max(1e-9, highs[0] - lows[0]) : 1;
      let cm = prevDm;
      for (let i = 1; i < n; i++) {
        const trend = hlc3[i] > hlc3[i - 1] ? 1 : hlc3[i] < hlc3[i - 1] ? -1 : prevTrend;
        const dm = Math.max(1e-9, highs[i] - lows[i]);
        cm = trend === prevTrend ? cm + dm : prevDm + dm;
        const temp = cm > 0 ? Math.abs(2 * (dm / cm - 1)) : 0;
        vf[i] = bars[i].volume * temp * trend * 100;
        prevTrend = trend;
        prevDm = dm;
      }
      const ef = calcEMA(vf, fast);
      const es = calcEMA(vf, slow);
      const kvo = new Float64Array(n).fill(NaN);
      for (let i = 0; i < n; i++) kvo[i] = ef[i] - es[i];
      const sig = calcEMA(kvo, sigLen);
      label = `KVO(${fast},${slow})`;
      series.push({ name: 'KVO', type: 'line', values: kvo, color: c(0, '#3B82F6'), lineWidth: lw });
      series.push({ name: 'Signal', type: 'line', values: sig, color: c(1, '#F59E0B'), lineWidth: 1.2 });
      break;
    }
    case 'vroc': {
      const len = Math.max(2, Math.round(num('length', 14)));
      const out = new Float64Array(n).fill(NaN);
      for (let i = len; i < n; i++) {
        const prevV = bars[i - len].volume;
        out[i] = prevV > 0 ? ((bars[i].volume - prevV) / prevV) * 100 : 0;
      }
      label = `VROC(${len})`;
      series.push({ name: label, type: 'histogram', values: out, color: c(0, '#0ECB81'), secondaryColor: c(1, '#F6465D') });
      break;
    }
  }

  return {
    instanceId: inst.instanceId,
    definitionId: def.id,
    label,
    overlay: def.overlay,
    series,
    referenceLines: def.referenceLines,
  };
}
