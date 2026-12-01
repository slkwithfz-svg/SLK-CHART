import React, { useEffect, useState } from 'react';
import {
  Bell,
  Check,
  Sparkles,
  X,
} from 'lucide-react';
import { AlertCondition, ThemeMode } from '../types/chart';
import { formatPrice, SYMBOL_MAP } from '../engine/symbols';
import { marketDataHub } from '../engine/dataProviders';
import { THEME_PRESETS, useWorkspaceStore } from '../store/useWorkspaceStore';
import { chartBarsRegistry } from './ChartCanvas';

const ModalFrame: React.FC<{ title: string; subtitle?: string; onClose: () => void; widthClass?: string; children: React.ReactNode }> = ({
  title,
  subtitle,
  onClose,
  widthClass = 'max-w-xl',
  children,
}) => (
  <div
    className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4"
    onPointerDown={onClose}
  >
    <div
      className={`w-full ${widthClass} max-h-[84vh] flex flex-col rounded-xl border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-[#161C27] shadow-2xl overflow-hidden`}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h2>
          {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
        </div>
        <button
          onClick={onClose}
          className="p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
          aria-label="Close modal"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto">{children}</div>
    </div>
  </div>
);

export const WorkspaceModals: React.FC = () => {
  const settingsModalOpen = useWorkspaceStore((s) => s.settingsModalOpen);
  const alertModalOpen = useWorkspaceStore((s) => s.alertModalOpen);
  const shortcutsModalOpen = useWorkspaceStore((s) => s.shortcutsModalOpen);
  const aiModalOpen = useWorkspaceStore((s) => s.aiModalOpen);

  const activeChartId = useWorkspaceStore((s) => s.activeChartId);
  const charts = useWorkspaceStore((s) => s.charts);
  const theme = useWorkspaceStore((s) => s.theme);
  const colors = useWorkspaceStore((s) => s.colors);

  const setModal = useWorkspaceStore((s) => s.setModal);
  const setTheme = useWorkspaceStore((s) => s.setTheme);
  const updateColor = useWorkspaceStore((s) => s.updateColor);
  const addAlert = useWorkspaceStore((s) => s.addAlert);
  const createScript = useWorkspaceStore((s) => s.createScript);
  const setBottomTab = useWorkspaceStore((s) => s.setBottomTab);
  const showToast = useWorkspaceStore((s) => s.showToast);

  const activePane = charts.find((c) => c.id === activeChartId) ?? charts[0];

  // Alert Modal state (derived strictly from live real quote or last real chart bar)
  const latestRealBar = chartBarsRegistry.get(activePane.id)?.slice(-1)[0];
  const currentQuotePrice =
    marketDataHub.getQuoteSnapshot()[activePane.symbol]?.price ?? latestRealBar?.close ?? 0;
  const [alertCondition, setAlertCondition] = useState<AlertCondition>('price_above');
  const [alertTarget, setAlertTarget] = useState<string>('');
  const [alertName, setAlertName] = useState('');
  const [alertWebhook, setAlertWebhook] = useState('');
  const [alertWebhookError, setAlertWebhookError] = useState('');
  const [alertNotify, setAlertNotify] = useState(true);

  useEffect(() => {
    if (!alertModalOpen) return;
    setAlertName('');
    setAlertWebhookError('');
    const prec = SYMBOL_MAP[activePane.symbol]?.precision ?? 2;
    const livePx =
      marketDataHub.getQuoteSnapshot()[activePane.symbol]?.price ??
      chartBarsRegistry.get(activePane.id)?.slice(-1)[0]?.close ??
      0;
    if (alertCondition === 'rsi_overbought') {
      setAlertTarget('70');
    } else if (alertCondition === 'rsi_oversold') {
      setAlertTarget('30');
    } else if (livePx > 0) {
      const mult =
        alertCondition === 'price_above' ? 1.01 : alertCondition === 'price_below' ? 0.99 : 1;
      setAlertTarget((livePx * mult).toFixed(prec));
    } else {
      setAlertTarget('');
    }
  }, [alertModalOpen, activePane.id, activePane.symbol, alertCondition]);

  // AI Quant Modal state
  const [aiTab, setAiTab] = useState<'analyze' | 'script'>('analyze');
  const [aiAnalysis, setAiAnalysis] = useState<string>('');
  const [aiScriptPrompt, setAiScriptPrompt] = useState('');
  const [aiLoading, setAiLoading] = useState(false);

  const runAiChartAnalysis = async () => {
    setAiLoading(true);
    setAiAnalysis('');
    try {
      const bars = chartBarsRegistry.get(activePane.id) ?? [];
      const precision = Math.min(8, Math.max(2, SYMBOL_MAP[activePane.symbol]?.precision ?? 5));
      const recent = bars.slice(-40).map((b) => ({
        time: b.time,
        open: Number(b.open.toFixed(precision)),
        high: Number(b.high.toFixed(precision)),
        low: Number(b.low.toFixed(precision)),
        close: Number(b.close.toFixed(precision)),
        volume: Math.round(b.volume),
      }));
      const res = await fetch('/api/ai/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol: activePane.symbol,
          timeframe: activePane.timeframe,
          bars: recent,
          indicators: activePane.indicators.map((i) => i.definitionId),
        }),
      });
      const data = (await res.json()) as { analysis?: string; error?: string };
      setAiAnalysis(data.analysis ?? data.error ?? 'Unable to generate chart analysis.');
    } catch {
      setAiAnalysis('Failed to reach analysis endpoint.');
    } finally {
      setAiLoading(false);
    }
  };

  const runAiScriptBuilder = async () => {
    if (!aiScriptPrompt.trim()) return;
    setAiLoading(true);
    try {
      const res = await fetch('/api/ai/script', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: aiScriptPrompt.trim() }),
      });
      const data = (await res.json()) as { name?: string; code?: string; error?: string };
      if (res.ok && data.code) {
        createScript(data.name || 'AI Strategy', data.code, true);
        setModal('aiModalOpen', false);
        setBottomTab('script');
        showToast('AI script loaded in KestrelScript Editor');
      } else {
        setAiAnalysis(data.error ?? 'Could not generate script.');
      }
    } catch {
      setAiAnalysis('Network error while generating script.');
    } finally {
      setAiLoading(false);
    }
  };

  return (
    <>
      {/* 1. Create Alert Modal */}
      {alertModalOpen && (
        <ModalFrame
          title={`Create Alert · ${activePane.symbol}`}
          subtitle="Real-time evaluation with browser notifications and webhook delivery"
          onClose={() => setModal('alertModalOpen', false)}
          widthClass="max-w-md"
        >
          <div className="p-4 space-y-3.5 text-xs">
            <div>
              <label className="block text-slate-600 dark:text-slate-300 font-medium mb-1">Alert Name</label>
              <input
                type="text"
                placeholder={`${activePane.symbol} Alert`}
                value={alertName}
                onChange={(e) => setAlertName(e.target.value)}
                className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0E14] text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-slate-600 dark:text-slate-300 font-medium mb-1">Condition</label>
                <select
                  value={alertCondition}
                  onChange={(e) => setAlertCondition(e.target.value as AlertCondition)}
                  className="w-full px-2.5 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0E14] text-slate-900 dark:text-slate-100"
                >
                  <option value="price_above">Price Above</option>
                  <option value="price_below">Price Below</option>
                  <option value="price_cross">Price Crosses</option>
                  <option value="rsi_overbought">RSI(14) Above</option>
                  <option value="rsi_oversold">RSI(14) Below</option>
                </select>
              </div>

              <div>
                <label className="block text-slate-600 dark:text-slate-300 font-medium mb-1">Target Value</label>
                <input
                  type="number"
                  step="any"
                  value={alertTarget}
                  onChange={(e) => setAlertTarget(e.target.value)}
                  className="w-full px-3 py-2 font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0E14] text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <div>
              <label className="block text-slate-600 dark:text-slate-300 font-medium mb-1">
                Webhook URL (optional, HTTPS only)
              </label>
              <input
                type="url"
                placeholder="https://hooks.example.com/kestrel"
                value={alertWebhook}
                onChange={(e) => {
                  setAlertWebhook(e.target.value);
                  if (alertWebhookError) setAlertWebhookError('');
                }}
                className="w-full px-3 py-2 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0E14] text-slate-900 dark:text-slate-100"
              />
              {alertWebhookError && (
                <p className="text-[11px] text-rose-500 mt-1">{alertWebhookError}</p>
              )}
            </div>

            <label className="flex items-center justify-between pt-1 cursor-pointer">
              <span className="text-slate-700 dark:text-slate-300">Send Browser Notification</span>
              <input
                type="checkbox"
                checked={alertNotify}
                onChange={(e) => {
                  setAlertNotify(e.target.checked);
                  if (e.target.checked && typeof Notification !== 'undefined' && Notification.permission === 'default') {
                    Notification.requestPermission().catch(() => {});
                  }
                }}
                className="accent-blue-600"
              />
            </label>

            <div className="pt-2 flex justify-end gap-2">
              <button
                onClick={() => setModal('alertModalOpen', false)}
                className="px-3.5 py-2 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  const target = parseFloat(alertTarget);
                  if (!Number.isFinite(target)) return;
                  const trimmedWebhook = alertWebhook.trim();
                  if (trimmedWebhook) {
                    try {
                      const u = new URL(trimmedWebhook);
                      if (u.protocol !== 'https:' || u.username || u.password) {
                        setAlertWebhookError('Webhook must be a valid https:// URL without credentials.');
                        return;
                      }
                    } catch {
                      setAlertWebhookError('Enter a valid https:// webhook URL.');
                      return;
                    }
                  }
                  addAlert({
                    symbol: activePane.symbol,
                    timeframe: activePane.timeframe,
                    condition: alertCondition,
                    targetValue: target,
                    name: alertName.trim() || `${activePane.symbol} ${alertCondition.replace('_', ' ')} ${target}`,
                    webhookUrl: trimmedWebhook || undefined,
                    notifyBrowser: alertNotify,
                    active: true,
                  });
                  showToast(`Alert armed on ${activePane.symbol}`);
                  setAlertWebhook('');
                  setModal('alertModalOpen', false);
                }}
                className="px-4 py-2 rounded-md bg-blue-600 hover:bg-blue-500 text-white font-medium flex items-center gap-1.5"
              >
                <Bell className="w-3.5 h-3.5" />
                Create Alert
              </button>
            </div>
          </div>
        </ModalFrame>
      )}

      {/* 4. Chart Settings & Color Customization Modal */}
      {settingsModalOpen && (
        <ModalFrame
          title="Chart Appearance & Theme"
          subtitle="Customize canvas palette, candlesticks, and accessibility contrast"
          onClose={() => setModal('settingsModalOpen', false)}
          widthClass="max-w-md"
        >
          <div className="p-4 space-y-4 text-xs">
            <div>
              <div className="font-semibold text-slate-700 dark:text-slate-300 mb-2">Theme Preset</div>
              <div className="grid grid-cols-3 gap-2">
                {(['dark', 'light', 'high-contrast'] as ThemeMode[]).map((t) => (
                  <button
                    key={t}
                    onClick={() => setTheme(t)}
                    className={`py-2 px-3 rounded-md border capitalize flex items-center justify-center gap-1.5 ${
                      theme === t
                        ? 'border-blue-500 bg-blue-600/15 text-blue-500 font-semibold'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {theme === t && <Check className="w-3.5 h-3.5" />}
                    <span>{t.replace('-', ' ')}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
              <div className="font-semibold text-slate-700 dark:text-slate-300">Candle & Canvas Palette</div>
              {(
                [
                  { key: 'bullCandle', label: 'Bullish Candle Fill' },
                  { key: 'bearCandle', label: 'Bearish Candle Fill' },
                  { key: 'bullWick', label: 'Bullish Wick' },
                  { key: 'bearWick', label: 'Bearish Wick' },
                  { key: 'background', label: 'Chart Background' },
                  { key: 'accent', label: 'Primary Accent / Line' },
                ] as const
              ).map((item) => (
                <div key={item.key} className="flex items-center justify-between">
                  <span className="text-slate-600 dark:text-slate-300">{item.label}</span>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[11px] text-slate-400">{colors[item.key]}</span>
                    <input
                      type="color"
                      value={colors[item.key].startsWith('#') ? colors[item.key] : '#3B82F6'}
                      onChange={(e) => updateColor(item.key, e.target.value)}
                      className="w-7 h-6 rounded cursor-pointer border-0 bg-transparent"
                    />
                  </div>
                </div>
              ))}
            </div>

            <div className="pt-2 flex justify-between">
              <button
                onClick={() => {
                  const preset = THEME_PRESETS[theme];
                  (Object.keys(preset) as (keyof typeof preset)[]).forEach((k) => updateColor(k, preset[k]));
                  showToast('Reset colors to theme defaults');
                }}
                className="text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 underline"
              >
                Reset Defaults
              </button>
              <button
                onClick={() => setModal('settingsModalOpen', false)}
                className="px-4 py-1.5 rounded-md bg-blue-600 text-white font-medium"
              >
                Done
              </button>
            </div>
          </div>
        </ModalFrame>
      )}

      {/* 5. Keyboard Shortcuts Modal */}
      {shortcutsModalOpen && (
        <ModalFrame
          title="Keyboard Shortcuts"
          subtitle="Power-user navigation and instant tool access"
          onClose={() => setModal('shortcutsModalOpen', false)}
          widthClass="max-w-md"
        >
          <div className="p-4 divide-y divide-slate-200/70 dark:divide-slate-800 text-xs">
            {[
              ['Ctrl / ⌘ + K', 'Open Symbol Search'],
              ['/', 'Open Indicators Library'],
              ['Alt + A', 'Create Alert on Active Chart'],
              ['Alt + T', 'Trend Line Tool'],
              ['Alt + H', 'Horizontal Line Tool'],
              ['Alt + F', 'Fibonacci Retracement'],
              ['Alt + R', 'Rectangle Zone Tool'],
              ['Esc', 'Return to Crosshair / Cancel Drawing'],
              ['Delete / Backspace', 'Delete Selected Drawing'],
              ['← / → Arrows', 'Pan Time Axis'],
              ['↑ / ↓ Arrows', 'Pan Price Axis Vertically'],
              ['Drag Anywhere', 'Free 2D Pan (Time + Price)'],
              ['Wheel / Pinch', 'Cursor-Anchored Zoom'],
              ['+ / -', 'Zoom In / Out'],
              ['End', 'Jump to Latest Bar & Auto-Scale'],
              ['Drag / Wheel Price Axis', 'Zoom Price In / Out'],
              ['Double-Click Price Axis', 'Reset Auto-Scale'],
              ['Double-Click Time Axis', 'Reset Time Range'],
            ].map(([keys, desc]) => (
              <div key={keys} className="flex items-center justify-between py-2">
                <span className="text-slate-600 dark:text-slate-300">{desc}</span>
                <kbd className="px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-[#0B0E14] font-mono text-[11px] text-slate-800 dark:text-slate-200">
                  {keys}
                </kbd>
              </div>
            ))}
          </div>
        </ModalFrame>
      )}

      {/* 6. AI Quant Assistant Modal */}
      {aiModalOpen && (
        <ModalFrame
          title={`AI Quant Studio · ${activePane.symbol} (${activePane.timeframe})`}
          subtitle="Pattern structure analysis and natural-language KestrelScript synthesis"
          onClose={() => setModal('aiModalOpen', false)}
          widthClass="max-w-xl"
        >
          <div className="p-4 space-y-4 text-xs">
            <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#0B0E14]">
              <button
                onClick={() => setAiTab('analyze')}
                className={`flex-1 py-1.5 rounded-md font-medium transition-colors ${
                  aiTab === 'analyze'
                    ? 'bg-white dark:bg-[#161C27] text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-500'
                }`}
              >
                Chart Pattern Analysis
              </button>
              <button
                onClick={() => setAiTab('script')}
                className={`flex-1 py-1.5 rounded-md font-medium transition-colors ${
                  aiTab === 'script'
                    ? 'bg-white dark:bg-[#161C27] text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-500'
                }`}
              >
                Natural Language Strategy Builder
              </button>
            </div>

            {aiTab === 'analyze' ? (
              <div className="space-y-3">
                <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                  Analyze the latest 40 bars of <strong className="font-mono">{activePane.symbol}</strong> ({activePane.timeframe}, last price{' '}
                  <span className="font-mono">{formatPrice(currentQuotePrice, activePane.symbol)}</span>) for market structure, support/resistance zones, momentum regimes, and potential chart patterns.
                </p>
                <button
                  onClick={runAiChartAnalysis}
                  disabled={aiLoading}
                  className="px-4 py-2 rounded-md bg-blue-600 hover:bg-blue-500 text-white font-medium flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {aiLoading ? 'Analyzing price action…' : 'Analyze Active Chart'}
                </button>
                {aiAnalysis && (
                  <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0E14] text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                    {aiAnalysis}
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-slate-600 dark:text-slate-300">
                  Describe any custom indicator or trading strategy and Kestrel will compile a runnable KestrelScript ready for live plotting and backtesting.
                </p>
                <textarea
                  rows={3}
                  placeholder="Example: Buy when 9 EMA crosses above 21 EMA and RSI(14) is between 40 and 65. Close when price drops below 21 EMA or RSI exceeds 75."
                  value={aiScriptPrompt}
                  onChange={(e) => setAiScriptPrompt(e.target.value)}
                  className="w-full p-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0E14] text-slate-900 dark:text-slate-100 outline-none resize-none"
                />
                <button
                  onClick={runAiScriptBuilder}
                  disabled={aiLoading || !aiScriptPrompt.trim()}
                  className="px-4 py-2 rounded-md bg-blue-600 hover:bg-blue-500 text-white font-medium flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {aiLoading ? 'Synthesizing KestrelScript…' : 'Generate & Open in Editor'}
                </button>
              </div>
            )}
          </div>
        </ModalFrame>
      )}
    </>
  );
};
