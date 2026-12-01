import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Bell,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Layers,
  List,
  Lock,
  Newspaper,
  Plus,
  RefreshCw,
  Trash2,
  Unlock,
} from 'lucide-react';
import { MarketNewsItem, QuoteSnapshot } from '../types/chart';
import { marketDataHub } from '../engine/dataProviders';
import { formatPrice, SYMBOL_MAP, SYMBOLS } from '../engine/symbols';
import { INDICATOR_MAP } from '../engine/indicators';
import { DRAWING_TOOL_META } from '../engine/drawings';
import { RightPanelTab, useWorkspaceStore } from '../store/useWorkspaceStore';

function formatRelativeTime(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return 'just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

const MiniSparkline: React.FC<{ data: number[]; up: boolean }> = ({ data, up }) => {
  if (data.length < 2) return null;
  let min = Infinity;
  let max = -Infinity;
  for (const v of data) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const span = max - min || 1;
  const pts = data
    .map((v, i) => `${((i / (data.length - 1)) * 42).toFixed(1)},${(16 - ((v - min) / span) * 14).toFixed(1)}`)
    .join(' ');
  return (
    <svg width="42" height="18" className="shrink-0">
      <polyline fill="none" stroke={up ? '#0ECB81' : '#F6465D'} strokeWidth="1.25" points={pts} />
    </svg>
  );
};

export const RightSidebar: React.FC = () => {
  const rightTab = useWorkspaceStore((s) => s.rightTab);
  const setRightTab = useWorkspaceStore((s) => s.setRightTab);
  const activeChartId = useWorkspaceStore((s) => s.activeChartId);
  const charts = useWorkspaceStore((s) => s.charts);
  const watchlists = useWorkspaceStore((s) => s.watchlists);
  const alerts = useWorkspaceStore((s) => s.alerts);

  const setSymbol = useWorkspaceStore((s) => s.setSymbol);
  const addSymbolToWatchlist = useWorkspaceStore((s) => s.addSymbolToWatchlist);
  const removeSymbolFromWatchlist = useWorkspaceStore((s) => s.removeSymbolFromWatchlist);
  const createWatchlist = useWorkspaceStore((s) => s.createWatchlist);
  const toggleWatchlistCollapse = useWorkspaceStore((s) => s.toggleWatchlistCollapse);
  const toggleAlert = useWorkspaceStore((s) => s.toggleAlert);
  const removeAlert = useWorkspaceStore((s) => s.removeAlert);
  const setModal = useWorkspaceStore((s) => s.setModal);
  const updateIndicator = useWorkspaceStore((s) => s.updateIndicator);
  const removeIndicator = useWorkspaceStore((s) => s.removeIndicator);
  const selectedDrawingId = useWorkspaceStore((s) => s.selectedDrawingId);
  const setActiveTool = useWorkspaceStore((s) => s.setActiveTool);
  const updateDrawing = useWorkspaceStore((s) => s.updateDrawing);
  const cloneDrawing = useWorkspaceStore((s) => s.cloneDrawing);
  const removeDrawing = useWorkspaceStore((s) => s.removeDrawing);
  const reorderDrawing = useWorkspaceStore((s) => s.reorderDrawing);
  const setSelectedDrawingId = useWorkspaceStore((s) => s.setSelectedDrawingId);
  const unavailableSymbols = useWorkspaceStore((s) => s.unavailableSymbols);
  const triggerAlert = useWorkspaceStore((s) => s.triggerAlert);
  const showToast = useWorkspaceStore((s) => s.showToast);

  const [quotes, setQuotes] = useState<Record<string, QuoteSnapshot>>({});
  const [addingToGroupId, setAddingToGroupId] = useState<string | null>(null);
  const [newListName, setNewListName] = useState('');
  const [showNewListForm, setShowNewListForm] = useState(false);
  const [newsItems, setNewsItems] = useState<MarketNewsItem[]>([]);
  const [newsLoading, setNewsLoading] = useState(false);
  const [newsError, setNewsError] = useState(false);
  const prevPricesRef = useRef<Record<string, number>>({});

  const unavailableSet = useMemo(() => new Set(unavailableSymbols), [unavailableSymbols]);
  const activePane = charts.find((c) => c.id === activeChartId) ?? charts[0];

  useEffect(() => {
    return marketDataHub.subscribeQuotes((snap) => {
      setQuotes(snap);
    });
  }, []);

  const loadMarketNews = useCallback(async () => {
    setNewsLoading(true);
    setNewsError(false);
    try {
      const res = await fetch('/api/market/news');
      if (!res.ok) throw new Error('news_http_error');
      const data = (await res.json()) as { items?: MarketNewsItem[]; live?: boolean };
      setNewsItems(Array.isArray(data.items) ? data.items : []);
      if (data.live === false && (!data.items || data.items.length === 0)) {
        setNewsError(true);
      }
    } catch {
      setNewsError(true);
    } finally {
      setNewsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (rightTab === 'news' && newsItems.length === 0 && !newsLoading) {
      loadMarketNews();
    }
  }, [rightTab, newsItems.length, newsLoading, loadMarketNews]);

  // Real-time alert evaluation engine (supports price_above, price_below, price_cross, RSI, and real HTTPS webhooks)
  useEffect(() => {
    const prevPrices = prevPricesRef.current;
    for (const al of alerts) {
      if (!al.active) continue;
      const q = quotes[al.symbol];
      if (!q || !Number.isFinite(q.price)) continue;
      const prevPx = prevPrices[al.symbol];
      let fired = false;
      if (al.condition === 'price_above' && q.price >= al.targetValue) fired = true;
      else if (al.condition === 'price_below' && q.price <= al.targetValue) fired = true;
      else if (
        al.condition === 'price_cross' &&
        prevPx !== undefined &&
        ((prevPx < al.targetValue && q.price >= al.targetValue) ||
          (prevPx > al.targetValue && q.price <= al.targetValue))
      ) {
        fired = true;
      } else if (al.condition === 'rsi_overbought' && q.rsi14 !== null && q.rsi14 >= al.targetValue) fired = true;
      else if (al.condition === 'rsi_oversold' && q.rsi14 !== null && q.rsi14 <= al.targetValue) fired = true;

      if (fired) {
        triggerAlert(al.id);
        showToast(`Alert triggered: ${al.name} (${al.symbol} @ ${formatPrice(q.price, al.symbol)})`);
        if (al.notifyBrowser && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          try {
            new Notification(`Kestrel Alert: ${al.name}`, {
              body: `${al.symbol} reached ${formatPrice(q.price, al.symbol)}`,
            });
          } catch {
            // ignore browser notification block
          }
        }
        if (al.webhookUrl) {
          fetch('/api/alerts/webhook', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              url: al.webhookUrl,
              alert: {
                id: al.id,
                name: al.name,
                symbol: al.symbol,
                timeframe: al.timeframe,
                condition: al.condition,
                targetValue: al.targetValue,
                price: q.price,
                triggeredAt: Date.now(),
              },
            }),
          }).catch(() => {});
        }
      }
    }
    for (const [sym, q] of Object.entries(quotes)) {
      if (q && Number.isFinite(q.price)) prevPrices[sym] = q.price;
    }
  }, [quotes, alerts, triggerAlert, showToast]);

  const railButtons: { id: Exclude<RightPanelTab, null>; label: string; icon: React.ElementType; badge?: number }[] = [
    { id: 'watchlist', label: 'Watchlists', icon: List },
    { id: 'alerts', label: 'Alerts', icon: Bell, badge: alerts.filter((a) => a.active).length },
    {
      id: 'objects',
      label: 'Object Tree',
      icon: Layers,
      badge: activePane.indicators.length + activePane.drawings.length,
    },
    { id: 'news', label: 'Live Market News', icon: Newspaper },
  ];

  return (
    <div className="flex h-full shrink-0 select-none">
      {/* Collapsible Content Panel */}
      {rightTab && (
        <aside className="w-72 h-full flex flex-col border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11161F] overflow-hidden">
          {/* Watchlists Tab */}
          {rightTab === 'watchlist' && (
            <div className="flex flex-col h-full">
              <div className="flex items-center justify-between px-3 py-2.5 border-b border-slate-200 dark:border-slate-800">
                <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">Watchlists</span>
                <button
                  onClick={() => setShowNewListForm((v) => !v)}
                  className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 hover:text-blue-500"
                  title="Create new watchlist"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>

              {showNewListForm && (
                <div className="p-2.5 border-b border-slate-200 dark:border-slate-800 flex gap-1.5 bg-slate-50 dark:bg-[#0B0E14]">
                  <input
                    type="text"
                    placeholder="Watchlist name..."
                    value={newListName}
                    onChange={(e) => setNewListName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && newListName.trim()) {
                        createWatchlist(newListName, '#06B6D4');
                        setNewListName('');
                        setShowNewListForm(false);
                      }
                    }}
                    className="flex-1 px-2 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#11161F] text-slate-900 dark:text-slate-100"
                  />
                  <button
                    onClick={() => {
                      if (!newListName.trim()) return;
                      createWatchlist(newListName, '#06B6D4');
                      setNewListName('');
                      setShowNewListForm(false);
                    }}
                    className="px-2.5 py-1 text-xs font-medium bg-blue-600 text-white rounded hover:bg-blue-500"
                  >
                    Add
                  </button>
                </div>
              )}

              <div className="flex-1 overflow-y-auto divide-y divide-slate-200/70 dark:divide-slate-800/80">
                {watchlists.map((wl) => (
                  <div key={wl.id}>
                    <div className="flex items-center justify-between px-3 py-2 bg-slate-50/70 dark:bg-[#0E131B]">
                      <button
                        onClick={() => toggleWatchlistCollapse(wl.id)}
                        className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200"
                      >
                        {wl.collapsed ? (
                          <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                        )}
                        <span className="w-2 h-2 rounded-xs" style={{ backgroundColor: wl.color }} />
                        <span>{wl.name}</span>
                        <span className="text-[11px] font-normal text-slate-400 font-mono">
                          {wl.symbols.length}
                        </span>
                      </button>
                      <button
                        onClick={() => setAddingToGroupId(addingToGroupId === wl.id ? null : wl.id)}
                        className="p-0.5 text-slate-400 hover:text-blue-500"
                        title="Add symbol to list"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {addingToGroupId === wl.id && (
                      <div className="px-3 py-2 bg-slate-100/70 dark:bg-[#0B0E14] border-b border-slate-200 dark:border-slate-800">
                        <select
                          defaultValue=""
                          onChange={(e) => {
                            if (e.target.value) {
                              addSymbolToWatchlist(wl.id, e.target.value);
                              setAddingToGroupId(null);
                            }
                          }}
                          className="w-full px-2 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#11161F] text-slate-900 dark:text-slate-100"
                        >
                          <option value="">Select instrument to add…</option>
                          {SYMBOLS.filter((s) => !wl.symbols.includes(s.ticker) && !unavailableSet.has(s.ticker)).map((s) => (
                            <option key={s.ticker} value={s.ticker}>
                              {s.ticker} — {s.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {!wl.collapsed && (
                      <div className="divide-y divide-slate-100 dark:divide-slate-800/50">
                        {wl.symbols.map((ticker) => {
                          const q = quotes[ticker];
                          const isUp = (q?.changePercent ?? 0) >= 0;
                          const selected = activePane.symbol === ticker;
                          return (
                            <div
                              key={ticker}
                              onClick={() => setSymbol(ticker)}
                              className={`group flex items-center justify-between px-3 py-2 cursor-pointer transition-colors ${
                                selected
                                  ? 'bg-blue-600/10'
                                  : 'hover:bg-slate-50 dark:hover:bg-slate-800/45'
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span
                                    className={`font-mono text-xs font-semibold ${
                                      selected ? 'text-blue-500' : 'text-slate-900 dark:text-slate-100'
                                    }`}
                                  >
                                    {ticker}
                                  </span>
                                </div>
                                <div className="text-[10.5px] text-slate-500 truncate max-w-[96px]">
                                  {q ? (q.rsi14 !== null ? `RSI ${q.rsi14.toFixed(0)} · ${q.trend}` : `${q.trend}`) : '—'}
                                </div>
                              </div>

                              <div className="flex items-center gap-2">
                                {q && <MiniSparkline data={q.sparkline} up={isUp} />}
                                <div className="text-right font-mono tabular-nums">
                                  <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                                    {q ? formatPrice(q.price, ticker) : '—'}
                                  </div>
                                  <div
                                    className={`text-[10.5px] ${
                                      isUp ? 'text-emerald-500' : 'text-rose-500'
                                    }`}
                                  >
                                    {q ? `${isUp ? '+' : ''}${q.changePercent.toFixed(2)}%` : '0.00%'}
                                  </div>
                                </div>
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    removeSymbolFromWatchlist(wl.id, ticker);
                                  }}
                                  className="opacity-0 group-hover:opacity-100 p-0.5 text-slate-400 hover:text-rose-500 transition-opacity"
                                  title="Remove from watchlist"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Alerts Tab */}
          {rightTab === 'alerts' && (
            <div className="flex flex-col h-full">
              <div className="flex items-center justify-between px-3 py-2.5 border-b border-slate-200 dark:border-slate-800">
                <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">Alerts</span>
                <button
                  onClick={() => setModal('alertModalOpen', true)}
                  className="px-2 py-1 rounded bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-medium flex items-center gap-1"
                >
                  <Plus className="w-3 h-3" />
                  New Alert
                </button>
              </div>

              <div className="flex-1 overflow-y-auto divide-y divide-slate-200/70 dark:divide-slate-800">
                {alerts.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500 space-y-2">
                    <p>No active alerts configured.</p>
                    <button
                      onClick={() => setModal('alertModalOpen', true)}
                      className="px-3 py-1.5 rounded bg-blue-600 text-white font-medium"
                    >
                      Create First Alert
                    </button>
                  </div>
                ) : (
                  alerts.map((al) => (
                    <div key={al.id} className="p-3 space-y-1.5 hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {al.name}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500">
                            {al.symbol} · {al.timeframe} · {al.condition.replace('_', ' ')} {al.targetValue}
                          </div>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            onClick={() => toggleAlert(al.id)}
                            className={`text-[10.5px] font-medium px-1.5 py-0.5 rounded ${
                              al.active
                                ? 'text-emerald-500 bg-emerald-500/10'
                                : al.triggeredAt
                                  ? 'text-amber-500 bg-amber-500/10'
                                  : 'text-slate-400 bg-slate-500/10'
                            }`}
                          >
                            {al.active ? 'Active' : al.triggeredAt ? 'Triggered' : 'Paused'}
                          </button>
                          <button
                            onClick={() => removeAlert(al.id)}
                            className="p-1 text-slate-400 hover:text-rose-500"
                            title="Delete alert"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                      {al.webhookUrl && (
                        <div className="text-[10.5px] text-slate-400 truncate">
                          Webhook: {al.webhookUrl}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* Object Tree Tab */}
          {rightTab === 'objects' && (
            <div className="flex flex-col h-full">
              <div className="flex items-center justify-between px-3 py-2.5 border-b border-slate-200 dark:border-slate-800">
                <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Object Tree · {activePane.symbol}
                </span>
              </div>

              <div className="flex-1 overflow-y-auto p-2.5 space-y-4">
                <div>
                  <div className="text-[11px] font-semibold text-slate-500 mb-1.5">
                    Indicators ({activePane.indicators.length})
                  </div>
                  <div className="space-y-1">
                    {activePane.indicators.map((ind) => {
                      const def = INDICATOR_MAP[ind.definitionId];
                      return (
                        <div
                          key={ind.instanceId}
                          className="flex items-center justify-between px-2 py-1.5 rounded border border-slate-200/70 dark:border-slate-800 text-xs"
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span
                              className="w-2 h-2 rounded-xs shrink-0"
                              style={{ backgroundColor: ind.colors[0] }}
                            />
                            <span className="truncate text-slate-800 dark:text-slate-200">
                              {def?.shortName ?? ind.definitionId}
                            </span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              onClick={() =>
                                updateIndicator(ind.instanceId, { visible: !ind.visible }, activePane.id)
                              }
                              className="p-0.5 text-slate-400 hover:text-blue-500"
                            >
                              {ind.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                            </button>
                            <button
                              onClick={() => removeIndicator(ind.instanceId, activePane.id)}
                              className="p-0.5 text-slate-400 hover:text-rose-500"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <div className="text-[11px] font-semibold text-slate-500 mb-1.5">
                    Drawings ({activePane.drawings.length})
                  </div>
                  {activePane.drawings.length === 0 ? (
                    <div className="text-[11px] text-slate-500 py-3 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded">
                      Select any tool from the left rail to draw directly on the chart.
                    </div>
                  ) : (
                    <div className="space-y-1">
                      {activePane.drawings.map((d, idx) => {
                        const meta = DRAWING_TOOL_META.find((m) => m.id === d.tool);
                        const isSelected = d.id === selectedDrawingId;
                        return (
                          <div
                            key={d.id}
                            onClick={() => {
                              setActiveTool('cursor');
                              setSelectedDrawingId(d.id);
                            }}
                            className={`flex items-center justify-between px-2 py-1.5 rounded border cursor-pointer text-xs transition-colors ${
                              isSelected
                                ? 'border-blue-500 bg-blue-600/10'
                                : 'border-slate-200/70 dark:border-slate-800 hover:border-blue-500/60'
                            }`}
                          >
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="w-2 h-2 rounded-xs shrink-0" style={{ backgroundColor: d.color }} />
                              <span className="truncate text-slate-800 dark:text-slate-200">
                                {d.text || meta?.label || d.tool}
                              </span>
                            </div>
                            <div className="flex items-center gap-0.5 shrink-0">
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  reorderDrawing(d.id, 'up', activePane.id);
                                }}
                                disabled={idx === 0}
                                className="p-0.5 text-slate-400 hover:text-blue-500 disabled:opacity-30"
                                title="Move layer up"
                              >
                                <ArrowUp className="w-3 h-3" />
                              </button>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  reorderDrawing(d.id, 'down', activePane.id);
                                }}
                                disabled={idx === activePane.drawings.length - 1}
                                className="p-0.5 text-slate-400 hover:text-blue-500 disabled:opacity-30"
                                title="Move layer down"
                              >
                                <ArrowDown className="w-3 h-3" />
                              </button>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  updateDrawing(d.id, { visible: !d.visible }, activePane.id);
                                }}
                                className="p-0.5 text-slate-400 hover:text-blue-500"
                                title={d.visible ? 'Hide' : 'Show'}
                              >
                                {d.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                              </button>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  updateDrawing(d.id, { locked: !d.locked }, activePane.id);
                                }}
                                className="p-0.5 text-slate-400 hover:text-amber-500"
                                title={d.locked ? 'Unlock' : 'Lock'}
                              >
                                {d.locked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                              </button>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  cloneDrawing(d.id, activePane.id);
                                }}
                                className="p-0.5 text-slate-400 hover:text-blue-500"
                                title="Clone"
                              >
                                <Copy className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  removeDrawing(d.id, activePane.id);
                                }}
                                className="p-0.5 text-slate-400 hover:text-rose-500"
                                title="Delete"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Live Market News Tab (real RSS headlines via /api/market/news) */}
          {rightTab === 'news' && (
            <div className="flex flex-col h-full">
              <div className="flex items-center justify-between px-3 py-2.5 border-b border-slate-200 dark:border-slate-800">
                <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Live Market Wire
                </span>
                <button
                  onClick={loadMarketNews}
                  disabled={newsLoading}
                  className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 hover:text-blue-500 disabled:opacity-40"
                  title="Refresh live headlines"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${newsLoading ? 'animate-spin' : ''}`} />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-3">
                {newsLoading && newsItems.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-500">
                    Loading live market headlines…
                  </div>
                ) : newsItems.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-500 space-y-2">
                    <p>{newsError ? 'Live news feed is temporarily unreachable.' : 'No live headlines available right now.'}</p>
                    <button
                      onClick={loadMarketNews}
                      className="px-3 py-1 rounded bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-medium"
                    >
                      Retry
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {newsItems.map((item) => {
                      const validSymbols = (item.symbols ?? []).filter(
                        (sym) => Boolean(SYMBOL_MAP[sym]) && !unavailableSet.has(sym)
                      );
                      return (
                        <div
                          key={item.id}
                          className="pb-2.5 border-b border-slate-200/70 dark:border-slate-800/80 last:border-0"
                        >
                          <div className="text-[11px] text-slate-500 flex items-center justify-between gap-1.5">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="text-[10px] font-medium uppercase tracking-wide text-slate-400 shrink-0">
                                {item.category}
                              </span>
                              <span>·</span>
                              <span className="truncate">{item.source}</span>
                            </div>
                            <span className="shrink-0 font-mono text-[10px]">
                              {formatRelativeTime(item.publishedAt)}
                            </span>
                          </div>
                          {item.url && item.url.startsWith('https://') ? (
                            <a
                              href={item.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="group mt-1 flex items-start justify-between gap-1.5 text-xs text-slate-800 dark:text-slate-200 hover:text-blue-500 dark:hover:text-blue-400 leading-snug transition-colors"
                            >
                              <span>{item.title}</span>
                              <ExternalLink className="w-3 h-3 shrink-0 mt-0.5 opacity-40 group-hover:opacity-100" />
                            </a>
                          ) : (
                            <div className="text-xs text-slate-800 dark:text-slate-200 mt-1 leading-snug">
                              {item.title}
                            </div>
                          )}
                          {validSymbols.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                              {validSymbols.map((sym) => (
                                <button
                                  key={sym}
                                  onClick={() => setSymbol(sym)}
                                  className="px-1.5 py-0.5 rounded bg-blue-600/10 hover:bg-blue-600/20 text-blue-500 font-mono text-[10px] font-semibold transition-colors"
                                  title={`Load ${sym} chart`}
                                >
                                  {sym}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </aside>
      )}

      {/* Slim Right Tab Switcher Strip */}
      <nav
        className="w-10 shrink-0 flex flex-col items-center py-2 gap-1.5 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11161F]"
        aria-label="Workspace panels"
      >
        {railButtons.map((btn) => {
          const Icon = btn.icon;
          const active = rightTab === btn.id;
          return (
            <button
              key={btn.id}
              onClick={() => setRightTab(btn.id)}
              className={`relative w-8 h-8 rounded-md flex items-center justify-center transition-colors ${
                active
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
              title={btn.label}
            >
              <Icon className="w-4 h-4" />
              {btn.badge !== undefined && btn.badge > 0 && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[14px] h-[14px] px-0.5 rounded-full bg-blue-500 text-[9px] font-mono font-semibold text-white flex items-center justify-center">
                  {btn.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>
    </div>
  );
};
