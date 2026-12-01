import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: '1mb' }));

// ── Strict Provider Allowlists (Zero SSRF / Arbitrary URL Risk) ──────────────
const BINANCE_SYMBOLS = new Set([
  // Majors (20)
  'BTCUSDT',
  'ETHUSDT',
  'BNBUSDT',
  'SOLUSDT',
  'XRPUSDT',
  'ADAUSDT',
  'DOGEUSDT',
  'AVAXUSDT',
  'DOTUSDT',
  'LINKUSDT',
  'LTCUSDT',
  'TRXUSDT',
  'BCHUSDT',
  'ATOMUSDT',
  'NEARUSDT',
  'UNIUSDT',
  'APTUSDT',
  'SUIUSDT',
  'TONUSDT',
  'SHIBUSDT',
  // Large Alts (20)
  'AAVEUSDT',
  'FILUSDT',
  'ICPUSDT',
  'INJUSDT',
  'OPUSDT',
  'ARBUSDT',
  'SEIUSDT',
  'TIAUSDT',
  'WLDUSDT',
  'PEPEUSDT',
  'FETUSDT',
  'RENDERUSDT',
  'IMXUSDT',
  'GRTUSDT',
  'SANDUSDT',
  'MANAUSDT',
  'AXSUSDT',
  'ETCUSDT',
  'XLMUSDT',
  'ALGOUSDT',
]);

const YAHOO_SYMBOL_MAP: Record<string, string> = {
  // Forex (36 pairs — uses existing 60m -> 1D FX daily aggregation)
  EURUSD: 'EURUSD=X',
  GBPUSD: 'GBPUSD=X',
  USDJPY: 'USDJPY=X',
  USDCHF: 'USDCHF=X',
  AUDUSD: 'AUDUSD=X',
  NZDUSD: 'NZDUSD=X',
  USDCAD: 'USDCAD=X',
  EURGBP: 'EURGBP=X',
  EURJPY: 'EURJPY=X',
  GBPJPY: 'GBPJPY=X',
  AUDJPY: 'AUDJPY=X',
  CADJPY: 'CADJPY=X',
  CHFJPY: 'CHFJPY=X',
  NZDJPY: 'NZDJPY=X',
  EURAUD: 'EURAUD=X',
  EURCAD: 'EURCAD=X',
  EURCHF: 'EURCHF=X',
  EURNZD: 'EURNZD=X',
  GBPAUD: 'GBPAUD=X',
  GBPCAD: 'GBPCAD=X',
  GBPCHF: 'GBPCHF=X',
  GBPNZD: 'GBPNZD=X',
  AUDCAD: 'AUDCAD=X',
  AUDCHF: 'AUDCHF=X',
  AUDNZD: 'AUDNZD=X',
  CADCHF: 'CADCHF=X',
  NZDCAD: 'NZDCAD=X',
  NZDCHF: 'NZDCHF=X',
  USDSEK: 'USDSEK=X',
  USDNOK: 'USDNOK=X',
  USDDKK: 'USDDKK=X',
  USDSGD: 'USDSGD=X',
  USDHKD: 'USDHKD=X',
  USDMXN: 'USDMXN=X',
  USDZAR: 'USDZAR=X',
  USDTRY: 'USDTRY=X',
  // Metals (2)
  XAUUSD: 'GC=F',
  XAGUSD: 'SI=F',
  // Indices (7 — US indices use 24/5 CME E-Mini Futures so candles stream live outside cash hours)
  DXY: 'DX-Y.NYB',
  US30: 'YM=F',
  US100: 'NQ=F',
  US500: 'ES=F',
  DE40: '^GDAXI',
  UK100: '^FTSE',
  JP225: 'NKD=F',
};

const BINANCE_INTERVAL_MAP: Record<string, string> = {
  '1m': '1m',
  '5m': '5m',
  '15m': '15m',
  '30m': '30m',
  '1h': '1h',
  '4h': '4h',
  '1D': '1d',
  '1W': '1w',
};

const YAHOO_INTERVAL_CONFIG: Record<string, { interval: string; range: string }> = {
  '1m': { interval: '1m', range: '5d' },
  '5m': { interval: '5m', range: '1mo' },
  '15m': { interval: '15m', range: '1mo' },
  '30m': { interval: '30m', range: '1mo' },
  '1h': { interval: '60m', range: '6mo' },
  '4h': { interval: '60m', range: '1y' }, // Aggregated to exact 4h bars server-side
  '1D': { interval: '1d', range: '5y' },
  '1W': { interval: '1wk', range: 'max' },
};

const INTRADAY_BUCKET_SECONDS: Record<string, number> = {
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '30m': 1800,
  '1h': 3600,
};

interface BarRecord {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  buyVolume?: number;
}

interface QuoteRecord {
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

// Short TTL server caches to keep upstream APIs fast and respectful
const quoteCache: { data: Record<string, QuoteRecord>; fetchedAt: number } = {
  data: {},
  fetchedAt: 0,
};
let quotesInFlight: Promise<Record<string, QuoteRecord>> | null = null;

// 5-minute cache for real Binance 1h RSI(14) values so Screener & Watchlist show genuine RSI for all 40 crypto pairs
const binanceRsiCache: { values: Record<string, number>; fetchedAt: number } = {
  values: {},
  fetchedAt: 0,
};
let binanceRsiInFlight: Promise<void> | null = null;

// 5-minute cache for real financial RSS headlines
interface MarketNewsItem {
  id: string;
  title: string;
  source: string;
  url: string;
  publishedAt: number;
  symbols: string[];
  category: 'Crypto' | 'Forex' | 'Metals' | 'Indices' | 'Macro';
}
const newsCache: { items: MarketNewsItem[]; fetchedAt: number; live: boolean } = {
  items: [],
  fetchedAt: 0,
  live: false,
};

// Bounded in-memory snapshot store for shareable chart layout URLs
const snapshots = new Map<string, { payload: unknown; createdAt: number }>();
const MAX_SNAPSHOTS = 200;

// Simple sliding-window per-IP rate limiter for mutating / outbound proxy endpoints
const rateBuckets = new Map<string, number[]>();
function checkRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const prev = rateBuckets.get(key) ?? [];
  const recent = prev.filter((ts) => now - ts < windowMs);
  if (recent.length >= maxRequests) {
    rateBuckets.set(key, recent);
    return false;
  }
  recent.push(now);
  rateBuckets.set(key, recent);
  if (rateBuckets.size > 500) {
    for (const [k, v] of rateBuckets.entries()) {
      if (v.length === 0 || now - v[v.length - 1] > windowMs) rateBuckets.delete(k);
    }
  }
  return true;
}

function isPrivateOrReservedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const norm = ip.toLowerCase();
    if (norm === '::1' || norm === '::') return true;
    if (norm.startsWith('fc') || norm.startsWith('fd')) return true;
    if (norm.startsWith('fe8') || norm.startsWith('fe9') || norm.startsWith('fea') || norm.startsWith('feb')) return true;
    if (norm.startsWith('::ffff:')) {
      return isPrivateOrReservedIp(norm.slice(7));
    }
    return false;
  }
  return true;
}

const VALID_LAYOUT_MODES = new Set(['1', '2v', '2h', '4']);
const VALID_SERIES_TYPES = new Set(['candles', 'hollow', 'heikinAshi', 'bar', 'line', 'area', 'baseline', 'footprint']);
const ALL_ALLOWLISTED_SYMBOLS = new Set([...BINANCE_SYMBOLS, ...Object.keys(YAHOO_SYMBOL_MAP)]);

function sanitizeSnapshotPayload(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.charts) || obj.charts.length < 1 || obj.charts.length > 4) return null;

  const layoutMode =
    typeof obj.layoutMode === 'string' && VALID_LAYOUT_MODES.has(obj.layoutMode)
      ? obj.layoutMode
      : '1';

  const sanitizedCharts: Record<string, unknown>[] = [];
  for (let i = 0; i < obj.charts.length; i++) {
    const c = obj.charts[i];
    if (!c || typeof c !== 'object') return null;
    const rec = c as Record<string, unknown>;
    const sym = typeof rec.symbol === 'string' ? rec.symbol.toUpperCase() : '';
    const tf = typeof rec.timeframe === 'string' ? rec.timeframe : '';
    if (!ALL_ALLOWLISTED_SYMBOLS.has(sym) || !BINANCE_INTERVAL_MAP[tf]) return null;

    const seriesType =
      typeof rec.seriesType === 'string' && VALID_SERIES_TYPES.has(rec.seriesType)
        ? rec.seriesType
        : 'candles';

    const rawIndicators = Array.isArray(rec.indicators) ? rec.indicators.slice(0, 8) : [];
    const indicators = rawIndicators
      .filter((ind): ind is Record<string, unknown> => Boolean(ind && typeof ind === 'object'))
      .map((ind, idx) => ({
        instanceId: typeof ind.instanceId === 'string' ? ind.instanceId.slice(0, 64) : `ind_${idx}`,
        definitionId: typeof ind.definitionId === 'string' ? ind.definitionId.slice(0, 48) : 'ema',
        visible: typeof ind.visible === 'boolean' ? ind.visible : true,
        params: ind.params && typeof ind.params === 'object' ? ind.params : {},
        colors: Array.isArray(ind.colors)
          ? ind.colors.filter((col): col is string => typeof col === 'string').slice(0, 6)
          : ['#3B82F6'],
        lineWidth: typeof ind.lineWidth === 'number' && Number.isFinite(ind.lineWidth)
          ? Math.max(1, Math.min(5, ind.lineWidth))
          : 1.8,
        ...(typeof ind.paneHeight === 'number' && Number.isFinite(ind.paneHeight)
          ? { paneHeight: Math.max(60, Math.min(360, ind.paneHeight)) }
          : {}),
      }));

    const rawDrawings = Array.isArray(rec.drawings) ? rec.drawings.slice(0, 200) : [];
    const drawings = rawDrawings
      .filter((d): d is Record<string, unknown> => Boolean(d && typeof d === 'object' && Array.isArray((d as Record<string, unknown>).points)))
      .map((d, idx) => ({
        id: typeof d.id === 'string' ? d.id.slice(0, 64) : `drw_${idx}`,
        tool: typeof d.tool === 'string' ? d.tool.slice(0, 32) : 'trendline',
        points: (d.points as unknown[])
          .filter((pt): pt is Record<string, unknown> => Boolean(pt && typeof pt === 'object'))
          .slice(0, 500)
          .map((pt) => ({
            time: typeof pt.time === 'number' && Number.isFinite(pt.time) ? pt.time : 0,
            price: typeof pt.price === 'number' && Number.isFinite(pt.price) ? pt.price : 0,
          }))
          .filter((pt) => pt.time > 0 && pt.price > 0),
        color: typeof d.color === 'string' ? d.color.slice(0, 32) : '#3B82F6',
        ...(typeof d.fillColor === 'string' ? { fillColor: d.fillColor.slice(0, 40) } : {}),
        lineWidth: typeof d.lineWidth === 'number' && Number.isFinite(d.lineWidth)
          ? Math.max(1, Math.min(6, d.lineWidth))
          : 2,
        lineStyle: d.lineStyle === 'dashed' || d.lineStyle === 'dotted' ? d.lineStyle : 'solid',
        ...(typeof d.text === 'string' ? { text: d.text.slice(0, 240) } : {}),
        locked: Boolean(d.locked),
        visible: d.visible !== false,
      }))
      .filter((d) => d.points.length > 0);

    sanitizedCharts.push({
      id: typeof rec.id === 'string' ? rec.id.slice(0, 40) : `pane-${i + 1}`,
      symbol: sym,
      timeframe: tf,
      seriesType,
      showVolume: rec.showVolume !== false,
      showVolumeProfile: Boolean(rec.showVolumeProfile),
      showGrid: rec.showGrid !== false,
      logScale: Boolean(rec.logScale),
      autoScale: rec.autoScale !== false,
      indicators,
      drawings,
    });
  }

  const rawLink = obj.linkSettings && typeof obj.linkSettings === 'object'
    ? (obj.linkSettings as Record<string, unknown>)
    : {};

  return {
    layoutMode,
    charts: sanitizedCharts,
    linkSettings: {
      syncSymbol: Boolean(rawLink.syncSymbol),
      syncTimeframe: Boolean(rawLink.syncTimeframe),
      syncCrosshair: rawLink.syncCrosshair !== false,
      syncTime: Boolean(rawLink.syncTime),
    },
    ...(obj.theme === 'dark' || obj.theme === 'light' || obj.theme === 'high-contrast'
      ? { theme: obj.theme }
      : {}),
  };
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function calcQuickRsi14(closes: number[]): number | null {
  if (closes.length < 15) return null;
  let gains = 0;
  let losses = 0;
  for (let i = closes.length - 14; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff > 0) gains += diff;
    else losses -= diff;
  }
  if (losses === 0) return gains === 0 ? 50 : 100;
  const rs = gains / losses;
  return 100 - 100 / (1 + rs);
}

function isValidOHLCBar(b: BarRecord): boolean {
  return (
    Number.isFinite(b.time) &&
    b.time > 0 &&
    Number.isFinite(b.open) &&
    Number.isFinite(b.high) &&
    Number.isFinite(b.low) &&
    Number.isFinite(b.close) &&
    b.open > 0 &&
    b.high > 0 &&
    b.low > 0 &&
    b.close > 0 &&
    b.high >= Math.max(b.open, b.close) &&
    b.low <= Math.min(b.open, b.close) &&
    Number.isFinite(b.volume) &&
    b.volume >= 0
  );
}

function finalizeBars(bars: BarRecord[], preserveLastFlat = false): BarRecord[] {
  const valid = bars.filter(isValidOHLCBar);
  valid.sort((a, b) => a.time - b.time);
  const deduped: BarRecord[] = [];
  for (const bar of valid) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.time === bar.time) {
      deduped[deduped.length - 1] = bar;
    } else {
      deduped.push(bar);
    }
  }
  // Drop flat zero-range quote bars in history when the previous real bar has a non-zero range,
  // while optionally preserving the brand-new live forming tip candle before its 2nd tick arrives.
  const cleaned: BarRecord[] = [];
  for (let i = 0; i < deduped.length; i++) {
    const bar = deduped[i];
    const prev = cleaned[cleaned.length - 1];
    const isLast = i === deduped.length - 1;
    if (!(preserveLastFlat && isLast) && bar.high === bar.low && prev && prev.high > prev.low) {
      continue;
    }
    cleaned.push(bar);
  }
  return cleaned;
}

async function fetchBinanceKlines(symbol: string, interval: string, limit: number, endTimeMs?: number): Promise<BarRecord[]> {
  const endpoints = [
    'https://data-api.binance.vision/api/v3/klines',
    'https://api.binance.com/api/v3/klines',
  ];
  const qs = new URLSearchParams({
    symbol,
    interval,
    limit: String(limit),
  });
  if (endTimeMs && Number.isFinite(endTimeMs) && endTimeMs > 0) {
    qs.set('endTime', String(Math.floor(endTimeMs)));
  }

  let lastError: Error | null = null;
  for (const base of endpoints) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5500);
      const res = await fetch(`${base}?${qs.toString()}`, { signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) continue;
      const raw = (await res.json()) as unknown[][];
      if (!Array.isArray(raw)) continue;
      const mapped: BarRecord[] = raw.map((row) => ({
        time: Math.floor(Number(row[0]) / 1000),
        open: parseFloat(String(row[1])),
        high: parseFloat(String(row[2])),
        low: parseFloat(String(row[3])),
        close: parseFloat(String(row[4])),
        volume: parseFloat(String(row[5])),
        buyVolume: parseFloat(String(row[9] ?? 0)),
      }));
      return finalizeBars(mapped);
    } catch (err) {
      lastError = err instanceof Error ? err : new Error('Binance fetch failed');
    }
  }
  throw lastError ?? new Error('Binance upstream unavailable');
}

function aggregateBarsToInterval(bars: BarRecord[], stepSec: number, preserveLastFlat = false): BarRecord[] {
  const sorted = bars.filter(isValidOHLCBar).sort((a, b) => a.time - b.time);
  const out: BarRecord[] = [];
  for (const b of sorted) {
    const bucket = Math.floor(b.time / stepSec) * stepSec;
    const prev = out[out.length - 1];
    if (prev && prev.time === bucket) {
      prev.high = Math.max(prev.high, b.high);
      prev.low = Math.min(prev.low, b.low);
      prev.close = b.close;
      prev.volume += b.volume;
    } else {
      out.push({
        time: bucket,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
        volume: b.volume,
      });
    }
  }
  return finalizeBars(out, preserveLastFlat);
}

function aggregateBarsTo4h(hourly: BarRecord[], preserveLastFlat = false): BarRecord[] {
  return aggregateBarsToInterval(hourly, 14400, preserveLastFlat);
}

/**
 * Aggregates real hourly FX & Metals bars into real daily candles using the 22:00 UTC (NY 5pm) rollover.
 * Avoids Yahoo Finance's upstream =X / futures 1d bugs (flat bars or open ~= close),
 * and skips empty weekend days so Friday sits next to Monday with real timestamps.
 */
function aggregateBarsToFxDaily(hourly: BarRecord[], preserveLastFlat = false): BarRecord[] {
  const sorted = hourly.filter(isValidOHLCBar).sort((a, b) => a.time - b.time);
  const out: BarRecord[] = [];
  for (const b of sorted) {
    const dayBucket = Math.floor((b.time + 7200) / 86400) * 86400;
    const dow = new Date(dayBucket * 1000).getUTCDay();
    if (dow === 0 || dow === 6) continue;
    const prev = out[out.length - 1];
    if (prev && prev.time === dayBucket) {
      prev.high = Math.max(prev.high, b.high);
      prev.low = Math.min(prev.low, b.low);
      prev.close = b.close;
      prev.volume += b.volume;
    } else {
      out.push({
        time: dayBucket,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
        volume: b.volume,
      });
    }
  }
  return finalizeBars(out, preserveLastFlat);
}

interface FeedClockMeta {
  feedDelaySec: number;
  marketOpen: boolean;
  regularMarketTime: number;
}

async function fetchYahooBars(
  yahooSymbol: string,
  timeframe: string,
  endTimeSec?: number,
  limitHint?: number,
  latestOnly = false
): Promise<{ bars: BarRecord[]; meta: FeedClockMeta }> {
  const cfg = YAHOO_INTERVAL_CONFIG[timeframe];
  if (!cfg) throw new Error('Unsupported Yahoo timeframe');

  const isFxOrMetalDaily =
    (yahooSymbol.endsWith('=X') || yahooSymbol === 'GC=F' || yahooSymbol === 'SI=F') &&
    timeframe === '1D';

  // For live tip polling (latest=1), use finer sub-bar intervals so a newly opened candle
  // immediately has real multi-bar O/H/L/C range and ticks live every poll
  let effectiveInterval = isFxOrMetalDaily ? '60m' : cfg.interval;
  if (latestOnly && !endTimeSec) {
    if (timeframe === '1m' || timeframe === '5m' || timeframe === '15m' || timeframe === '30m' || timeframe === '1h') {
      effectiveInterval = '1m';
    } else if (timeframe === '4h') {
      effectiveInterval = '5m';
    } else if (isFxOrMetalDaily) {
      effectiveInterval = '15m';
    }
  }

  const params = new URLSearchParams({
    interval: effectiveInterval,
    includePrePost: 'false',
  });

  if (endTimeSec && Number.isFinite(endTimeSec) && endTimeSec > 0) {
    // Yahoo 60m history spans ~730 days; stop paging beyond that for FX/Metals daily
    if (isFxOrMetalDaily) {
      const oldestHourlySec = Math.floor(Date.now() / 1000) - 725 * 86400;
      if (endTimeSec <= oldestHourlySec) {
        return { bars: [], meta: { feedDelaySec: 0, marketOpen: false, regularMarketTime: 0 } };
      }
      const period2 = Math.floor(endTimeSec);
      const period1 = Math.max(oldestHourlySec, period2 - 360 * 86400);
      params.set('period1', String(period1));
      params.set('period2', String(period2));
    } else {
      const windowDays =
        timeframe === '1m' ? 5 :
        timeframe === '5m' || timeframe === '15m' || timeframe === '30m' ? 28 :
        timeframe === '1h' || timeframe === '4h' ? 180 :
        timeframe === '1D' ? 1800 : 3650;
      const period2 = Math.floor(endTimeSec);
      const period1 = Math.max(0, period2 - windowDays * 86400);
      params.set('period1', String(period1));
      params.set('period2', String(period2));
    }
  } else if (latestOnly) {
    const tipRange =
      timeframe === '1m' || timeframe === '5m' || timeframe === '15m' || timeframe === '30m' || timeframe === '1h'
        ? '1d'
        : timeframe === '1W'
          ? '1mo'
          : '5d';
    params.set('range', tipRange);
    params.set('_', String(Date.now()));
  } else if (isFxOrMetalDaily) {
    params.set('range', limitHint && limitHint <= 20 ? '5d' : '2y');
    params.set('_', String(Date.now()));
  } else {
    params.set('range', cfg.range);
    params.set('_', String(Date.now()));
  }

  const host = latestOnly ? 'query2.finance.yahoo.com' : 'query1.finance.yahoo.com';
  const url = `https://${host}/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?${params.toString()}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7500);
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36',
      'Cache-Control': 'no-cache',
      Pragma: 'no-cache',
    },
    signal: controller.signal,
  });
  clearTimeout(timer);

  if (!res.ok) {
    throw new Error(`Yahoo Finance returned HTTP ${res.status}`);
  }

  const json = (await res.json()) as {
    chart?: {
      result?: Array<{
        meta?: {
          regularMarketPrice?: number;
          regularMarketTime?: number;
          currentTradingPeriod?: {
            regular?: { start?: number; end?: number };
          };
        };
        timestamp?: number[];
        indicators?: {
          quote?: Array<{
            open?: Array<number | null>;
            high?: Array<number | null>;
            low?: Array<number | null>;
            close?: Array<number | null>;
            volume?: Array<number | null>;
          }>;
        };
      }>;
    };
  };

  const result = json.chart?.result?.[0];
  const meta = result?.meta;
  const timestamps = result?.timestamp ?? [];
  const q = result?.indicators?.quote?.[0];

  const nowSec = Math.floor(Date.now() / 1000);
  const regTime =
    typeof meta?.regularMarketTime === 'number' &&
    Number.isFinite(meta.regularMarketTime) &&
    meta.regularMarketTime > 0
      ? meta.regularMarketTime
      : 0;
  const lagSec = regTime > 0 ? Math.max(0, nowSec - regTime) : Infinity;
  const regPeriod = meta?.currentTradingPeriod?.regular;
  const inSessionWindow =
    regPeriod && typeof regPeriod.start === 'number' && typeof regPeriod.end === 'number'
      ? regTime >= regPeriod.start - 120 && regTime <= regPeriod.end + 120
      : true;
  const marketOpen = regTime > 0 && lagSec <= 1500 && inSessionWindow;
  const feedDelaySec = !marketOpen
    ? 0
    : lagSec < 300
      ? 0
      : lagSec < 780
        ? 600
        : 900;
  const clockMeta: FeedClockMeta = { feedDelaySec, marketOpen, regularMarketTime: regTime };

  if (!q || timestamps.length === 0) return { bars: [], meta: clockMeta };

  const liveMetaPrice =
    typeof meta?.regularMarketPrice === 'number' &&
    Number.isFinite(meta.regularMarketPrice) &&
    meta.regularMarketPrice > 0
      ? meta.regularMarketPrice
      : null;

  const bars: BarRecord[] = [];
  for (let i = 0; i < timestamps.length; i++) {
    const t = timestamps[i];
    const o = q.open?.[i];
    let h = q.high?.[i];
    let l = q.low?.[i];
    let c = q.close?.[i];
    const v = q.volume?.[i] ?? 0;

    // Yahoo sometimes sends O/H/L with close: null on the live/latest session bar while regularMarketPrice holds close
    if (i === timestamps.length - 1 && (c === null || c === undefined) && liveMetaPrice !== null) {
      c = liveMetaPrice;
      if (typeof h === 'number' && Number.isFinite(h)) h = Math.max(h, c);
      if (typeof l === 'number' && Number.isFinite(l)) l = Math.min(l, c);
    }

    if (
      o === null || o === undefined ||
      h === null || h === undefined ||
      l === null || l === undefined ||
      c === null || c === undefined
    ) {
      continue;
    }
    const bar: BarRecord = {
      time: t,
      open: o,
      high: h,
      low: l,
      close: c,
      volume: typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0,
    };
    if (!isValidOHLCBar(bar)) continue;
    bars.push(bar);
  }

  const preserveLiveTip = !endTimeSec && marketOpen;
  const intradayStep = INTRADAY_BUCKET_SECONDS[timeframe];
  let aggregated: BarRecord[];
  if (timeframe === '4h') {
    aggregated = aggregateBarsTo4h(bars, preserveLiveTip);
  } else if (isFxOrMetalDaily) {
    aggregated = aggregateBarsToFxDaily(bars, preserveLiveTip);
  } else if (intradayStep) {
    aggregated = aggregateBarsToInterval(bars, intradayStep, preserveLiveTip);
  } else {
    aggregated = finalizeBars(bars, preserveLiveTip);
  }

  // Fold live regularMarketPrice into the active forming bar (or open the newly started real bar bucket)
  if (!endTimeSec && aggregated.length > 0 && liveMetaPrice !== null && regTime > 0) {
    const mp = liveMetaPrice;
    const mt = regTime;
    const last = aggregated[aggregated.length - 1];
    let mtBucket: number | null = null;
    let matchesLastBucket = false;
    if (intradayStep) {
      mtBucket = Math.floor(mt / intradayStep) * intradayStep;
      matchesLastBucket = mtBucket === last.time;
    } else if (timeframe === '4h') {
      mtBucket = Math.floor(mt / 14400) * 14400;
      matchesLastBucket = mtBucket === last.time;
    } else if (isFxOrMetalDaily) {
      mtBucket = Math.floor((mt + 7200) / 86400) * 86400;
      matchesLastBucket = mtBucket === last.time;
    } else if (timeframe === '1D') {
      matchesLastBucket = mt >= last.time && mt < last.time + 86400;
    } else if (timeframe === '1W') {
      matchesLastBucket = mt >= last.time && mt < last.time + 604800;
    }

    if (matchesLastBucket) {
      last.high = Math.max(last.high, mp);
      last.low = Math.min(last.low, mp);
      last.close = mp;
    } else if (marketOpen && mtBucket !== null && mtBucket > last.time && mp !== last.close) {
      aggregated.push({
        time: mtBucket,
        open: mp,
        high: mp,
        low: mp,
        close: mp,
        volume: 0,
      });
    }
  }

  return {
    bars: latestOnly ? aggregated.slice(-2) : aggregated,
    meta: clockMeta,
  };
}

async function fetchYahooQuote(ticker: string, yahooSymbol: string): Promise<QuoteRecord | null> {
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?interval=15m&range=5d`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36' },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return null;

    const json = (await res.json()) as {
      chart?: {
        result?: Array<{
          meta?: {
            regularMarketPrice?: number;
            chartPreviousClose?: number;
            previousClose?: number;
            regularMarketDayHigh?: number;
            regularMarketDayLow?: number;
            regularMarketVolume?: number;
          };
          indicators?: {
            quote?: Array<{ close?: Array<number | null> }>;
          };
        }>;
      };
    };

    const result = json.chart?.result?.[0];
    const meta = result?.meta;
    const rawCloses = (result?.indicators?.quote?.[0]?.close ?? []).filter(
      (v): v is number => typeof v === 'number' && Number.isFinite(v)
    );
    const price = meta?.regularMarketPrice ?? rawCloses[rawCloses.length - 1];
    if (typeof price !== 'number' || !Number.isFinite(price)) return null;

    const prevClose = meta?.previousClose ?? meta?.chartPreviousClose ?? rawCloses[0] ?? price;
    const change = price - prevClose;
    const changePercent = prevClose > 0 ? (change / prevClose) * 100 : 0;
    const sparkline = rawCloses.slice(-24);
    const rsi14 = calcQuickRsi14(rawCloses);
    const spread = price * 0.0001;

    return {
      ticker,
      price,
      prevClose,
      change,
      changePercent,
      high24h: meta?.regularMarketDayHigh ?? (sparkline.length ? Math.max(...sparkline) : price),
      low24h: meta?.regularMarketDayLow ?? (sparkline.length ? Math.min(...sparkline) : price),
      volume24h: meta?.regularMarketVolume ?? 0,
      bid: price - spread,
      ask: price + spread,
      sparkline,
      rsi14,
      trend: changePercent > 0.3 ? 'Bullish' : changePercent < -0.3 ? 'Bearish' : 'Neutral',
      updatedAt: Date.now(),
      source: 'yahoo',
    };
  } catch {
    return null;
  }
}

async function refreshBinanceRsi14(): Promise<void> {
  const syms = Array.from(BINANCE_SYMBOLS);
  const batchSize = 10;
  for (let i = 0; i < syms.length; i += batchSize) {
    const chunk = syms.slice(i, i + batchSize);
    await Promise.all(
      chunk.map(async (sym) => {
        try {
          const bars = await fetchBinanceKlines(sym, '1h', 30);
          const rsi = calcQuickRsi14(bars.map((b) => b.close));
          if (rsi !== null && Number.isFinite(rsi)) {
            binanceRsiCache.values[sym] = rsi;
          }
        } catch {
          // Keep previous RSI if single symbol fetch fails
        }
      })
    );
  }
  binanceRsiCache.fetchedAt = Date.now();
}

async function refreshAllRealQuotes(): Promise<Record<string, QuoteRecord>> {
  const out: Record<string, QuoteRecord> = { ...quoteCache.data };

  // Refresh real 1h RSI(14) for all Binance symbols every 5 minutes
  if (Date.now() - binanceRsiCache.fetchedAt > 300_000 && !binanceRsiInFlight) {
    binanceRsiInFlight = refreshBinanceRsi14().finally(() => {
      binanceRsiInFlight = null;
    });
  }

  // 1. Batch Binance 24hr real ticker data (single fast request for all crypto pairs)
  try {
    const symsParam = encodeURIComponent(JSON.stringify(Array.from(BINANCE_SYMBOLS)));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(`https://data-api.binance.vision/api/v3/ticker/24hr?symbols=${symsParam}`, {
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (res.ok) {
      const rows = (await res.json()) as Array<{
        symbol: string;
        lastPrice: string;
        prevClosePrice: string;
        priceChange: string;
        priceChangePercent: string;
        highPrice: string;
        lowPrice: string;
        volume: string;
        bidPrice: string;
        askPrice: string;
      }>;
      if (binanceRsiInFlight) {
        // Wait briefly (up to 2.5s) on first cold load so initial screener has real RSI
        await Promise.race([
          binanceRsiInFlight,
          new Promise<void>((resolve) => setTimeout(resolve, 2500)),
        ]);
      }
      for (const r of rows) {
        const price = parseFloat(r.lastPrice);
        const prevClose = parseFloat(r.prevClosePrice);
        const change = parseFloat(r.priceChange);
        const changePercent = parseFloat(r.priceChangePercent);
        const prevSpark = out[r.symbol]?.sparkline ?? [];
        const sparkline = [...prevSpark.slice(-23), price];
        const rsiVal = binanceRsiCache.values[r.symbol] ?? out[r.symbol]?.rsi14 ?? null;
        const trend: 'Bullish' | 'Bearish' | 'Neutral' =
          changePercent > 0.35 || (rsiVal !== null && rsiVal >= 58 && changePercent >= 0)
            ? 'Bullish'
            : changePercent < -0.35 || (rsiVal !== null && rsiVal <= 42 && changePercent <= 0)
              ? 'Bearish'
              : 'Neutral';
        out[r.symbol] = {
          ticker: r.symbol,
          price,
          prevClose,
          change,
          changePercent,
          high24h: parseFloat(r.highPrice),
          low24h: parseFloat(r.lowPrice),
          volume24h: parseFloat(r.volume),
          bid: parseFloat(r.bidPrice) || price,
          ask: parseFloat(r.askPrice) || price,
          sparkline,
          rsi14: rsiVal,
          trend,
          updatedAt: Date.now(),
          source: 'binance',
        };
      }
    }
  } catch {
    // Keep last known real quotes if Binance 24hr briefly fails
  }

  // 2. Fetch Yahoo Finance quotes in bounded parallel batches
  const yahooEntries = Object.entries(YAHOO_SYMBOL_MAP);
  const batchSize = 16;
  for (let i = 0; i < yahooEntries.length; i += batchSize) {
    const chunk = yahooEntries.slice(i, i + batchSize);
    const results = await Promise.all(
      chunk.map(([ticker, yahooSym]) => fetchYahooQuote(ticker, yahooSym))
    );
    for (const q of results) {
      if (q) out[q.ticker] = q;
    }
  }

  quoteCache.data = out;
  quoteCache.fetchedAt = Date.now();
  return out;
}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/<[^>]+>/g, '')
    .trim();
}

function inferNewsSymbolsAndCategory(
  title: string,
  defaultSymbols: string[],
  defaultCategory: MarketNewsItem['category']
): { symbols: string[]; category: MarketNewsItem['category'] } {
  const lower = title.toLowerCase();
  const matched = new Set<string>();
  const keywordMap: Array<[RegExp, string, MarketNewsItem['category']]> = [
    [/\bbitcoin\b|\bbtc\b/, 'BTCUSDT', 'Crypto'],
    [/\bethereum\b|\bether\b|\beth\b/, 'ETHUSDT', 'Crypto'],
    [/\bsolana\b|\bsol\b/, 'SOLUSDT', 'Crypto'],
    [/\bxrp\b|\bripple\b/, 'XRPUSDT', 'Crypto'],
    [/\bdogecoin\b|\bdoge\b/, 'DOGEUSDT', 'Crypto'],
    [/\bgold\b|\bxau\b|\bbullion\b/, 'XAUUSD', 'Metals'],
    [/\bsilver\b|\bxag\b/, 'XAGUSD', 'Metals'],
    [/\beuro\b|\beur\/usd\b|\becb\b/, 'EURUSD', 'Forex'],
    [/\bpound\b|\bsterling\b|\bgbp\b|\bboe\b/, 'GBPUSD', 'Forex'],
    [/\byen\b|\bjpy\b|\bboj\b/, 'USDJPY', 'Forex'],
    [/\bs&p\s*500\b|\bsp500\b|\bwall street\b/, 'US500', 'Indices'],
    [/\bnasdaq\b|\btech stocks\b/, 'US100', 'Indices'],
    [/\bdow\b|\bdow jones\b/, 'US30', 'Indices'],
    [/\bnikkei\b|\btopix\b/, 'JP225', 'Indices'],
    [/\bftse\b/, 'UK100', 'Indices'],
    [/\bdax\b/, 'DE40', 'Indices'],
  ];

  let cat: MarketNewsItem['category'] = defaultCategory;
  for (const [re, sym, c] of keywordMap) {
    if (re.test(lower) && ALL_ALLOWLISTED_SYMBOLS.has(sym)) {
      matched.add(sym);
      cat = c;
    }
  }
  if (matched.size === 0) {
    for (const s of defaultSymbols) {
      if (ALL_ALLOWLISTED_SYMBOLS.has(s)) matched.add(s);
    }
  }
  return { symbols: Array.from(matched).slice(0, 3), category: cat };
}

async function fetchRealMarketNews(): Promise<{ items: MarketNewsItem[]; live: boolean }> {
  const feeds: Array<{ url: string; symbols: string[]; category: MarketNewsItem['category'] }> = [
    {
      url: 'https://feeds.finance.yahoo.com/rss/2.0/headline?s=BTC-USD,ETH-USD,SOL-USD&region=US&lang=en-US',
      symbols: ['BTCUSDT', 'ETHUSDT'],
      category: 'Crypto',
    },
    {
      url: 'https://feeds.finance.yahoo.com/rss/2.0/headline?s=EURUSD=X,GBPUSD=X,USDJPY=X&region=US&lang=en-US',
      symbols: ['EURUSD', 'USDJPY'],
      category: 'Forex',
    },
    {
      url: 'https://feeds.finance.yahoo.com/rss/2.0/headline?s=GC=F,%5EGSPC,%5ENDX&region=US&lang=en-US',
      symbols: ['XAUUSD', 'US500'],
      category: 'Indices',
    },
  ];

  const collected: MarketNewsItem[] = [];
  const seenTitles = new Set<string>();
  let anySuccess = false;

  await Promise.all(
    feeds.map(async (feed) => {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        const res = await fetch(feed.url, {
          headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36' },
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (!res.ok) return;
        const xml = await res.text();
        anySuccess = true;
        const itemMatches = xml.match(/<item>[\s\S]*?<\/item>/g) ?? [];
        for (const block of itemMatches.slice(0, 10)) {
          const titleRaw = block.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? '';
          const linkRaw = block.match(/<link>([\s\S]*?)<\/link>/)?.[1] ?? '';
          const pubRaw = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1] ?? '';
          const title = decodeXmlEntities(titleRaw);
          const url = decodeXmlEntities(linkRaw);
          if (!title || seenTitles.has(title)) continue;
          if (url && !/^https:\/\//i.test(url)) continue;
          seenTitles.add(title);
          const parsedDate = Date.parse(decodeXmlEntities(pubRaw));
          const publishedAt = Number.isFinite(parsedDate) ? parsedDate : Date.now();
          const { symbols, category } = inferNewsSymbolsAndCategory(title, feed.symbols, feed.category);
          collected.push({
            id: crypto.createHash('sha1').update(title).digest('hex').slice(0, 12),
            title,
            source: 'Yahoo Finance',
            url,
            publishedAt,
            symbols,
            category,
          });
        }
      } catch {
        // Ignore single feed failure
      }
    })
  );

  collected.sort((a, b) => b.publishedAt - a.publishedAt);
  const top = collected.slice(0, 24);
  if (anySuccess) {
    newsCache.items = top;
    newsCache.fetchedAt = Date.now();
    newsCache.live = top.length > 0;
  }
  return { items: newsCache.items, live: newsCache.live };
}

// ── Health Check ────────────────────────────────────────────────────────────
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ status: 'ok', timestamp: Date.now() });
});

// ── Unified Real OHLCV Market Data Proxy (Binance + Yahoo Finance) ──────────
app.get('/api/market/klines', async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');

  const rawSymbol = typeof req.query.symbol === 'string' ? req.query.symbol.toUpperCase() : '';
  const rawInterval = typeof req.query.interval === 'string' ? req.query.interval : '15m';
  const rawLimit = Number(req.query.limit ?? 1000);
  const rawEndTime = req.query.endTime ? Number(req.query.endTime) : undefined;
  const latestOnly = req.query.latest === '1' || req.query.latest === 'true';

  if (!BINANCE_INTERVAL_MAP[rawInterval]) {
    res.status(400).json({ error: 'Unsupported timeframe interval' });
    return;
  }

  // Route 1: Real Binance Spot Klines (supports progressive paging via endTime)
  if (BINANCE_SYMBOLS.has(rawSymbol)) {
    const limit = latestOnly
      ? 2
      : Math.max(50, Math.min(1000, Number.isFinite(rawLimit) ? Math.floor(rawLimit) : 1000));
    try {
      const bars = await fetchBinanceKlines(
        rawSymbol,
        BINANCE_INTERVAL_MAP[rawInterval],
        limit,
        rawEndTime && Number.isFinite(rawEndTime) ? rawEndTime * 1000 : undefined
      );
      res.json({
        live: true,
        provider: 'binance',
        bars,
        meta: { feedDelaySec: 0, marketOpen: true, regularMarketTime: Math.floor(Date.now() / 1000) },
      });
      return;
    } catch {
      res.status(503).json({ error: `No data for ${rawSymbol}` });
      return;
    }
  }

  // Route 2: Real Yahoo Finance OHLCV (Forex, Metals, Indices)
  const yahooSym = YAHOO_SYMBOL_MAP[rawSymbol];
  if (yahooSym) {
    try {
      const { bars, meta } = await fetchYahooBars(
        yahooSym,
        rawInterval,
        rawEndTime && Number.isFinite(rawEndTime) ? rawEndTime : undefined,
        Number.isFinite(rawLimit) ? Math.floor(rawLimit) : undefined,
        latestOnly
      );
      res.json({ live: true, provider: 'yahoo', bars, meta });
      return;
    } catch {
      res.status(503).json({ error: `No data for ${rawSymbol}` });
      return;
    }
  }

  res.status(400).json({ error: `No data for ${rawSymbol || 'symbol'}` });
});

// ── Real-Time Multi-Asset Quotes Snapshot (30s SWR Cache, Zero Fake Quotes) ─
app.get('/api/market/quotes', async (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');

  try {
    const now = Date.now();
    const hasData = Object.keys(quoteCache.data).length > 0;
    const age = now - quoteCache.fetchedAt;

    if (hasData && age < 30_000) {
      res.json({ quotes: quoteCache.data, fetchedAt: quoteCache.fetchedAt });
      return;
    }

    if (!quotesInFlight) {
      quotesInFlight = refreshAllRealQuotes().finally(() => {
        quotesInFlight = null;
      });
    }

    // Stale-while-revalidate: serve warm cache immediately if < 90s old while refreshing in background
    if (hasData && age < 90_000) {
      res.json({ quotes: quoteCache.data, fetchedAt: quoteCache.fetchedAt });
      return;
    }

    const data = await quotesInFlight;
    res.json({ quotes: data, fetchedAt: quoteCache.fetchedAt });
  } catch {
    res.status(503).json({ error: 'Unable to fetch real-time quotes' });
  }
});

// ── Real Live Financial Market Headlines (Zero Fabricated News) ─────────────
app.get('/api/market/news', async (req: Request, res: Response) => {
  const forceRefresh = req.query.refresh === '1';
  const fresh = !forceRefresh && Date.now() - newsCache.fetchedAt < 300_000 && newsCache.fetchedAt > 0;
  if (fresh) {
    res.json({ items: newsCache.items, live: newsCache.live, fetchedAt: newsCache.fetchedAt });
    return;
  }
  const result = await fetchRealMarketNews();
  res.json({ items: result.items, live: result.live, fetchedAt: newsCache.fetchedAt });
});

// ── Validated Outbound Alert Webhook Delivery (SSRF-Protected) ──────────────
app.post('/api/alerts/webhook', async (req: Request, res: Response) => {
  const ipKey = `wh:${req.ip || 'unknown'}`;
  if (!checkRateLimit(ipKey, 30, 60_000)) {
    res.status(429).json({ error: 'Too many webhook requests' });
    return;
  }

  const rawUrl = typeof req.body?.webhookUrl === 'string' ? req.body.webhookUrl.trim() : '';
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    res.status(400).json({ error: 'Invalid webhook URL' });
    return;
  }

  if (parsed.protocol !== 'https:' || !parsed.hostname || parsed.username || parsed.password) {
    res.status(400).json({ error: 'Webhook URL must use HTTPS without embedded credentials' });
    return;
  }
  const lowerHost = parsed.hostname.toLowerCase();
  if (lowerHost === 'localhost' || lowerHost.endsWith('.local') || lowerHost.endsWith('.internal')) {
    res.status(400).json({ error: 'Private or local webhook hosts are not permitted' });
    return;
  }

  try {
    const resolved = await dns.lookup(parsed.hostname, { all: true });
    if (!resolved.length || resolved.some((entry) => isPrivateOrReservedIp(entry.address))) {
      res.status(400).json({ error: 'Webhook destination resolves to a private or reserved network' });
      return;
    }
  } catch {
    res.status(400).json({ error: 'Unable to resolve webhook host' });
    return;
  }

  const payload = {
    event: 'kestrel_alert',
    alertName: typeof req.body?.alertName === 'string' ? req.body.alertName.slice(0, 120) : 'Price Alert',
    symbol: typeof req.body?.symbol === 'string' ? req.body.symbol.slice(0, 20) : '',
    condition: typeof req.body?.condition === 'string' ? req.body.condition.slice(0, 32) : '',
    targetValue: Number(req.body?.targetValue ?? 0),
    price: Number(req.body?.price ?? 0),
    triggeredAt: Date.now(),
  };

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const upstream = await fetch(parsed.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'KestrelCharts-AlertBot/1.0' },
      body: JSON.stringify(payload),
      redirect: 'manual',
      signal: controller.signal,
    });
    clearTimeout(timer);
    res.json({ delivered: upstream.ok, status: upstream.status });
  } catch {
    res.status(502).json({ delivered: false, error: 'Webhook delivery failed or timed out' });
  }
});

// ── Shareable Workspace Snapshots (Validated & Rate-Limited) ────────────────
app.post('/api/snapshots', (req: Request, res: Response) => {
  const ipKey = `snap:${req.ip || 'unknown'}`;
  if (!checkRateLimit(ipKey, 20, 60_000)) {
    res.status(429).json({ error: 'Rate limit exceeded for snapshot creation' });
    return;
  }
  const sanitized = sanitizeSnapshotPayload(req.body);
  if (!sanitized) {
    res.status(400).json({ error: 'Invalid workspace snapshot payload' });
    return;
  }
  const id = crypto.randomBytes(6).toString('hex');
  if (snapshots.size >= MAX_SNAPSHOTS) {
    const oldestKey = snapshots.keys().next().value;
    if (oldestKey) snapshots.delete(oldestKey);
  }
  snapshots.set(id, { payload: sanitized, createdAt: Date.now() });
  res.json({ id });
});

app.get('/api/snapshots/:id', (req: Request, res: Response) => {
  const id = typeof req.params.id === 'string' ? req.params.id : '';
  if (!/^[a-f0-9]{12}$/.test(id)) {
    res.status(400).json({ error: 'Invalid snapshot identifier' });
    return;
  }
  const found = snapshots.get(id);
  if (!found) {
    res.status(404).json({ error: 'Snapshot not found' });
    return;
  }
  res.json(found.payload);
});

// ── AI Natural Language -> KestrelScript Generator ──────────────────────────
app.post('/api/ai/script', async (req: Request, res: Response) => {
  const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim().slice(0, 800) : '';
  if (!prompt) {
    res.status(400).json({ error: 'Please describe the indicator or strategy you want to build.' });
    return;
  }

  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      error: 'Gemini API key is not configured. Add GEMINI_API_KEY in Settings > Secrets to use AI script generation.',
    });
    return;
  }

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: `Generate a valid KestrelScript strategy or indicator for the user request:\n"${prompt}"`,
      config: {
        systemInstruction: `You are a quantitative developer writing KestrelScript v2 (strict JavaScript subset).
Available read-only variables:
- bars: Array<{ time, open, high, low, close, volume }>
- open, high, low, close, volume: Float64Array
- ta.sma(src, len), ta.ema(src, len), ta.wma(src, len), ta.rma(src, len), ta.hma(src, len), ta.rsi(src, len), ta.stdev(src, len), ta.atr(len), ta.vwap(), ta.macd(src, fast, slow, sig), ta.bb(src, len, mult), ta.highest(src, len), ta.lowest(src, len), ta.roc(src, len), ta.cci(len), ta.crossover(a, b, i), ta.crossunder(a, b, i)
- plot(series, name, hexColor, type?, overlay?) // type: "line" | "histogram", overlay: true (default) or false for oscillator pane
- strategy.entry(barIndex, "long" | "short")
- strategy.close(barIndex)
Rules:
- Never reference window, document, fetch, eval, or external imports.
- Keep code concise (15-40 lines), well-commented, and guaranteed to run without NaN crashes.`,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            name: { type: Type.STRING, description: 'Short concise script title (3-5 words)' },
            code: { type: Type.STRING, description: 'Executable KestrelScript code only, no markdown fences' },
          },
        },
      },
    });

    const parsed = JSON.parse((response.text ?? '{}').trim()) as { name?: string; code?: string };
    if (!parsed.code) {
      res.status(502).json({ error: 'AI returned an empty script response.' });
      return;
    }
    res.json({ name: parsed.name || 'AI Strategy', code: parsed.code });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'AI generation failed';
    res.status(502).json({ error: message });
  }
});

// ── AI Chart Pattern & Market Structure Analyzer ────────────────────────────
app.post('/api/ai/analyze', async (req: Request, res: Response) => {
  const symbol = typeof req.body?.symbol === 'string' ? req.body.symbol.replace(/[^A-Za-z0-9._-]/g, '').slice(0, 20) : 'UNKNOWN';
  const timeframe = typeof req.body?.timeframe === 'string' && BINANCE_INTERVAL_MAP[req.body.timeframe] ? req.body.timeframe : '15m';
  const rawBars = Array.isArray(req.body?.bars) ? req.body.bars.slice(-40) : [];
  const bars = rawBars
    .filter((b: unknown): b is Record<string, unknown> => Boolean(b && typeof b === 'object'))
    .map((b: Record<string, unknown>) => ({
      time: Number(b.time ?? b.t),
      open: Number(b.open ?? b.o),
      high: Number(b.high ?? b.h),
      low: Number(b.low ?? b.l),
      close: Number(b.close ?? b.c),
      volume: Number(b.volume ?? b.v ?? 0),
    }))
    .filter(
      (b: { time: number; open: number; high: number; low: number; close: number; volume: number }) =>
        Number.isFinite(b.time) &&
        Number.isFinite(b.open) &&
        Number.isFinite(b.high) &&
        Number.isFinite(b.low) &&
        Number.isFinite(b.close) &&
        Number.isFinite(b.volume)
    );
  const indicators = Array.isArray(req.body?.indicators)
    ? req.body.indicators.filter((x: unknown): x is string => typeof x === 'string').map((s: string) => s.slice(0, 32)).slice(0, 12)
    : [];

  if (bars.length < 10) {
    res.status(400).json({ error: 'Insufficient price bars for analysis.' });
    return;
  }

  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      error: 'Gemini API key is not configured. Add GEMINI_API_KEY in Settings > Secrets to use AI chart analysis.',
    });
    return;
  }

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: `Analyze recent OHLCV structure for ${symbol} (${timeframe}). Active indicators: ${indicators.join(', ') || 'none'}.\nRecent bars JSON:\n${JSON.stringify(bars)}`,
      config: {
        systemInstruction:
          'You are an institutional technical analyst. Provide a crisp, objective 4-part structured technical note: (1) Market Structure & Trend, (2) Key Support & Resistance Levels with exact prices from the data, (3) Notable Candlestick / Chart Patterns, and (4) Risk Invalidation Levels. Keep it concise (~140 words) and avoid financial advice disclaimers.',
      },
    });
    res.json({ analysis: response.text ?? 'No analysis available.' });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'AI analysis failed';
    res.status(502).json({ error: message });
  }
});

// ── Vite Dev Middleware / Production Static Serving ─────────────────────────
async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });

    // In middlewareMode with HMR disabled, Vite 8's @vite/client still calls transport.connect()
    // against port 24678 and throws an unhandled WebSocket rejection. Preserve all client exports
    // (updateStyle, removeStyle, createHotContext, injectQuery, ErrorOverlay) while skipping WS connect.
    app.get('/@vite/client', async (_req: Request, res: Response, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result?.code) {
          next();
          return;
        }
        const patched = result.code
          .replace(
            'transport.connect(createHMRHandler(handleMessage));',
            '/* HMR disabled in middlewareMode: skip WebSocket connect */'
          )
          .replace(
            'else throw new SendBeforeConnectError("send was called before connect");',
            'else return;'
          );
        res.type('application/javascript').send(patched);
      } catch (err) {
        next(err);
      }
    });

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Kestrel Charts listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
