import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  Camera,
  Check,
  ChevronDown,
  Columns2,
  Grid2x2,
  Keyboard,
  LayoutGrid,
  Link2,
  Moon,
  Pencil,
  Rewind,
  Rows2,
  Save,
  Search,
  Settings,
  Share2,
  SlidersHorizontal,
  Sparkles,
  Square,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { AssetClass, ChartSeriesType, LayoutMode, PaneViewportSnapshot, SymbolInfo, Timeframe } from '../types/chart';
import { ASSET_CLASS_GROUP_LABEL, ASSET_CLASS_TAG, fuzzySearchSymbols, SYMBOLS } from '../engine/symbols';
import { useWorkspaceStore } from '../store/useWorkspaceStore';
import { chartCanvasRegistry, chartViewportRegistry } from './ChartCanvas';
import { PWAInstallButton } from './PWAInstallButton';

const MAX_VISIBLE_SYMBOL_ROWS = 60;
const SYMBOL_GROUP_ORDER: AssetClass[] = ['crypto', 'forex', 'metals', 'indices'];
const EMPTY_GROUP_CAPS: Record<AssetClass, number> = {
  crypto: 20,
  forex: 28,
  metals: 2,
  indices: 7,
};

const TAG_BADGE_CLASSES: Record<AssetClass, string> = {
  crypto: 'bg-amber-500/12 text-amber-600 dark:text-amber-400 border-amber-500/25',
  forex: 'bg-sky-500/12 text-sky-600 dark:text-sky-400 border-sky-500/25',
  metals: 'bg-yellow-500/15 text-yellow-700 dark:text-yellow-300 border-yellow-500/30',
  indices: 'bg-violet-500/12 text-violet-600 dark:text-violet-400 border-violet-500/25',
};

const TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '30m', '1h', '4h', '1D', '1W'];

const SERIES_TYPES: { id: ChartSeriesType; label: string }[] = [
  { id: 'candles', label: 'Candlesticks' },
  { id: 'hollow', label: 'Hollow Candles' },
  { id: 'heikinAshi', label: 'Heikin Ashi' },
  { id: 'bar', label: 'OHLC Bars' },
  { id: 'line', label: 'Line' },
  { id: 'area', label: 'Area' },
  { id: 'baseline', label: 'Baseline' },
  { id: 'footprint', label: 'Footprint (Order Flow)' },
];

export const TopToolbar: React.FC = () => {
  const activeChartId = useWorkspaceStore((s) => s.activeChartId);
  const charts = useWorkspaceStore((s) => s.charts);
  const layoutMode = useWorkspaceStore((s) => s.layoutMode);
  const linkSettings = useWorkspaceStore((s) => s.linkSettings);
  const theme = useWorkspaceStore((s) => s.theme);
  const savedLayouts = useWorkspaceStore((s) => s.savedLayouts);
  const barCountLimit = useWorkspaceStore((s) => s.barCountLimit);
  const indicatorPanelOpen = useWorkspaceStore((s) => s.indicatorModalOpen);
  const symbolSearchOpen = useWorkspaceStore((s) => s.symbolSearchOpen);
  const unavailableSymbols = useWorkspaceStore((s) => s.unavailableSymbols);

  const setSymbol = useWorkspaceStore((s) => s.setSymbol);
  const setTimeframe = useWorkspaceStore((s) => s.setTimeframe);
  const setSeriesType = useWorkspaceStore((s) => s.setSeriesType);
  const toggleChartFlag = useWorkspaceStore((s) => s.toggleChartFlag);
  const setLayoutMode = useWorkspaceStore((s) => s.setLayoutMode);
  const setLinkSetting = useWorkspaceStore((s) => s.setLinkSetting);
  const setTheme = useWorkspaceStore((s) => s.setTheme);
  const setModal = useWorkspaceStore((s) => s.setModal);
  const saveWorkspaceLayout = useWorkspaceStore((s) => s.saveWorkspaceLayout);
  const loadWorkspaceLayout = useWorkspaceStore((s) => s.loadWorkspaceLayout);
  const renameWorkspaceLayout = useWorkspaceStore((s) => s.renameWorkspaceLayout);
  const deleteWorkspaceLayout = useWorkspaceStore((s) => s.deleteWorkspaceLayout);
  const setBarCountLimit = useWorkspaceStore((s) => s.setBarCountLimit);
  const showToast = useWorkspaceStore((s) => s.showToast);
  const replay = useWorkspaceStore((s) => s.replay);
  const startBarReplay = useWorkspaceStore((s) => s.startBarReplay);
  const exitBarReplay = useWorkspaceStore((s) => s.exitBarReplay);

  const activePane = charts.find((c) => c.id === activeChartId) ?? charts[0];

  const [openMenu, setOpenMenu] = useState<'series' | 'layout' | 'snapshot' | null>(null);
  const [symQuery, setSymQuery] = useState('');
  const [symFilter, setSymFilter] = useState<AssetClass | 'all'>('all');
  const [symHighlight, setSymHighlight] = useState(0);
  const [askingSaveName, setAskingSaveName] = useState(false);
  const [layoutName, setLayoutName] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const symBoxRef = useRef<HTMLDivElement | null>(null);
  const symInputRef = useRef<HTMLInputElement | null>(null);

  const unavailableSet = useMemo(() => new Set(unavailableSymbols), [unavailableSymbols]);

  const { groupedEmptySections, flatVisibleSymbols, totalMatchCount } = useMemo(() => {
    const trimmed = symQuery.trim();
    if (!trimmed && symFilter === 'all') {
      const sections: { assetClass: AssetClass; label: string; items: SymbolInfo[]; totalInGroup: number }[] = [];
      const flat: SymbolInfo[] = [];
      let totalAll = 0;
      for (const cls of SYMBOL_GROUP_ORDER) {
        const allInGroup = SYMBOLS.filter((s) => s.assetClass === cls && !unavailableSet.has(s.ticker));
        totalAll += allInGroup.length;
        if (allInGroup.length === 0) continue;
        const remaining = MAX_VISIBLE_SYMBOL_ROWS - flat.length;
        const cap = Math.min(EMPTY_GROUP_CAPS[cls], remaining);
        const items = allInGroup.slice(0, cap);
        if (items.length > 0) {
          sections.push({
            assetClass: cls,
            label: ASSET_CLASS_GROUP_LABEL[cls],
            items,
            totalInGroup: allInGroup.length,
          });
          flat.push(...items);
        }
      }
      return { groupedEmptySections: sections, flatVisibleSymbols: flat, totalMatchCount: totalAll };
    }

    const matches = fuzzySearchSymbols(trimmed, symFilter, unavailableSet);
    const capped = matches.slice(0, symFilter === 'all' ? MAX_VISIBLE_SYMBOL_ROWS : 100);
    return { groupedEmptySections: null, flatVisibleSymbols: capped, totalMatchCount: matches.length };
  }, [symQuery, symFilter, unavailableSet]);

  useEffect(() => {
    if (symbolSearchOpen) {
      setOpenMenu(null);
      setSymHighlight(0);
      requestAnimationFrame(() => {
        symInputRef.current?.focus();
        symInputRef.current?.select();
      });
    } else {
      setSymQuery('');
      setSymFilter('all');
    }
  }, [symbolSearchOpen]);

  useEffect(() => {
    setSymHighlight(0);
  }, [symQuery, symFilter]);

  useEffect(() => {
    const close = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
        setAskingSaveName(false);
        setRenamingId(null);
        setConfirmDeleteId(null);
      }
      if (symBoxRef.current && !symBoxRef.current.contains(e.target as Node)) {
        setModal('symbolSearchOpen', false);
      }
    };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [setModal]);

  const selectSymbolForActiveChart = (ticker: string) => {
    setSymbol(ticker, activePane.id, false);
    setModal('symbolSearchOpen', false);
    setSymQuery('');
    setSymFilter('all');
  };

  const capturePaneViewports = (): Record<string, PaneViewportSnapshot> => {
    const out: Record<string, PaneViewportSnapshot> = {};
    for (const c of charts) {
      const getter = chartViewportRegistry.get(c.id);
      if (getter) {
        out[c.id] = getter();
      }
    }
    return out;
  };

  const handleSaveLayout = () => {
    const trimmed = layoutName.trim();
    if (!trimmed) return;
    saveWorkspaceLayout(trimmed, capturePaneViewports());
    setLayoutName('');
    setAskingSaveName(false);
    showToast(`Saved layout "${trimmed}"`);
  };

  const handleExportPng = () => {
    const canvas = chartCanvasRegistry.get(activePane.id);
    if (!canvas) return;
    const url = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `kestrel_${activePane.symbol}_${activePane.timeframe}_${Date.now()}.png`;
    a.click();
    showToast(`Exported ${activePane.symbol} chart as PNG`);
    setOpenMenu(null);
  };

  const handleShareSnapshot = async () => {
    try {
      const payload = {
        layoutMode,
        charts: charts.map((c) => ({ ...c, customScriptOutputs: undefined })),
        linkSettings,
      };
      const res = await fetch('/api/snapshots', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        const data = (await res.json()) as { id: string };
        const shareUrl = `${window.location.origin}${window.location.pathname}?snap=${encodeURIComponent(data.id)}`;
        await navigator.clipboard?.writeText(shareUrl);
        showToast('Shareable snapshot link copied to clipboard');
      } else {
        showToast('Could not create snapshot link');
      }
    } catch {
      showToast('Could not create snapshot link');
    }
    setOpenMenu(null);
  };

  const cycleTheme = () => {
    if (theme === 'dark') setTheme('light');
    else if (theme === 'light') setTheme('high-contrast');
    else setTheme('dark');
  };

  return (
    <header
      ref={menuRef}
      className="h-11 shrink-0 flex items-center justify-between gap-1.5 px-2.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11161F] text-xs select-none z-30 flex-nowrap"
    >
      {/* Left Zone: Brand + Symbol + Timeframes + Chart Type + Indicators (strictly single-row, zero wrap) */}
      <div className="flex items-center gap-1 min-w-0 flex-nowrap">
        {/* Wordmark */}
        <div className="flex items-center gap-1.5 pr-2 mr-0.5 border-r border-slate-200 dark:border-slate-800 shrink-0">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M3 17L9 11L13 15L21 6" stroke="#3B82F6" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M16 6H21V11" stroke="#0ECB81" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span className="hidden sm:inline font-bold text-sm tracking-tight text-slate-900 dark:text-slate-50 whitespace-nowrap">
            Kestrel
          </span>
        </div>

        {/* Live Inline Symbol Search Box & Grouped Dropdown */}
        <div ref={symBoxRef} className="relative shrink-0">
          {symbolSearchOpen ? (
            <div className="flex items-center gap-1.5 px-2 py-1 rounded-md border border-blue-500 bg-slate-50 dark:bg-[#0B0E14] w-32 sm:w-40">
              <Search className="w-3.5 h-3.5 text-blue-500 shrink-0" />
              <input
                ref={symInputRef}
                type="text"
                value={symQuery}
                onChange={(e) => setSymQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setSymHighlight((idx) =>
                      flatVisibleSymbols.length > 0 ? Math.min(flatVisibleSymbols.length - 1, idx + 1) : 0
                    );
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setSymHighlight((idx) => Math.max(0, idx - 1));
                  } else if (e.key === 'Enter') {
                    e.preventDefault();
                    const pick = flatVisibleSymbols[symHighlight] ?? flatVisibleSymbols[0];
                    if (pick) selectSymbolForActiveChart(pick.ticker);
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    setModal('symbolSearchOpen', false);
                  }
                }}
                placeholder={activePane.symbol}
                aria-label="Search symbols"
                className="w-full min-w-0 bg-transparent text-xs font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 outline-none"
              />
              {symQuery && (
                <button
                  onClick={() => {
                    setSymQuery('');
                    symInputRef.current?.focus();
                  }}
                  className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 shrink-0"
                  aria-label="Clear symbol search"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          ) : (
            <button
              onClick={() => setModal('symbolSearchOpen', true)}
              className="flex items-center gap-1.5 px-2 py-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold transition-colors whitespace-nowrap shrink-0"
              title="Search symbols (Ctrl+K)"
            >
              <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span className="font-mono">{activePane.symbol}</span>
            </button>
          )}

          {symbolSearchOpen && (
            <div className="absolute left-0 top-9 w-80 sm:w-96 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#161C27] shadow-2xl z-50 overflow-hidden flex flex-col">
              {/* Group filter bar */}
              <div className="flex items-center gap-1 px-2.5 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#11161F]">
                {(['all', 'crypto', 'forex', 'metals', 'indices'] as const).map((cls) => (
                  <button
                    key={cls}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setSymFilter(cls)}
                    className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors ${
                      symFilter === cls
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                    }`}
                  >
                    {cls === 'all' ? 'All' : ASSET_CLASS_GROUP_LABEL[cls]}
                  </button>
                ))}
              </div>

              {/* Scrollable symbol rows (capped at 50 visible rows) */}
              <div className="max-h-96 overflow-y-auto">
                {flatVisibleSymbols.length === 0 ? (
                  <div className="px-4 py-8 text-center text-xs text-slate-500">
                    No matching symbols for "{symQuery.trim()}"
                  </div>
                ) : groupedEmptySections ? (
                  (() => {
                    let rowCursor = 0;
                    return groupedEmptySections.map((sec) => (
                      <div key={sec.assetClass}>
                        <div className="sticky top-0 z-10 flex items-center justify-between px-3 py-1 bg-slate-100/95 dark:bg-[#10151E]/95 border-y border-slate-200/70 dark:border-slate-800/90 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                          <span>{sec.label}</span>
                          <span className="font-mono font-normal">
                            {sec.items.length < sec.totalInGroup
                              ? `${sec.items.length} of ${sec.totalInGroup}`
                              : sec.totalInGroup}
                          </span>
                        </div>
                        {sec.items.map((s) => {
                          const idx = rowCursor++;
                          const isHighlighted = idx === symHighlight;
                          const isCurrent = s.ticker === activePane.symbol;
                          return (
                            <button
                              key={s.ticker}
                              onMouseEnter={() => setSymHighlight(idx)}
                              onClick={() => selectSymbolForActiveChart(s.ticker)}
                              className={`w-full flex items-center justify-between gap-2 px-3 py-1.5 text-left transition-colors ${
                                isHighlighted
                                  ? 'bg-blue-600/12 dark:bg-blue-500/15'
                                  : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                              }`}
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className={`font-mono text-xs font-semibold shrink-0 ${
                                    isCurrent
                                      ? 'text-blue-600 dark:text-blue-400'
                                      : 'text-slate-900 dark:text-slate-100'
                                  }`}
                                >
                                  {s.ticker}
                                </span>
                                <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                  {s.name}
                                </span>
                              </div>
                              <span
                                className={`shrink-0 px-1.5 py-0.5 rounded border text-[10px] font-medium leading-none ${TAG_BADGE_CLASSES[s.assetClass]}`}
                              >
                                {ASSET_CLASS_TAG[s.assetClass]}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    ));
                  })()
                ) : (
                  <div className="divide-y divide-slate-200/60 dark:divide-slate-800/70">
                    {flatVisibleSymbols.map((s, idx) => {
                      const isHighlighted = idx === symHighlight;
                      const isCurrent = s.ticker === activePane.symbol;
                      return (
                        <button
                          key={s.ticker}
                          onMouseEnter={() => setSymHighlight(idx)}
                          onClick={() => selectSymbolForActiveChart(s.ticker)}
                          className={`w-full flex items-center justify-between gap-2 px-3 py-1.5 text-left transition-colors ${
                            isHighlighted
                              ? 'bg-blue-600/12 dark:bg-blue-500/15'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`font-mono text-xs font-semibold shrink-0 ${
                                isCurrent
                                  ? 'text-blue-600 dark:text-blue-400'
                                  : 'text-slate-900 dark:text-slate-100'
                              }`}
                            >
                              {s.ticker}
                            </span>
                            <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              {s.name}
                            </span>
                          </div>
                          <span
                            className={`shrink-0 px-1.5 py-0.5 rounded border text-[10px] font-medium leading-none ${TAG_BADGE_CLASSES[s.assetClass]}`}
                          >
                            {ASSET_CLASS_TAG[s.assetClass]}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Subtle footer showing row cap */}
              <div className="px-3 py-1.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#11161F] flex items-center justify-between text-[10px] text-slate-500">
                <span>
                  Showing {flatVisibleSymbols.length} of {totalMatchCount} symbols
                </span>
                <span className="font-mono">Enter to load · Esc</span>
              </div>
            </div>
          )}
        </div>

        <div className="w-px h-5 bg-slate-200 dark:bg-slate-800 mx-0.5 shrink-0" />

        {/* Timeframe Selector (single row, horizontally scrollable if viewport is very narrow — never wraps over symbol) */}
        <div className="flex items-center gap-0.5 flex-nowrap overflow-x-auto no-scrollbar min-w-0">
          {TIMEFRAMES.map((tf) => (
            <button
              key={tf}
              onClick={() => setTimeframe(tf)}
              className={`px-1.5 sm:px-2 py-1 rounded font-mono text-[11px] transition-colors whitespace-nowrap shrink-0 ${
                activePane.timeframe === tf
                  ? 'bg-blue-600 text-white font-semibold'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {tf}
            </button>
          ))}
        </div>

        <div className="w-px h-5 bg-slate-200 dark:bg-slate-800 mx-0.5 shrink-0" />

        {/* Chart Series Type + VPVR (stays on same single row) */}
        <div className="relative shrink-0">
          <button
            onClick={() => setOpenMenu(openMenu === 'series' ? null : 'series')}
            className="flex items-center gap-1 px-2 py-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0"
            title="Chart series style & volume profile"
          >
            <BarChart3 className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
            <span className="hidden xl:inline">
              {SERIES_TYPES.find((t) => t.id === activePane.seriesType)?.label}
            </span>
            <ChevronDown className="w-3 h-3 text-slate-400 shrink-0" />
          </button>

          {openMenu === 'series' && (
            <div className="absolute left-0 top-9 w-52 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#161C27] shadow-xl p-1.5 z-50">
              {SERIES_TYPES.map((st) => (
                <button
                  key={st.id}
                  onClick={() => {
                    setSeriesType(st.id);
                    setOpenMenu(null);
                  }}
                  className={`w-full text-left px-2.5 py-1.5 rounded text-xs transition-colors ${
                    activePane.seriesType === st.id
                      ? 'bg-blue-600/15 text-blue-600 dark:text-blue-400 font-medium'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {st.label}
                </button>
              ))}
              <div className="my-1.5 border-t border-slate-200 dark:border-slate-800" />
              <label className="flex items-center justify-between px-2.5 py-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer text-slate-700 dark:text-slate-200">
                <span>Volume Bars</span>
                <input
                  type="checkbox"
                  checked={activePane.showVolume}
                  onChange={() => toggleChartFlag('showVolume')}
                  className="accent-blue-600"
                />
              </label>
              <label className="flex items-center justify-between px-2.5 py-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer text-slate-700 dark:text-slate-200">
                <span>Volume Profile (VPVR)</span>
                <input
                  type="checkbox"
                  checked={activePane.showVolumeProfile}
                  onChange={() => toggleChartFlag('showVolumeProfile')}
                  className="accent-blue-600"
                />
              </label>
            </div>
          )}
        </div>

        {/* Bar Replay (Manual Visual Backtesting) */}
        <button
          onClick={() => {
            if (replay.active) exitBarReplay();
            else startBarReplay();
          }}
          className={`flex items-center gap-1.5 px-2 py-1.5 rounded-md font-medium transition-colors whitespace-nowrap shrink-0 ${
            replay.active
              ? 'bg-blue-600/15 text-blue-600 dark:text-blue-400'
              : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
          }`}
          title="Bar Replay visual backtesting"
        >
          <Rewind className="w-3.5 h-3.5 text-blue-500 shrink-0" />
          <span className="hidden lg:inline">Bar replay</span>
        </button>

        {/* Indicators Panel Toggle */}
        <button
          onClick={() => setModal('indicatorModalOpen', !indicatorPanelOpen)}
          className={`flex items-center gap-1.5 px-2 py-1.5 rounded-md font-medium transition-colors whitespace-nowrap shrink-0 ${
            indicatorPanelOpen
              ? 'bg-blue-600/15 text-blue-600 dark:text-blue-400'
              : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
          }`}
          title="Indicators panel (/)"
        >
          <SlidersHorizontal className="w-3.5 h-3.5 text-blue-500 shrink-0" />
          <span className="hidden md:inline">Indicators</span>
          {activePane.indicators.length > 0 && (
            <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
              {activePane.indicators.length}
            </span>
          )}
        </button>

        {/* Alert Trigger */}
        <button
          onClick={() => setModal('alertModalOpen', true)}
          className="flex items-center gap-1.5 px-2 py-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0"
          title="Create price or indicator alert (Alt+A)"
        >
          <Bell className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
          <span className="hidden 2xl:inline">Alert</span>
        </button>
      </div>

      {/* Right Zone: Layouts + AI Quant + Export + Settings + Theme */}
      <div className="flex items-center gap-1 shrink-0 flex-nowrap">
        {/* Named Layouts & Multi-Chart Grid Menu */}
        <div className="relative shrink-0">
          <button
            onClick={() => {
              const next = openMenu === 'layout' ? null : 'layout';
              setOpenMenu(next);
              if (!next) {
                setAskingSaveName(false);
                setRenamingId(null);
                setConfirmDeleteId(null);
              }
            }}
            className={`flex items-center gap-1.5 px-2 py-1.5 rounded-md transition-colors whitespace-nowrap font-medium ${
              openMenu === 'layout'
                ? 'bg-blue-600/15 text-blue-600 dark:text-blue-400'
                : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
            }`}
            title="Save, load, rename, or switch workspace layouts"
          >
            <LayoutGrid className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
            <span>Layouts</span>
            <ChevronDown className="w-3 h-3 text-slate-400 shrink-0" />
          </button>

          {openMenu === 'layout' && (
            <div className="absolute right-0 top-9 w-80 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#161C27] shadow-xl p-3 z-50 space-y-3">
              {/* Saved Named Layouts (localStorage: kestrel.layouts.v1) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    Saved Layouts
                  </span>
                  {!askingSaveName && (
                    <button
                      onClick={() => {
                        setAskingSaveName(true);
                        setLayoutName('');
                        setRenamingId(null);
                        setConfirmDeleteId(null);
                      }}
                      className="px-2 py-1 rounded bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-medium flex items-center gap-1"
                    >
                      <Save className="w-3 h-3" />
                      Save
                    </button>
                  )}
                </div>

                {askingSaveName && (
                  <div className="flex items-center gap-1">
                    <input
                      autoFocus
                      type="text"
                      placeholder="Layout name (e.g. Daily FX)..."
                      value={layoutName}
                      onChange={(e) => setLayoutName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleSaveLayout();
                        } else if (e.key === 'Escape') {
                          setAskingSaveName(false);
                        }
                      }}
                      className="flex-1 min-w-0 px-2 py-1 text-xs rounded border border-blue-500 bg-slate-50 dark:bg-[#0B0E14] text-slate-900 dark:text-slate-100 outline-none"
                    />
                    <button
                      onClick={handleSaveLayout}
                      disabled={!layoutName.trim()}
                      className="px-2.5 py-1 rounded bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white font-medium text-[11px]"
                    >
                      Save
                    </button>
                    <button
                      onClick={() => setAskingSaveName(false)}
                      className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                      aria-label="Cancel save"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {savedLayouts.length === 0 ? (
                  <div className="px-2.5 py-3 text-center text-[11px] text-slate-500 border border-dashed border-slate-200 dark:border-slate-800 rounded">
                    No saved layouts yet. Click Save to snapshot this workspace.
                  </div>
                ) : (
                  <div className="max-h-44 overflow-y-auto space-y-1">
                    {savedLayouts.map((wl) => {
                      const isRenaming = renamingId === wl.id;
                      const isConfirmingDelete = confirmDeleteId === wl.id;
                      const primaryPane = wl.charts[0];
                      const paneCount = wl.layoutMode === '1' ? 1 : wl.layoutMode === '4' ? 4 : 2;

                      return (
                        <div
                          key={wl.id}
                          className="rounded border border-slate-200/70 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0E14] px-2 py-1.5 text-xs"
                        >
                          {isRenaming ? (
                            <div className="flex items-center gap-1">
                              <input
                                autoFocus
                                type="text"
                                value={renameValue}
                                onChange={(e) => setRenameValue(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' && renameValue.trim()) {
                                    renameWorkspaceLayout(wl.id, renameValue);
                                    setRenamingId(null);
                                    showToast(`Renamed layout to "${renameValue.trim()}"`);
                                  } else if (e.key === 'Escape') {
                                    setRenamingId(null);
                                  }
                                }}
                                className="flex-1 min-w-0 px-1.5 py-0.5 text-xs rounded border border-blue-500 bg-white dark:bg-[#161C27] text-slate-900 dark:text-slate-100 outline-none"
                              />
                              <button
                                onClick={() => {
                                  if (!renameValue.trim()) return;
                                  renameWorkspaceLayout(wl.id, renameValue);
                                  setRenamingId(null);
                                  showToast(`Renamed layout to "${renameValue.trim()}"`);
                                }}
                                className="p-1 rounded text-emerald-500 hover:bg-emerald-500/10"
                                title="Confirm rename"
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={() => setRenamingId(null)}
                                className="p-1 rounded text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                                title="Cancel rename"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : isConfirmingDelete ? (
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] text-rose-500 font-medium truncate">
                                Delete &ldquo;{wl.name}&rdquo;?
                              </span>
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  onClick={() => {
                                    deleteWorkspaceLayout(wl.id);
                                    setConfirmDeleteId(null);
                                    showToast(`Deleted "${wl.name}"`);
                                  }}
                                  className="px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-white text-[10.5px] font-medium"
                                >
                                  Delete
                                </button>
                                <button
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="px-1.5 py-0.5 rounded text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800 text-[10.5px]"
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="flex items-center justify-between gap-1.5">
                              <button
                                onClick={() => {
                                  loadWorkspaceLayout(wl.id);
                                  showToast(`Loaded "${wl.name}"`);
                                  setOpenMenu(null);
                                }}
                                className="min-w-0 flex-1 text-left group"
                              >
                                <div className="truncate font-medium text-slate-800 dark:text-slate-100 group-hover:text-blue-500 transition-colors">
                                  {wl.name}
                                </div>
                                <div className="text-[10px] font-mono text-slate-500 truncate">
                                  {primaryPane ? `${primaryPane.symbol} ${primaryPane.timeframe}` : ''}
                                  {paneCount > 1 ? ` · ${paneCount} panes` : ''}
                                </div>
                              </button>
                              <div className="flex items-center gap-0.5 shrink-0">
                                <button
                                  onClick={() => {
                                    setRenamingId(wl.id);
                                    setRenameValue(wl.name);
                                    setConfirmDeleteId(null);
                                  }}
                                  className="p-1 rounded text-slate-400 hover:text-blue-500 hover:bg-slate-200/70 dark:hover:bg-slate-800"
                                  title="Rename layout"
                                  aria-label={`Rename ${wl.name}`}
                                >
                                  <Pencil className="w-3 h-3" />
                                </button>
                                <button
                                  onClick={() => {
                                    setConfirmDeleteId(wl.id);
                                    setRenamingId(null);
                                  }}
                                  className="p-1 rounded text-slate-400 hover:text-rose-500 hover:bg-rose-500/10"
                                  title="Delete layout"
                                  aria-label={`Delete ${wl.name}`}
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Chart Grid */}
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
                  Chart Grid
                </div>
                <div className="grid grid-cols-4 gap-1">
                  {(
                    [
                      { id: '1', label: 'Single', icon: Square },
                      { id: '2v', label: '2 Col', icon: Columns2 },
                      { id: '2h', label: '2 Row', icon: Rows2 },
                      { id: '4', label: '2×2', icon: Grid2x2 },
                    ] as { id: LayoutMode; label: string; icon: React.ElementType }[]
                  ).map((item) => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.id}
                        onClick={() => setLayoutMode(item.id)}
                        className={`flex flex-col items-center gap-1 py-1.5 rounded border text-[11px] transition-colors ${
                          layoutMode === item.id
                            ? 'border-blue-500 bg-blue-600/15 text-blue-500 font-medium'
                            : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Multi-Chart Sync */}
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
                  <Link2 className="w-3 h-3" />
                  <span>Multi-Chart Sync</span>
                </div>
                <div className="space-y-1.5">
                  {(
                    [
                      { key: 'syncCrosshair', label: 'Synchronize Crosshair' },
                      { key: 'syncTime', label: 'Synchronize Time & Zoom' },
                      { key: 'syncSymbol', label: 'Synchronize Symbol' },
                      { key: 'syncTimeframe', label: 'Synchronize Timeframe' },
                    ] as const
                  ).map((row) => (
                    <label
                      key={row.key}
                      className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      <span>{row.label}</span>
                      <input
                        type="checkbox"
                        checked={linkSettings[row.key]}
                        onChange={(e) => setLinkSetting(row.key, e.target.checked)}
                        className="accent-blue-600"
                      />
                    </label>
                  ))}
                </div>
              </div>

              {/* Progressive Real History Depth (up to 100k bars on Binance) */}
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    Real History Depth
                  </span>
                  <span className="font-mono text-[11px] text-blue-500">
                    {barCountLimit.toLocaleString()} bars
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-1">
                  {[1000, 5000, 25000, 100000].map((cnt) => (
                    <button
                      key={cnt}
                      onClick={() => {
                        setBarCountLimit(cnt);
                        showToast(`Fetching up to ${cnt.toLocaleString()} real historical bars`);
                      }}
                      className={`py-1 rounded text-[11px] font-mono border ${
                        barCountLimit === cnt
                          ? 'border-blue-500 bg-blue-600 text-white'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {cnt >= 1000 ? `${cnt / 1000}k` : cnt}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* AI Quant Assistant */}
        <button
          onClick={() => setModal('aiModalOpen', true)}
          className="flex items-center gap-1.5 px-2 py-1.5 rounded-md bg-blue-600 hover:bg-blue-500 text-white font-medium transition-colors whitespace-nowrap shrink-0"
          title="AI Pattern Analysis & Script Generator"
        >
          <Sparkles className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden lg:inline">AI Quant</span>
        </button>

        {/* PWA Install Prompt (auto-hides when installed in standalone mode) */}
        <PWAInstallButton />

        {/* Export & Share */}
        <div className="relative shrink-0">
          <button
            onClick={() => setOpenMenu(openMenu === 'snapshot' ? null : 'snapshot')}
            className="p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition-colors"
            title="Export chart PNG or copy shareable snapshot link"
          >
            <Camera className="w-3.5 h-3.5" />
          </button>
          {openMenu === 'snapshot' && (
            <div className="absolute right-0 top-9 w-48 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#161C27] shadow-xl p-1.5 z-50">
              <button
                onClick={handleExportPng}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
              >
                <Camera className="w-3.5 h-3.5 text-slate-400" />
                <span>Download PNG Image</span>
              </button>
              <button
                onClick={handleShareSnapshot}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
              >
                <Share2 className="w-3.5 h-3.5 text-slate-400" />
                <span>Copy Snapshot Link</span>
              </button>
            </div>
          )}
        </div>

        <button
          onClick={() => setModal('shortcutsModalOpen', true)}
          className="p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition-colors hidden sm:inline-flex shrink-0"
          title="Keyboard shortcuts (?)"
        >
          <Keyboard className="w-3.5 h-3.5" />
        </button>

        <button
          onClick={() => setModal('settingsModalOpen', true)}
          className="p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition-colors shrink-0"
          title="Chart colors & appearance settings"
        >
          <Settings className="w-3.5 h-3.5" />
        </button>

        <button
          onClick={cycleTheme}
          className="p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition-colors shrink-0"
          title={`Theme: ${theme} (click to switch)`}
        >
          {theme === 'light' ? (
            <Moon className="w-3.5 h-3.5" />
          ) : theme === 'dark' ? (
            <Sun className="w-3.5 h-3.5" />
          ) : (
            <Activity className="w-3.5 h-3.5 text-blue-400" />
          )}
        </button>
      </div>
    </header>
  );
};
