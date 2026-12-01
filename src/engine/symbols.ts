import { AssetClass, SymbolInfo } from '../types/chart';

export const ASSET_CLASS_TAG: Record<AssetClass, string> = {
  crypto: 'Crypto',
  forex: 'FX',
  metals: 'Metal',
  indices: 'Index',
};

export const ASSET_CLASS_GROUP_LABEL: Record<AssetClass, string> = {
  crypto: 'Crypto',
  forex: 'Forex',
  metals: 'Metals',
  indices: 'Indices',
};

export const SYMBOLS: SymbolInfo[] = [
  // ── Crypto Majors (Binance USDT Spot) ────────────────────────────────────
  { ticker: 'BTCUSDT', name: 'Bitcoin', exchange: 'BINANCE', assetClass: 'crypto', precision: 2, tickSize: 0.01, provider: 'binance', binanceSymbol: 'BTCUSDT', sector: 'Major' },
  { ticker: 'ETHUSDT', name: 'Ethereum', exchange: 'BINANCE', assetClass: 'crypto', precision: 2, tickSize: 0.01, provider: 'binance', binanceSymbol: 'ETHUSDT', sector: 'Major' },
  { ticker: 'BNBUSDT', name: 'BNB', exchange: 'BINANCE', assetClass: 'crypto', precision: 2, tickSize: 0.01, provider: 'binance', binanceSymbol: 'BNBUSDT', sector: 'Major' },
  { ticker: 'SOLUSDT', name: 'Solana', exchange: 'BINANCE', assetClass: 'crypto', precision: 2, tickSize: 0.01, provider: 'binance', binanceSymbol: 'SOLUSDT', sector: 'Major' },
  { ticker: 'XRPUSDT', name: 'XRP Ripple', exchange: 'BINANCE', assetClass: 'crypto', precision: 4, tickSize: 0.0001, provider: 'binance', binanceSymbol: 'XRPUSDT', sector: 'Major' },
  { ticker: 'ADAUSDT', name: 'Cardano', exchange: 'BINANCE', assetClass: 'crypto', precision: 4, tickSize: 0.0001, provider: 'binance', binanceSymbol: 'ADAUSDT', sector: 'Major' },
  { ticker: 'DOGEUSDT', name: 'Dogecoin', exchange: 'BINANCE', assetClass: 'crypto', precision: 5, tickSize: 0.00001, provider: 'binance', binanceSymbol: 'DOGEUSDT', sector: 'Major' },
  { ticker: 'AVAXUSDT', name: 'Avalanche', exchange: 'BINANCE', assetClass: 'crypto', precision: 2, tickSize: 0.01, provider: 'binance', binanceSymbol: 'AVAXUSDT', sector: 'Major' },
  { ticker: 'DOTUSDT', name: 'Polkadot', exchange: 'BINANCE', assetClass: 'crypto', precision: 3, tickSize: 0.001, provider: 'binance', binanceSymbol: 'DOTUSDT', sector: 'Major' },
  { ticker: 'LINKUSDT', name: 'Chainlink', exchange: 'BINANCE', assetClass: 'crypto', precision: 3, tickSize: 0.001, provider: 'binance', binanceSymbol: 'LINKUSDT', sector: 'Major' },
  { ticker: 'LTCUSDT', name: 'Litecoin', exchange: 'BINANCE', assetClass: 'crypto', precision: 2, tickSize: 0.01, provider: 'binance', binanceSymbol: 'LTCUSDT', sector: 'Major' },
  { ticker: 'TRXUSDT', name: 'TRON', exchange: 'BINANCE', assetClass: 'crypto', precision: 4, tickSize: 0.0001, provider: 'binance', binanceSymbol: 'TRXUSDT', sector: 'Major' },
  { ticker: 'BCHUSDT', name: 'Bitcoin Cash', exchange: 'BINANCE', assetClass: 'crypto', precision: 2, tickSize: 0.01, provider: 'binance', binanceSymbol: 'BCHUSDT', sector: 'Major' },
  { ticker: 'ATOMUSDT', name: 'Cosmos', exchange: 'BINANCE', assetClass: 'crypto', precision: 3, tickSize: 0.001, provider: 'binance', binanceSymbol: 'ATOMUSDT', sector: 'Major' },
  { ticker: 'NEARUSDT', name: 'NEAR Protocol', exchange: 'BINANCE', assetClass: 'crypto', precision: 3, tickSize: 0.001, provider: 'binance', binanceSymbol: 'NEARUSDT', sector: 'Major' },
  { ticker: 'UNIUSDT', name: 'Uniswap', exchange: 'BINANCE', assetClass: 'crypto', precision: 3, tickSize: 0.001, provider: 'binance', binanceSymbol: 'UNIUSDT', sector: 'Major' },
  { ticker: 'APTUSDT', name: 'Aptos', exchange: 'BINANCE', assetClass: 'crypto', precision: 4, tickSize: 0.0001, provider: 'binance', binanceSymbol: 'APTUSDT', sector: 'Major' },
  { ticker: 'SUIUSDT', name: 'Sui', exchange: 'BINANCE', assetClass: 'crypto', precision: 4, tickSize: 0.0001, provider: 'binance', binanceSymbol: 'SUIUSDT', sector: 'Major' },
  { ticker: 'TONUSDT', name: 'Toncoin', exchange: 'BINANCE', assetClass: 'crypto', precision: 3, tickSize: 0.001, provider: 'binance', binanceSymbol: 'TONUSDT', sector: 'Major' },
  { ticker: 'SHIBUSDT', name: 'Shiba Inu', exchange: 'BINANCE', assetClass: 'crypto', precision: 8, tickSize: 0.00000001, provider: 'binance', binanceSymbol: 'SHIBUSDT', sector: 'Major' },

  // ── Crypto Large Alts (Binance USDT Spot) ────────────────────────────────
  { ticker: 'AAVEUSDT', name: 'Aave', exchange: 'BINANCE', assetClass: 'crypto', precision: 2, tickSize: 0.01, provider: 'binance', binanceSymbol: 'AAVEUSDT', sector: 'Alt' },
  { ticker: 'FILUSDT', name: 'Filecoin', exchange: 'BINANCE', assetClass: 'crypto', precision: 4, tickSize: 0.0001, provider: 'binance', binanceSymbol: 'FILUSDT', sector: 'Alt' },
  { ticker: 'ICPUSDT', name: 'Internet Computer', exchange: 'BINANCE', assetClass: 'crypto', precision: 3, tickSize: 0.001, provider: 'binance', binanceSymbol: 'ICPUSDT', sector: 'Alt' },
  { ticker: 'INJUSDT', name: 'Injective', exchange: 'BINANCE', assetClass: 'crypto', precision: 3, tickSize: 0.001, provider: 'binance', binanceSymbol: 'INJUSDT', sector: 'Alt' },
  { ticker: 'OPUSDT', name: 'Optimism', exchange: 'BINANCE', assetClass: 'crypto', precision: 4, tickSize: 0.0001, provider: 'binance', binanceSymbol: 'OPUSDT', sector: 'Alt' },
  { ticker: 'ARBUSDT', name: 'Arbitrum', exchange: 'BINANCE', assetClass: 'crypto', precision: 4, tickSize: 0.0001, provider: 'binance', binanceSymbol: 'ARBUSDT', sector: 'Alt' },
  { ticker: 'SEIUSDT', name: 'Sei', exchange: 'BINANCE', assetClass: 'crypto', precision: 5, tickSize: 0.00001, provider: 'binance', binanceSymbol: 'SEIUSDT', sector: 'Alt' },
  { ticker: 'TIAUSDT', name: 'Celestia', exchange: 'BINANCE', assetClass: 'crypto', precision: 4, tickSize: 0.0001, provider: 'binance', binanceSymbol: 'TIAUSDT', sector: 'Alt' },
  { ticker: 'WLDUSDT', name: 'Worldcoin', exchange: 'BINANCE', assetClass: 'crypto', precision: 4, tickSize: 0.0001, provider: 'binance', binanceSymbol: 'WLDUSDT', sector: 'Alt' },
  { ticker: 'PEPEUSDT', name: 'Pepe', exchange: 'BINANCE', assetClass: 'crypto', precision: 8, tickSize: 0.00000001, provider: 'binance', binanceSymbol: 'PEPEUSDT', sector: 'Alt' },
  { ticker: 'FETUSDT', name: 'Fetch.ai', exchange: 'BINANCE', assetClass: 'crypto', precision: 4, tickSize: 0.0001, provider: 'binance', binanceSymbol: 'FETUSDT', sector: 'Alt' },
  { ticker: 'RENDERUSDT', name: 'Render', exchange: 'BINANCE', assetClass: 'crypto', precision: 3, tickSize: 0.001, provider: 'binance', binanceSymbol: 'RENDERUSDT', sector: 'Alt' },
  { ticker: 'IMXUSDT', name: 'Immutable', exchange: 'BINANCE', assetClass: 'crypto', precision: 4, tickSize: 0.0001, provider: 'binance', binanceSymbol: 'IMXUSDT', sector: 'Alt' },
  { ticker: 'GRTUSDT', name: 'The Graph', exchange: 'BINANCE', assetClass: 'crypto', precision: 5, tickSize: 0.00001, provider: 'binance', binanceSymbol: 'GRTUSDT', sector: 'Alt' },
  { ticker: 'SANDUSDT', name: 'The Sandbox', exchange: 'BINANCE', assetClass: 'crypto', precision: 5, tickSize: 0.00001, provider: 'binance', binanceSymbol: 'SANDUSDT', sector: 'Alt' },
  { ticker: 'MANAUSDT', name: 'Decentraland', exchange: 'BINANCE', assetClass: 'crypto', precision: 4, tickSize: 0.0001, provider: 'binance', binanceSymbol: 'MANAUSDT', sector: 'Alt' },
  { ticker: 'AXSUSDT', name: 'Axie Infinity', exchange: 'BINANCE', assetClass: 'crypto', precision: 3, tickSize: 0.001, provider: 'binance', binanceSymbol: 'AXSUSDT', sector: 'Alt' },
  { ticker: 'ETCUSDT', name: 'Ethereum Classic', exchange: 'BINANCE', assetClass: 'crypto', precision: 2, tickSize: 0.01, provider: 'binance', binanceSymbol: 'ETCUSDT', sector: 'Alt' },
  { ticker: 'XLMUSDT', name: 'Stellar', exchange: 'BINANCE', assetClass: 'crypto', precision: 4, tickSize: 0.0001, provider: 'binance', binanceSymbol: 'XLMUSDT', sector: 'Alt' },
  { ticker: 'ALGOUSDT', name: 'Algorand', exchange: 'BINANCE', assetClass: 'crypto', precision: 4, tickSize: 0.0001, provider: 'binance', binanceSymbol: 'ALGOUSDT', sector: 'Alt' },

  // ── Forex (FX Spot via Yahoo =X with 60m -> 1D daily aggregation) ────────
  { ticker: 'EURUSD', name: 'Euro / US Dollar', exchange: 'FX', assetClass: 'forex', precision: 5, tickSize: 0.00001, provider: 'yahoo', yahooSymbol: 'EURUSD=X', sector: 'Major' },
  { ticker: 'GBPUSD', name: 'British Pound / US Dollar', exchange: 'FX', assetClass: 'forex', precision: 5, tickSize: 0.00001, provider: 'yahoo', yahooSymbol: 'GBPUSD=X', sector: 'Major' },
  { ticker: 'USDJPY', name: 'US Dollar / Japanese Yen', exchange: 'FX', assetClass: 'forex', precision: 3, tickSize: 0.001, provider: 'yahoo', yahooSymbol: 'USDJPY=X', sector: 'Major' },
  { ticker: 'USDCHF', name: 'US Dollar / Swiss Franc', exchange: 'FX', assetClass: 'forex', precision: 5, tickSize: 0.00001, provider: 'yahoo', yahooSymbol: 'USDCHF=X', sector: 'Major' },
  { ticker: 'AUDUSD', name: 'Australian Dollar / US Dollar', exchange: 'FX', assetClass: 'forex', precision: 5, tickSize: 0.00001, provider: 'yahoo', yahooSymbol: 'AUDUSD=X', sector: 'Major' },
  { ticker: 'NZDUSD', name: 'New Zealand Dollar / US Dollar', exchange: 'FX', assetClass: 'forex', precision: 5, tickSize: 0.00001, provider: 'yahoo', yahooSymbol: 'NZDUSD=X', sector: 'Major' },
  { ticker: 'USDCAD', name: 'US Dollar / Canadian Dollar', exchange: 'FX', assetClass: 'forex', precision: 5, tickSize: 0.00001, provider: 'yahoo', yahooSymbol: 'USDCAD=X', sector: 'Major' },
  { ticker: 'EURGBP', name: 'Euro / British Pound', exchange: 'FX', assetClass: 'forex', precision: 5, tickSize: 0.00001, provider: 'yahoo', yahooSymbol: 'EURGBP=X', sector: 'Cross' },
  { ticker: 'EURJPY', name: 'Euro / Japanese Yen', exchange: 'FX', assetClass: 'forex', precision: 3, tickSize: 0.001, provider: 'yahoo', yahooSymbol: 'EURJPY=X', sector: 'Cross' },
  { ticker: 'GBPJPY', name: 'British Pound / Japanese Yen', exchange: 'FX', assetClass: 'forex', precision: 3, tickSize: 0.001, provider: 'yahoo', yahooSymbol: 'GBPJPY=X', sector: 'Cross' },
  { ticker: 'AUDJPY', name: 'Australian Dollar / Japanese Yen', exchange: 'FX', assetClass: 'forex', precision: 3, tickSize: 0.001, provider: 'yahoo', yahooSymbol: 'AUDJPY=X', sector: 'Cross' },
  { ticker: 'CADJPY', name: 'Canadian Dollar / Japanese Yen', exchange: 'FX', assetClass: 'forex', precision: 3, tickSize: 0.001, provider: 'yahoo', yahooSymbol: 'CADJPY=X', sector: 'Cross' },
  { ticker: 'CHFJPY', name: 'Swiss Franc / Japanese Yen', exchange: 'FX', assetClass: 'forex', precision: 3, tickSize: 0.001, provider: 'yahoo', yahooSymbol: 'CHFJPY=X', sector: 'Cross' },
  { ticker: 'NZDJPY', name: 'New Zealand Dollar / Japanese Yen', exchange: 'FX', assetClass: 'forex', precision: 3, tickSize: 0.001, provider: 'yahoo', yahooSymbol: 'NZDJPY=X', sector: 'Cross' },
  { ticker: 'EURAUD', name: 'Euro / Australian Dollar', exchange: 'FX', assetClass: 'forex', precision: 5, tickSize: 0.00001, provider: 'yahoo', yahooSymbol: 'EURAUD=X', sector: 'Cross' },
  { ticker: 'EURCAD', name: 'Euro / Canadian Dollar', exchange: 'FX', assetClass: 'forex', precision: 5, tickSize: 0.00001, provider: 'yahoo', yahooSymbol: 'EURCAD=X', sector: 'Cross' },
  { ticker: 'EURCHF', name: 'Euro / Swiss Franc', exchange: 'FX', assetClass: 'forex', precision: 5, tickSize: 0.00001, provider: 'yahoo', yahooSymbol: 'EURCHF=X', sector: 'Cross' },
  { ticker: 'EURNZD', name: 'Euro / New Zealand Dollar', exchange: 'FX', assetClass: 'forex', precision: 5, tickSize: 0.00001, provider: 'yahoo', yahooSymbol: 'EURNZD=X', sector: 'Cross' },
  { ticker: 'GBPAUD', name: 'British Pound / Australian Dollar', exchange: 'FX', assetClass: 'forex', precision: 5, tickSize: 0.00001, provider: 'yahoo', yahooSymbol: 'GBPAUD=X', sector: 'Cross' },
  { ticker: 'GBPCAD', name: 'British Pound / Canadian Dollar', exchange: 'FX', assetClass: 'forex', precision: 5, tickSize: 0.00001, provider: 'yahoo', yahooSymbol: 'GBPCAD=X', sector: 'Cross' },
  { ticker: 'GBPCHF', name: 'British Pound / Swiss Franc', exchange: 'FX', assetClass: 'forex', precision: 5, tickSize: 0.00001, provider: 'yahoo', yahooSymbol: 'GBPCHF=X', sector: 'Cross' },
  { ticker: 'GBPNZD', name: 'British Pound / New Zealand Dollar', exchange: 'FX', assetClass: 'forex', precision: 5, tickSize: 0.00001, provider: 'yahoo', yahooSymbol: 'GBPNZD=X', sector: 'Cross' },
  { ticker: 'AUDCAD', name: 'Australian Dollar / Canadian Dollar', exchange: 'FX', assetClass: 'forex', precision: 5, tickSize: 0.00001, provider: 'yahoo', yahooSymbol: 'AUDCAD=X', sector: 'Cross' },
  { ticker: 'AUDCHF', name: 'Australian Dollar / Swiss Franc', exchange: 'FX', assetClass: 'forex', precision: 5, tickSize: 0.00001, provider: 'yahoo', yahooSymbol: 'AUDCHF=X', sector: 'Cross' },
  { ticker: 'AUDNZD', name: 'Australian Dollar / New Zealand Dollar', exchange: 'FX', assetClass: 'forex', precision: 5, tickSize: 0.00001, provider: 'yahoo', yahooSymbol: 'AUDNZD=X', sector: 'Cross' },
  { ticker: 'CADCHF', name: 'Canadian Dollar / Swiss Franc', exchange: 'FX', assetClass: 'forex', precision: 5, tickSize: 0.00001, provider: 'yahoo', yahooSymbol: 'CADCHF=X', sector: 'Cross' },
  { ticker: 'NZDCAD', name: 'New Zealand Dollar / Canadian Dollar', exchange: 'FX', assetClass: 'forex', precision: 5, tickSize: 0.00001, provider: 'yahoo', yahooSymbol: 'NZDCAD=X', sector: 'Cross' },
  { ticker: 'NZDCHF', name: 'New Zealand Dollar / Swiss Franc', exchange: 'FX', assetClass: 'forex', precision: 5, tickSize: 0.00001, provider: 'yahoo', yahooSymbol: 'NZDCHF=X', sector: 'Cross' },
  { ticker: 'USDSEK', name: 'US Dollar / Swedish Krona', exchange: 'FX', assetClass: 'forex', precision: 4, tickSize: 0.0001, provider: 'yahoo', yahooSymbol: 'USDSEK=X', sector: 'Exotic' },
  { ticker: 'USDNOK', name: 'US Dollar / Norwegian Krone', exchange: 'FX', assetClass: 'forex', precision: 4, tickSize: 0.0001, provider: 'yahoo', yahooSymbol: 'USDNOK=X', sector: 'Exotic' },
  { ticker: 'USDDKK', name: 'US Dollar / Danish Krone', exchange: 'FX', assetClass: 'forex', precision: 4, tickSize: 0.0001, provider: 'yahoo', yahooSymbol: 'USDDKK=X', sector: 'Exotic' },
  { ticker: 'USDSGD', name: 'US Dollar / Singapore Dollar', exchange: 'FX', assetClass: 'forex', precision: 5, tickSize: 0.00001, provider: 'yahoo', yahooSymbol: 'USDSGD=X', sector: 'Exotic' },
  { ticker: 'USDHKD', name: 'US Dollar / Hong Kong Dollar', exchange: 'FX', assetClass: 'forex', precision: 5, tickSize: 0.00001, provider: 'yahoo', yahooSymbol: 'USDHKD=X', sector: 'Exotic' },
  { ticker: 'USDMXN', name: 'US Dollar / Mexican Peso', exchange: 'FX', assetClass: 'forex', precision: 4, tickSize: 0.0001, provider: 'yahoo', yahooSymbol: 'USDMXN=X', sector: 'Exotic' },
  { ticker: 'USDZAR', name: 'US Dollar / South African Rand', exchange: 'FX', assetClass: 'forex', precision: 4, tickSize: 0.0001, provider: 'yahoo', yahooSymbol: 'USDZAR=X', sector: 'Exotic' },
  { ticker: 'USDTRY', name: 'US Dollar / Turkish Lira', exchange: 'FX', assetClass: 'forex', precision: 4, tickSize: 0.0001, provider: 'yahoo', yahooSymbol: 'USDTRY=X', sector: 'Exotic' },

  // ── Metals ───────────────────────────────────────────────────────────────
  { ticker: 'XAUUSD', name: 'Gold', exchange: 'COMEX', assetClass: 'metals', precision: 2, tickSize: 0.01, provider: 'yahoo', yahooSymbol: 'GC=F', sector: 'Precious' },
  { ticker: 'XAGUSD', name: 'Silver', exchange: 'COMEX', assetClass: 'metals', precision: 3, tickSize: 0.001, provider: 'yahoo', yahooSymbol: 'SI=F', sector: 'Precious' },

  // ── Indices ──────────────────────────────────────────────────────────────
  { ticker: 'DXY', name: 'US Dollar Index', exchange: 'ICE', assetClass: 'indices', precision: 3, tickSize: 0.001, provider: 'yahoo', yahooSymbol: 'DX-Y.NYB', sector: 'FX Index' },
  { ticker: 'US30', name: 'Dow Jones 30', exchange: 'CME', assetClass: 'indices', precision: 1, tickSize: 1, provider: 'yahoo', yahooSymbol: 'YM=F', sector: 'US' },
  { ticker: 'US100', name: 'Nasdaq 100', exchange: 'CME', assetClass: 'indices', precision: 2, tickSize: 0.25, provider: 'yahoo', yahooSymbol: 'NQ=F', sector: 'US' },
  { ticker: 'US500', name: 'S&P 500', exchange: 'CME', assetClass: 'indices', precision: 2, tickSize: 0.25, provider: 'yahoo', yahooSymbol: 'ES=F', sector: 'US' },
  { ticker: 'DE40', name: 'DAX 40', exchange: 'INDEX', assetClass: 'indices', precision: 1, tickSize: 0.1, provider: 'yahoo', yahooSymbol: '^GDAXI', sector: 'Europe' },
  { ticker: 'UK100', name: 'FTSE 100', exchange: 'INDEX', assetClass: 'indices', precision: 1, tickSize: 0.1, provider: 'yahoo', yahooSymbol: '^FTSE', sector: 'Europe' },
  { ticker: 'JP225', name: 'Nikkei 225', exchange: 'CME', assetClass: 'indices', precision: 1, tickSize: 5, provider: 'yahoo', yahooSymbol: 'NKD=F', sector: 'Asia' },
];

export const SYMBOL_MAP: Record<string, SymbolInfo> = Object.fromEntries(
  SYMBOLS.map((s) => [s.ticker, s])
);

/**
 * Returns symbol metadata without ever silently substituting another symbol.
 */
export function getSymbolInfo(ticker: string): SymbolInfo {
  const found = SYMBOL_MAP[ticker];
  if (found) return found;
  return {
    ticker,
    name: ticker,
    exchange: '—',
    assetClass: 'forex',
    precision: 2,
    tickSize: 0.01,
    provider: 'yahoo',
  };
}

export function formatPrice(price: number, ticker?: string): string {
  if (!Number.isFinite(price)) return '—';
  const info = ticker ? SYMBOL_MAP[ticker] : undefined;
  const precision =
    info?.precision ??
    (Math.abs(price) < 0.001 ? 8 : Math.abs(price) < 0.1 ? 5 : Math.abs(price) < 2 ? 4 : Math.abs(price) < 50 ? 3 : 2);
  return price.toFixed(precision);
}

export function formatCompactVolume(vol: number): string {
  if (!Number.isFinite(vol)) return '0';
  if (vol >= 1e9) return `${(vol / 1e9).toFixed(2)}B`;
  if (vol >= 1e6) return `${(vol / 1e6).toFixed(2)}M`;
  if (vol >= 1e3) return `${(vol / 1e3).toFixed(1)}K`;
  return vol.toFixed(0);
}

export function fuzzySearchSymbols(
  query: string,
  assetFilter: AssetClass | 'all' = 'all',
  excludeTickers?: ReadonlySet<string>
): SymbolInfo[] {
  const q = query.trim().toLowerCase();
  const base = SYMBOLS.filter((s) => {
    if (excludeTickers?.has(s.ticker)) return false;
    if (assetFilter !== 'all' && s.assetClass !== assetFilter) return false;
    return true;
  });
  if (!q) return base;

  return base
    .map((s) => {
      const ticker = s.ticker.toLowerCase();
      const name = s.name.toLowerCase();
      const tag = ASSET_CLASS_TAG[s.assetClass].toLowerCase();
      let score = 0;
      if (ticker === q) score = 120;
      else if (ticker.startsWith(q)) score = 95;
      else if (name.startsWith(q)) score = 85;
      else if (ticker.includes(q)) score = 70;
      else if (name.includes(q)) score = 60;
      else if (tag === q || tag.startsWith(q)) score = 35;
      else {
        let qi = 0;
        for (let i = 0; i < ticker.length && qi < q.length; i++) {
          if (ticker[i] === q[qi]) qi++;
        }
        if (qi === q.length) score = 20;
      }
      return { symbol: s, score };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((item) => item.symbol);
}
