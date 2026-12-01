# Kestrel Charts — Architecture & Developer Guide

## 1. High-Level Architecture

Kestrel Charts is built around a **zero-DOM, high-DPI HTML5 Canvas 2D charting core** decoupled from React UI state so free two-axis panning, cursor-anchored 2D zoom, 2D momentum inertia, Web Worker technical analysis, and multi-chart crosshair syncing sustain 60–120 fps even with **100,000+ real historical bars**.

```
src/
├── types/chart.ts              # Strongly-typed domain schema (OHLCV, Indicators, Drawings, Templates, Scripts)
├── workers/
│   └── quantWorker.ts          # Dedicated Web Worker for off-thread indicators & VPVR Volume Profile
├── engine/
│   ├── symbols.ts              # Multi-asset instrument catalog (41 real Binance & Yahoo Finance symbols)
│   ├── dataProviders.ts        # RealMarketDataHub: real Binance WS/REST + Yahoo proxy + progressive endTime backfill
│   ├── quantWorkerClient.ts    # Async Web Worker bridge with automatic fast-path & fallback
│   ├── indicators.ts           # 62 Float64Array-accelerated technical indicators & templates
│   ├── drawings.ts             # 22 interactive vector drawing tools + hit-testing + templates
│   └── scriptEngine.ts         # Sandboxed KestrelScript DSL linter, runtime & quantitative backtester
├── store/
│   └── useWorkspaceStore.ts    # Zustand workspace store + zero-rerender SyncBus for 120fps crosshairs
└── components/
    ├── ChartCanvas.tsx         # Custom HTML5 Canvas engine (free 2D pan/zoom, 8 series, multi-pane, VPVR)
    ├── TopToolbar.tsx          # Compact workspace bar (symbol, timeframes, layout, linking, PNG export)
    ├── DrawingToolbar.tsx      # Left vector tool rail with flyout sub-menus & magnet mode
    ├── RightSidebar.tsx        # Watchlists, real-time alerts, Object Tree (lock/hide/delete/reorder), macro wire
    ├── BottomDrawer.tsx        # KestrelScript IDE, strategy backtester, screener, paper trading desk
    ├── IndicatorScrubPopover.tsx # Live parameter scrubbing controls
    └── WorkspaceModals.tsx     # Symbol search, 62-indicator library, alerts, theme customizer, AI Quant
server.ts                       # Express API + strict allowlisted Binance/Yahoo proxies + snapshots + Gemini AI
```

## 2. Two-Axis Panning & Cursor-Anchored Zoom Math

- **Free 2D Panning**: Dragging the main canvas simultaneously tracks `dx` (time offset via `rightOffset = dragStartOffset + dx / barSpacing`) and `dy` (price shift via `shiftPriceRangeByPixels` in both Linear and Logarithmic price spaces). Once vertical drag exceeds 2px, `autoScale` unlocks cleanly and the chart glides 1:1 with the pointer on both axes.
- **2D Momentum Physics**: Pointer velocities (`velocityX`, `velocityY`) are exponentially smoothed during drags and decayed (`* 0.91` per frame) inside the single `requestAnimationFrame` loop.
- **Cursor-Anchored Zoom**: Wheel and trackpad pinch zoom keep the exact bar under `mouseX` AND the exact price under `mouseY` stationary (`zoomPriceRangeAroundAnchor` in linear or log space).
- **Double-Click Resets**: Double-clicking the right price axis restores auto-scale; double-clicking the bottom time axis resets time spacing/offset; double-clicking the main canvas resets both.

## 3. Data Integrity & Real-Time Feeds

- **100% Real Market Data**: Zero synthetic, simulated, or hallucinated OHLCV bars exist anywhere in the codebase.
- **Crypto (Binance)**: Historical bars via server proxy `/api/market/klines` with `endTime` progressive paging (supporting up to 100,000+ real bars) + live WebSocket kline and `@miniTicker` streams.
- **Stocks, Forex, Futures, Indices, Commodities (Yahoo Finance)**: Real OHLCV history (with server-side 4h aggregation from real 60m bars and historical paging) + real live quotes via `/api/market/quotes`.
- **Zero-Rerender Live Ticks**: Incoming WebSocket bar updates mutate `barsRef.current` in place, update OHLCV legend DOM nodes directly via refs, and invalidate `dirtyRef` without triggering React component re-renders.

## 4. How to Add a New Technical Indicator

1. Open `src/engine/indicators.ts`.
2. Add an `IndicatorDefinition` entry to `INDICATOR_DEFINITIONS` with `id`, `name`, `shortName`, `category`, `overlay`, `params`, and `defaultColors`.
3. Add a matching `case '<id>':` block inside `computeIndicator(bars, inst)` returning `Float64Array` series.
4. Because `src/workers/quantWorker.ts` imports `computeIndicator` directly, every new indicator automatically executes off-thread in the Web Worker and appears in the Indicator Library modal, Favorites, Object Tree, and live scrubber.
