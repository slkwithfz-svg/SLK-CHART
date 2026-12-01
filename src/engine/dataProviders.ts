import { OHLCV, QuoteSnapshot, SymbolInfo, Timeframe } from '../types/chart';
import { getSymbolInfo, SYMBOLS } from './symbols';

export const TIMEFRAME_SECONDS: Record<Timeframe, number> = {
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '30m': 1800,
  '1h': 3600,
  '4h': 14400,
  '1D': 86400,
  '1W': 604800,
};

export interface MarketDataProvider {
  id: string;
  name: string;
  fetchHistory(symbol: SymbolInfo, timeframe: Timeframe, limit: number, endTimeSec?: number): Promise<OHLCV[]>;
  subscribeTicks(symbol: SymbolInfo, timeframe: Timeframe, onTick: (bar: OHLCV) => void): () => void;
}

export function isValidOHLCV(b: OHLCV): boolean {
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

export interface FeedClockMeta {
  feedDelaySec: number;
  marketOpen: boolean;
  regularMarketTime: number;
  updatedAt: number;
}

/**
 * Sanitizes an OHLCV series before render:
 * 1. Drops bars unless H >= max(O,C), L <= min(O,C), and all four values are finite and > 0.
 * 2. Sorts ascending by timestamp and drops duplicate timestamps (keeping the last).
 * 3. Drops any historical bar with zero range (H === L) if the previous kept bar's range is non-zero,
 *    while optionally keeping the newly opened live forming tip candle.
 */
export function sanitizeBars(raw: OHLCV[], preserveLastFlat = false): OHLCV[] {
  const valid = raw.filter(isValidOHLCV);
  valid.sort((a, b) => a.time - b.time);

  const deduped: OHLCV[] = [];
  for (const bar of valid) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.time === bar.time) {
      deduped[deduped.length - 1] = bar;
    } else {
      deduped.push(bar);
    }
  }

  const cleaned: OHLCV[] = [];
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

/** Convert regular OHLCV into Heikin Ashi bars (pure deterministic transform of real bars) */
export function toHeikinAshi(bars: OHLCV[]): OHLCV[] {
  if (bars.length === 0) return [];
  const result: OHLCV[] = new Array(bars.length);
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const haClose = (b.open + b.high + b.low + b.close) / 4;
    const haOpen = i === 0 ? (b.open + b.close) / 2 : (result[i - 1].open + result[i - 1].close) / 2;
    const haHigh = Math.max(b.high, haOpen, haClose);
    const haLow = Math.min(b.low, haOpen, haClose);
    result[i] = {
      time: b.time,
      open: haOpen,
      high: haHigh,
      low: haLow,
      close: haClose,
      volume: b.volume,
      buyVolume: b.buyVolume,
    };
  }
  return result;
}

export interface VolumeProfileBucket {
  priceLow: number;
  priceHigh: number;
  priceMid: number;
  buyVol: number;
  sellVol: number;
  totalVol: number;
}

export interface VolumeProfileResult {
  buckets: VolumeProfileBucket[];
  pocPrice: number;
  vahPrice: number;
  valPrice: number;
  maxVol: number;
}

/** Computes Visible Range Volume Profile (VPVR) with POC and 70% Value Area from real bars */
export function computeVolumeProfile(bars: OHLCV[], startIdx: number, endIdx: number, rows = 36): VolumeProfileResult {
  let minP = Infinity;
  let maxP = -Infinity;
  const s = Math.max(0, startIdx);
  const e = Math.min(bars.length - 1, endIdx);

  for (let i = s; i <= e; i++) {
    if (bars[i].low < minP) minP = bars[i].low;
    if (bars[i].high > maxP) maxP = bars[i].high;
  }

  if (!Number.isFinite(minP) || !Number.isFinite(maxP) || maxP <= minP) {
    return { buckets: [], pocPrice: 0, vahPrice: 0, valPrice: 0, maxVol: 0 };
  }

  const step = (maxP - minP) / rows;
  const buckets: VolumeProfileBucket[] = Array.from({ length: rows }, (_, idx) => ({
    priceLow: minP + idx * step,
    priceHigh: minP + (idx + 1) * step,
    priceMid: minP + (idx + 0.5) * step,
    buyVol: 0,
    sellVol: 0,
    totalVol: 0,
  }));

  let totalVolume = 0;
  for (let i = s; i <= e; i++) {
    const b = bars[i];
    const bLowIdx = Math.max(0, Math.min(rows - 1, Math.floor((b.low - minP) / step)));
    const bHighIdx = Math.max(0, Math.min(rows - 1, Math.floor((b.high - minP) / step)));
    const span = bHighIdx - bLowIdx + 1;
    const buyVol = b.buyVolume !== undefined && b.buyVolume > 0
      ? Math.min(b.volume, b.buyVolume)
      : b.close >= b.open ? b.volume : 0;
    const sellVol = Math.max(0, b.volume - buyVol);
    const sliceBuy = buyVol / span;
    const sliceSell = sellVol / span;

    for (let k = bLowIdx; k <= bHighIdx; k++) {
      buckets[k].buyVol += sliceBuy;
      buckets[k].sellVol += sliceSell;
      buckets[k].totalVol += sliceBuy + sliceSell;
    }
    totalVolume += b.volume;
  }

  let pocIdx = 0;
  let maxVol = 0;
  for (let i = 0; i < rows; i++) {
    if (buckets[i].totalVol > maxVol) {
      maxVol = buckets[i].totalVol;
      pocIdx = i;
    }
  }

  let accVol = buckets[pocIdx]?.totalVol ?? 0;
  let upper = pocIdx;
  let lower = pocIdx;
  const targetVol = totalVolume * 0.7;

  while (accVol < targetVol && (upper < rows - 1 || lower > 0)) {
    const nextUp = upper < rows - 1 ? buckets[upper + 1].totalVol : -1;
    const nextDown = lower > 0 ? buckets[lower - 1].totalVol : -1;
    if (nextUp >= nextDown && upper < rows - 1) {
      upper++;
      accVol += buckets[upper].totalVol;
    } else if (lower > 0) {
      lower--;
      accVol += buckets[lower].totalVol;
    } else {
      break;
    }
  }

  return {
    buckets,
    pocPrice: buckets[pocIdx]?.priceMid ?? 0,
    vahPrice: buckets[upper]?.priceHigh ?? maxP,
    valPrice: buckets[lower]?.priceLow ?? minP,
    maxVol,
  };
}

/**
 * 100% Real Market Data Hub:
 * - Crypto: Real Binance Spot REST (via /api/market/klines with progressive endTime paging) + Real Binance WebSocket streams
 * - Equities, Forex, Futures, Indices, Commodities: Real Yahoo Finance OHLCV & Quotes via /api/market/* proxy
 * - ZERO synthetic, simulated, or hallucinated OHLCV data anywhere
 */
class RealMarketDataHub {
  private barCache = new Map<string, OHLCV[]>();
  private barCacheFetchedAt = new Map<string, number>();
  private feedMeta = new Map<string, FeedClockMeta>();
  private exhaustedHistory = new Set<string>();
  private loadingOlder = new Set<string>();
  private quotes = new Map<string, QuoteSnapshot>();
  private quoteListeners = new Set<(quotes: Record<string, QuoteSnapshot>) => void>();
  private barListeners = new Map<string, Set<(bar: OHLCV) => void>>();
  private activeKlineWs = new Map<string, WebSocket>();
  private yahooPollTimers = new Map<string, ReturnType<typeof setInterval>>();
  private yahooPollInitialTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private yahooPollInFlight = new Set<string>();
  private miniTickerWs: WebSocket | null = null;
  private quotePollTimer: ReturnType<typeof setInterval> | null = null;
  private quoteEmitTimer: ReturnType<typeof setTimeout> | null = null;
  private lastQuoteEmitAt = 0;

  constructor() {
    if (typeof window !== 'undefined') {
      this.startRealQuoteFeeds();
    }
  }

  public getFeedMeta(ticker: string): FeedClockMeta | null {
    return this.feedMeta.get(ticker) ?? null;
  }

  public getQuoteSnapshot(): Record<string, QuoteSnapshot> {
    const out: Record<string, QuoteSnapshot> = {};
    this.quotes.forEach((v, k) => {
      out[k] = v;
    });
    return out;
  }

  public subscribeQuotes(cb: (quotes: Record<string, QuoteSnapshot>) => void): () => void {
    this.quoteListeners.add(cb);
    if (this.quotes.size > 0) {
      cb(this.getQuoteSnapshot());
    }
    return () => {
      this.quoteListeners.delete(cb);
    };
  }

  private emitQuotes(immediate = false) {
    if (this.quoteListeners.size === 0) return;
    const now = Date.now();
    const minIntervalMs = 250;
    if (immediate || now - this.lastQuoteEmitAt >= minIntervalMs) {
      if (this.quoteEmitTimer) {
        clearTimeout(this.quoteEmitTimer);
        this.quoteEmitTimer = null;
      }
      this.lastQuoteEmitAt = now;
      const snap = this.getQuoteSnapshot();
      this.quoteListeners.forEach((cb) => cb(snap));
      return;
    }
    if (!this.quoteEmitTimer) {
      const delay = Math.max(20, minIntervalMs - (now - this.lastQuoteEmitAt));
      this.quoteEmitTimer = setTimeout(() => {
        this.quoteEmitTimer = null;
        this.lastQuoteEmitAt = Date.now();
        if (this.quoteListeners.size === 0) return;
        const snap = this.getQuoteSnapshot();
        this.quoteListeners.forEach((cb) => cb(snap));
      }, delay);
    }
  }

  private startRealQuoteFeeds() {
    const fetchSnapshot = async () => {
      try {
        const res = await fetch('/api/market/quotes');
        if (!res.ok) return;
        const payload = (await res.json()) as { quotes?: Record<string, QuoteSnapshot> };
        if (!payload.quotes) return;
        for (const [ticker, q] of Object.entries(payload.quotes)) {
          this.quotes.set(ticker, q);
        }
        this.emitQuotes(true);
      } catch {
        // Keep last real quotes if transient network hiccup occurs
      }
    };

    fetchSnapshot();
    this.quotePollTimer = setInterval(fetchSnapshot, 8000);
    this.connectCryptoMiniTickerWs();
  }

  private connectCryptoMiniTickerWs() {
    if (typeof WebSocket === 'undefined') return;
    const streams = SYMBOLS.filter((s) => s.provider === 'binance' && s.binanceSymbol)
      .map((s) => `${s.binanceSymbol!.toLowerCase()}@miniTicker`)
      .join('/');
    if (!streams) return;

    const connect = (url: string, fallbackUrl?: string) => {
      try {
        const ws = new WebSocket(url);
        this.miniTickerWs = ws;
        ws.onmessage = (evt) => {
          try {
            const parsed = JSON.parse(evt.data as string);
            const d = parsed?.data;
            if (!d || !d.s) return;
            const ticker = String(d.s).toUpperCase();
            const close = parseFloat(d.c);
            const open24 = parseFloat(d.o);
            const high24 = parseFloat(d.h);
            const low24 = parseFloat(d.l);
            const vol24 = parseFloat(d.v);
            if (!Number.isFinite(close) || !Number.isFinite(open24)) return;

            const change = close - open24;
            const changePercent = open24 > 0 ? (change / open24) * 100 : 0;
            const existing = this.quotes.get(ticker);
            const spark = existing?.sparkline?.length
              ? [...existing.sparkline.slice(-23), close]
              : [open24, close];

            this.quotes.set(ticker, {
              ticker,
              price: close,
              prevClose: open24,
              change,
              changePercent,
              high24h: high24,
              low24h: low24,
              volume24h: vol24,
              bid: existing?.bid ?? close,
              ask: existing?.ask ?? close,
              sparkline: spark,
              rsi14: existing?.rsi14 ?? null,
              trend: changePercent > 0.35 ? 'Bullish' : changePercent < -0.35 ? 'Bearish' : 'Neutral',
              updatedAt: Date.now(),
              source: 'binance',
            });
            this.emitQuotes();
          } catch {
            // ignore malformed frame
          }
        };
        ws.onerror = () => {
          ws.close();
        };
        ws.onclose = () => {
          if (this.miniTickerWs === ws) {
            this.miniTickerWs = null;
            if (fallbackUrl) {
              setTimeout(() => connect(fallbackUrl), 1500);
            } else {
              setTimeout(() => connect(url), 5000);
            }
          }
        };
      } catch {
        // REST quote polling continues independently
      }
    };

    connect(
      `wss://data-stream.binance.vision/stream?streams=${streams}`,
      `wss://stream.binance.com:9443/stream?streams=${streams}`
    );
  }

  /**
   * Fetches real historical OHLCV bars from the backend proxy.
   * Supports progressive chunked backfill when targetCount > 1000 on Binance pairs.
   * Never fabricates or extrapolates bars if upstream fails.
   */
  public async loadBars(ticker: string, timeframe: Timeframe, targetCount = 1000): Promise<OHLCV[]> {
    const cacheKey = `${ticker}:${timeframe}`;
    const cached = this.barCache.get(cacheKey);
    const cachedAt = this.barCacheFetchedAt.get(cacheKey) ?? 0;
    if (cached && cached.length >= Math.max(20, targetCount) && Date.now() - cachedAt < 15000) {
      return cached;
    }

    const symbol = getSymbolInfo(ticker);

    // Initial real batch
    const initialLimit = Math.min(1000, Math.max(200, targetCount));
    const res = await fetch(
      `/api/market/klines?symbol=${encodeURIComponent(ticker)}&interval=${encodeURIComponent(timeframe)}&limit=${initialLimit}&_=${Date.now()}`,
      { cache: 'no-store' }
    );
    if (!res.ok) {
      const errBody = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(errBody.error || `Unable to load real market data for ${ticker}`);
    }
    const payload = (await res.json()) as {
      bars?: OHLCV[];
      meta?: { feedDelaySec?: number; marketOpen?: boolean; regularMarketTime?: number };
    };
    const marketOpen = payload.meta?.marketOpen ?? (symbol.provider === 'binance');
    if (payload.meta) {
      this.feedMeta.set(ticker, {
        feedDelaySec: Number.isFinite(payload.meta.feedDelaySec) ? Number(payload.meta.feedDelaySec) : 0,
        marketOpen: Boolean(payload.meta.marketOpen),
        regularMarketTime: Number.isFinite(payload.meta.regularMarketTime) ? Number(payload.meta.regularMarketTime) : 0,
        updatedAt: Date.now(),
      });
    } else if (symbol.provider === 'binance') {
      this.feedMeta.set(ticker, {
        feedDelaySec: 0,
        marketOpen: true,
        regularMarketTime: Math.floor(Date.now() / 1000),
        updatedAt: Date.now(),
      });
    }
    let bars = Array.isArray(payload.bars) ? sanitizeBars(payload.bars, marketOpen) : [];

    // Progressive real historical backfill if caller explicitly requests deeper history (Binance supports up to 100k+ real bars)
    if (symbol.provider === 'binance' && bars.length > 0 && targetCount > bars.length) {
      const maxPages = Math.min(100, Math.ceil((targetCount - bars.length) / 1000));
      for (let page = 0; page < maxPages; page++) {
        const earliest = bars[0].time;
        const prevRes = await fetch(
          `/api/market/klines?symbol=${encodeURIComponent(ticker)}&interval=${encodeURIComponent(timeframe)}&limit=1000&endTime=${earliest - 1}`,
          { cache: 'no-store' }
        );
        if (!prevRes.ok) break;
        const prevJson = (await prevRes.json()) as { bars?: OHLCV[] };
        const older = Array.isArray(prevJson.bars)
          ? sanitizeBars(prevJson.bars.filter((b) => b.time < earliest))
          : [];
        if (older.length === 0) {
          this.exhaustedHistory.add(cacheKey);
          break;
        }
        bars = sanitizeBars([...older, ...bars]);
        if (bars.length >= targetCount) break;
      }
    }

    if (bars.length < 20) {
      this.barCache.delete(cacheKey);
      this.barCacheFetchedAt.delete(cacheKey);
      throw new Error(`No clean data for ${ticker}`);
    }

    this.barCache.set(cacheKey, bars);
    this.barCacheFetchedAt.set(cacheKey, Date.now());
    this.syncQuoteFromBar(ticker, bars[bars.length - 1]);
    return bars;
  }

  /**
   * Progressive lazy backfill triggered automatically when panning left toward the start of loaded bars.
   * Returns newly prepended real bars (or empty array if already at provider history start).
   */
  public async loadOlderBars(ticker: string, timeframe: Timeframe): Promise<OHLCV[]> {
    const cacheKey = `${ticker}:${timeframe}`;
    if (this.exhaustedHistory.has(cacheKey) || this.loadingOlder.has(cacheKey)) {
      return [];
    }
    const existing = this.barCache.get(cacheKey);
    if (!existing || existing.length === 0 || existing.length >= 100000) {
      return [];
    }

    this.loadingOlder.add(cacheKey);
    try {
      const earliest = existing[0].time;
      const res = await fetch(
        `/api/market/klines?symbol=${encodeURIComponent(ticker)}&interval=${encodeURIComponent(timeframe)}&limit=1000&endTime=${earliest - 1}`
      );
      if (!res.ok) return [];
      const payload = (await res.json()) as { bars?: OHLCV[] };
      const older = Array.isArray(payload.bars)
        ? sanitizeBars(payload.bars.filter((b) => b.time < earliest))
        : [];
      if (older.length === 0) {
        this.exhaustedHistory.add(cacheKey);
        return [];
      }
      const merged = sanitizeBars([...older, ...existing]);
      this.barCache.set(cacheKey, merged);
      return older;
    } catch {
      return [];
    } finally {
      this.loadingOlder.delete(cacheKey);
    }
  }

  /** Subscribe to real-time bar updates without synthetic ticks */
  public subscribeBars(ticker: string, timeframe: Timeframe, onBar: (bar: OHLCV) => void): () => void {
    const key = `${ticker}:${timeframe}`;
    let set = this.barListeners.get(key);
    if (!set) {
      set = new Set();
      this.barListeners.set(key, set);
    }
    set.add(onBar);

    const symbol = getSymbolInfo(ticker);
    if (symbol.provider === 'binance' && symbol.binanceSymbol) {
      this.ensureBinanceKlineWs(symbol.binanceSymbol, ticker, timeframe);
    } else {
      this.ensureYahooLivePoll(ticker, timeframe);
    }

    return () => {
      const listeners = this.barListeners.get(key);
      if (listeners) {
        listeners.delete(onBar);
        if (listeners.size === 0) {
          this.barListeners.delete(key);
          this.closeBinanceKlineWs(key);
          this.stopYahooLivePoll(key);
        }
      }
    };
  }

  private ensureBinanceKlineWs(binanceSymbol: string, ticker: string, timeframe: Timeframe) {
    const key = `${ticker}:${timeframe}`;
    if (this.activeKlineWs.has(key) || typeof WebSocket === 'undefined') return;

    const intervalMap: Record<Timeframe, string> = {
      '1m': '1m',
      '5m': '5m',
      '15m': '15m',
      '30m': '30m',
      '1h': '1h',
      '4h': '4h',
      '1D': '1d',
      '1W': '1w',
    };
    const stream = `${binanceSymbol.toLowerCase()}@kline_${intervalMap[timeframe]}`;

    const openSocket = (base: string, fallbackBase?: string) => {
      try {
        const ws = new WebSocket(`${base}/${stream}`);
        this.activeKlineWs.set(key, ws);
        ws.onmessage = (evt) => {
          try {
            const msg = JSON.parse(evt.data as string);
            const k = msg?.k;
            if (!k) return;
            const bar: OHLCV = {
              time: Math.floor(k.t / 1000),
              open: parseFloat(k.o),
              high: parseFloat(k.h),
              low: parseFloat(k.l),
              close: parseFloat(k.c),
              volume: parseFloat(k.v),
              buyVolume: parseFloat(k.V),
            };
            this.applyIncomingBar(ticker, timeframe, bar);
          } catch {
            // ignore malformed frame
          }
        };
        ws.onerror = () => ws.close();
        ws.onclose = () => {
          if (this.activeKlineWs.get(key) === ws) {
            this.activeKlineWs.delete(key);
            if ((this.barListeners.get(key)?.size ?? 0) > 0) {
              if (fallbackBase) {
                setTimeout(() => openSocket(fallbackBase), 1000);
              } else {
                setTimeout(() => openSocket(base), 3500);
              }
            }
          }
        };
      } catch {
        // ignore
      }
    };

    openSocket('wss://data-stream.binance.vision/ws', 'wss://stream.binance.com:9443/ws');
  }

  private closeBinanceKlineWs(key: string) {
    const ws = this.activeKlineWs.get(key);
    if (ws) {
      this.activeKlineWs.delete(key);
      try {
        ws.close();
      } catch {
        // ignore
      }
    }
  }

  private ensureYahooLivePoll(ticker: string, timeframe: Timeframe) {
    const key = `${ticker}:${timeframe}`;
    if (this.yahooPollTimers.has(key)) return;
    const pollOnce = async () => {
      if (this.yahooPollInFlight.has(key)) return;
      this.yahooPollInFlight.add(key);
      try {
        const res = await fetch(
          `/api/market/klines?symbol=${encodeURIComponent(ticker)}&interval=${encodeURIComponent(timeframe)}&latest=1&_=${Date.now()}`,
          { cache: 'no-store' }
        );
        if (!res.ok) return;
        const payload = (await res.json()) as {
          bars?: OHLCV[];
          meta?: { feedDelaySec?: number; marketOpen?: boolean; regularMarketTime?: number };
        };
        if (payload.meta) {
          this.feedMeta.set(ticker, {
            feedDelaySec: Number.isFinite(payload.meta.feedDelaySec) ? Number(payload.meta.feedDelaySec) : 0,
            marketOpen: Boolean(payload.meta.marketOpen),
            regularMarketTime: Number.isFinite(payload.meta.regularMarketTime) ? Number(payload.meta.regularMarketTime) : 0,
            updatedAt: Date.now(),
          });
        }
        const validBars = Array.isArray(payload.bars) ? payload.bars.filter(isValidOHLCV) : [];
        const latest = validBars[validBars.length - 1];
        if (latest) {
          this.applyIncomingBar(ticker, timeframe, latest, true);
        }
      } catch {
        // ignore transient network errors
      } finally {
        this.yahooPollInFlight.delete(key);
      }
    };
    const initialTimer = setTimeout(pollOnce, 1500);
    this.yahooPollInitialTimers.set(key, initialTimer);
    const timer = setInterval(pollOnce, 3000);
    this.yahooPollTimers.set(key, timer);
  }

  private stopYahooLivePoll(key: string) {
    const initialTimer = this.yahooPollInitialTimers.get(key);
    if (initialTimer) {
      clearTimeout(initialTimer);
      this.yahooPollInitialTimers.delete(key);
    }
    const timer = this.yahooPollTimers.get(key);
    if (timer) {
      clearInterval(timer);
      this.yahooPollTimers.delete(key);
    }
    this.yahooPollInFlight.delete(key);
  }

  private applyIncomingBar(ticker: string, timeframe: Timeframe, bar: OHLCV, isPolledFeed = false) {
    if (!isValidOHLCV(bar)) return;
    const key = `${ticker}:${timeframe}`;
    const cached = this.barCache.get(key);
    let emittedBar = bar;

    if (cached && cached.length > 0) {
      const last = cached[cached.length - 1];
      if (bar.time === last.time) {
        if (isPolledFeed) {
          // Preserve existing open & widened high/low while updating live close in place
          emittedBar = {
            ...last,
            high: Math.max(last.high, bar.high, bar.close),
            low: Math.min(last.low, bar.low, bar.close),
            close: bar.close,
            volume: Math.max(last.volume, bar.volume),
          };
        }
        cached[cached.length - 1] = emittedBar;
      } else if (bar.time > last.time) {
        const isLiveMarket = this.feedMeta.get(ticker)?.marketOpen ?? false;
        if (isPolledFeed && !isLiveMarket && bar.high === bar.low && last.high > last.low) {
          return;
        }
        cached.push(emittedBar);
      } else {
        return;
      }
      this.barCacheFetchedAt.set(key, Date.now());
    }

    this.syncQuoteFromBar(ticker, emittedBar);
    const listeners = this.barListeners.get(key);
    if (listeners) {
      listeners.forEach((cb) => cb(emittedBar));
    }
  }

  private syncQuoteFromBar(ticker: string, bar: OHLCV) {
    const existing = this.quotes.get(ticker);
    if (!existing) return;
    const change = bar.close - existing.prevClose;
    const changePercent = existing.prevClose > 0 ? (change / existing.prevClose) * 100 : 0;
    this.quotes.set(ticker, {
      ...existing,
      price: bar.close,
      change,
      changePercent,
      high24h: Math.max(existing.high24h, bar.high),
      low24h: Math.min(existing.low24h, bar.low),
      trend: changePercent > 0.35 ? 'Bullish' : changePercent < -0.35 ? 'Bearish' : 'Neutral',
      updatedAt: Date.now(),
    });
    this.emitQuotes(false);
  }
}

export const marketDataHub = new RealMarketDataHub();
