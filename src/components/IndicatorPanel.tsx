import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { INDICATOR_DEFINITIONS, INDICATOR_MAP } from '../engine/indicators';
import { MAX_INDICATORS_PER_CHART, useWorkspaceStore } from '../store/useWorkspaceStore';

const SWATCHES = ['#3B82F6', '#F59E0B', '#0ECB81', '#F6465D', '#8B5CF6', '#06B6D4', '#EC4899', '#EAB308', '#94A3B8'];

export const IndicatorPanel: React.FC = () => {
  const open = useWorkspaceStore((s) => s.indicatorModalOpen);
  const activeChartId = useWorkspaceStore((s) => s.activeChartId);
  const charts = useWorkspaceStore((s) => s.charts);
  const focusedIndicatorId = useWorkspaceStore((s) => s.focusedIndicatorId);

  const setModal = useWorkspaceStore((s) => s.setModal);
  const setFocusedIndicatorId = useWorkspaceStore((s) => s.setFocusedIndicatorId);
  const addIndicator = useWorkspaceStore((s) => s.addIndicator);
  const duplicateIndicator = useWorkspaceStore((s) => s.duplicateIndicator);
  const updateIndicator = useWorkspaceStore((s) => s.updateIndicator);
  const removeIndicator = useWorkspaceStore((s) => s.removeIndicator);

  const activePane = charts.find((c) => c.id === activeChartId) ?? charts[0];

  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [capWarning, setCapWarning] = useState(false);
  const [draftInputs, setDraftInputs] = useState<Record<string, string>>({});

  const searchBoxRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setCapWarning(false);
    }
  }, [open, activePane.id]);

  useEffect(() => {
    if (focusedIndicatorId && activePane.indicators.some((i) => i.instanceId === focusedIndicatorId)) {
      setExpandedId(focusedIndicatorId);
    }
  }, [focusedIndicatorId, activePane.indicators]);

  useEffect(() => {
    if (activePane.indicators.length < MAX_INDICATORS_PER_CHART && capWarning) {
      setCapWarning(false);
    }
  }, [activePane.indicators.length, capWarning]);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setSearchOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return INDICATOR_DEFINITIONS;
    return INDICATOR_DEFINITIONS.filter(
      (d) => d.name.toLowerCase().includes(q) || d.shortName.toLowerCase().includes(q)
    );
  }, [query]);

  if (!open) return null;

  const handleAdd = (definitionId: string) => {
    const added = addIndicator(definitionId, undefined, activePane.id);
    if (!added) {
      setCapWarning(true);
    } else {
      setCapWarning(false);
    }
    setQuery('');
    setSearchOpen(false);
    inputRef.current?.blur();
  };

  const handleDuplicate = (instanceId: string) => {
    const duped = duplicateIndicator(instanceId, activePane.id);
    if (!duped) {
      setCapWarning(true);
    } else {
      setCapWarning(false);
    }
  };

  return (
    <aside
      className="w-72 sm:w-80 h-full shrink-0 flex flex-col border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11161F] text-xs select-none z-20"
      aria-label="Indicators panel"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2.5 border-b border-slate-200 dark:border-slate-800 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-semibold text-slate-900 dark:text-slate-100">Indicators</span>
          <span className="font-mono text-[10.5px] text-slate-500">
            {activePane.indicators.length}/{MAX_INDICATORS_PER_CHART}
          </span>
        </div>
        <button
          onClick={() => {
            setModal('indicatorModalOpen', false);
            setFocusedIndicatorId(null);
          }}
          className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
          aria-label="Close indicators panel"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Top Search Box Filtering All 62 Indicators */}
      <div ref={searchBoxRef} className="relative p-2.5 border-b border-slate-200 dark:border-slate-800 shrink-0">
        <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B0E14] focus-within:border-blue-500">
          <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onFocus={() => setSearchOpen(true)}
            onChange={(e) => {
              setQuery(e.target.value);
              setSearchOpen(true);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && filtered[0]) {
                e.preventDefault();
                handleAdd(filtered[0].id);
              } else if (e.key === 'Escape') {
                e.stopPropagation();
                setSearchOpen(false);
                inputRef.current?.blur();
              }
            }}
            placeholder={`Search ${INDICATOR_DEFINITIONS.length} indicators...`}
            className="flex-1 bg-transparent text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 outline-none min-w-0"
          />
          {query && (
            <button
              onClick={() => {
                setQuery('');
                inputRef.current?.focus();
              }}
              className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              aria-label="Clear search"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>

        {/* Search Results Dropdown */}
        {searchOpen && (
          <div className="absolute left-2.5 right-2.5 top-[46px] max-h-64 overflow-y-auto rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#161C27] shadow-xl z-40 divide-y divide-slate-100 dark:divide-slate-800/70">
            {filtered.length === 0 ? (
              <div className="px-3 py-3 text-center text-[11px] text-slate-500">
                No matching indicators
              </div>
            ) : (
              filtered.map((def) => (
                <button
                  key={def.id}
                  type="button"
                  onClick={() => handleAdd(def.id)}
                  className="w-full flex items-center justify-between gap-2 px-2.5 py-2 text-left hover:bg-blue-600/10 transition-colors"
                >
                  <span className="truncate font-medium text-slate-800 dark:text-slate-100">
                    {def.name}
                  </span>
                  <span className="shrink-0 text-[10px] font-mono text-slate-400">
                    {def.overlay ? 'overlay' : 'below'}
                  </span>
                </button>
              ))
            )}
          </div>
        )}

        {/* Cap Warning Banner (when user attempts to add a 9th indicator) */}
        {capWarning && (
          <div
            role="alert"
            className="mt-2 px-2.5 py-1.5 rounded border border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400 text-[11px] font-medium"
          >
            Remove one indicator first
          </div>
        )}
      </div>

      {/* Active Chart Indicators List */}
      <div className="flex-1 overflow-y-auto p-2.5 space-y-1.5">
        <div className="flex items-center justify-between px-0.5 mb-1">
          <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            Active on {activePane.symbol}
          </span>
        </div>

        {activePane.indicators.length === 0 ? (
          <div className="px-3 py-6 text-center text-[11px] text-slate-500 border border-dashed border-slate-200 dark:border-slate-800 rounded-md">
            No indicators on this chart. Search above to add one.
          </div>
        ) : (
          activePane.indicators.map((inst) => {
            const def = INDICATOR_MAP[inst.definitionId];
            if (!def) return null;
            const isExpanded = expandedId === inst.instanceId;
            const primaryParam = def.params.find((p) => p.type === 'number');
            const primaryVal = primaryParam ? inst.params[primaryParam.key] ?? primaryParam.defaultValue : null;

            return (
              <div
                key={inst.instanceId}
                className={`rounded-md border transition-colors ${
                  isExpanded
                    ? 'border-blue-500/70 bg-slate-50/70 dark:bg-[#0E131B]'
                    : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#141A24]'
                }`}
              >
                {/* Indicator Row */}
                <div
                  onClick={() => setExpandedId(isExpanded ? null : inst.instanceId)}
                  className="flex items-center justify-between gap-1.5 px-2 py-2 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40 rounded-md"
                >
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    {isExpanded ? (
                      <ChevronDown className="w-3 h-3 text-slate-400 shrink-0" />
                    ) : (
                      <ChevronRight className="w-3 h-3 text-slate-400 shrink-0" />
                    )}
                    <span
                      className="w-2.5 h-2.5 rounded-xs shrink-0 border border-black/15"
                      style={{
                        backgroundColor: inst.colors[0] ?? '#3B82F6',
                        opacity: inst.visible ? 1 : 0.3,
                      }}
                    />
                    <div className="min-w-0 flex-1">
                      <div
                        className={`truncate font-medium ${
                          inst.visible
                            ? 'text-slate-900 dark:text-slate-100'
                            : 'text-slate-400 line-through'
                        }`}
                      >
                        {def.shortName}
                        {primaryVal !== null ? ` (${primaryVal})` : ''}
                      </div>
                      <div className="text-[10px] text-slate-500 truncate">
                        {def.overlay ? 'Overlay' : 'Below'} · {def.name}
                      </div>
                    </div>
                  </div>

                  {/* Row Controls: Duplicate, Hide/Show, Delete */}
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDuplicate(inst.instanceId);
                      }}
                      className="p-1 rounded text-slate-400 hover:text-blue-500 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                      title="Duplicate indicator"
                      aria-label={`Duplicate ${def.name}`}
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        updateIndicator(inst.instanceId, { visible: !inst.visible }, activePane.id);
                      }}
                      className="p-1 rounded text-slate-400 hover:text-blue-500 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                      title={inst.visible ? 'Hide indicator' : 'Show indicator'}
                      aria-label={inst.visible ? `Hide ${def.name}` : `Show ${def.name}`}
                    >
                      {inst.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (expandedId === inst.instanceId) setExpandedId(null);
                        removeIndicator(inst.instanceId, activePane.id);
                      }}
                      className="p-1 rounded text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 transition-colors"
                      title="Remove indicator"
                      aria-label={`Remove ${def.name}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Inline Live Parameter Editor (updates chart immediately on next frame, no Apply button) */}
                {isExpanded && (
                  <div className="px-2.5 pb-2.5 pt-2 border-t border-slate-200/70 dark:border-slate-800 space-y-2.5">
                    {def.params.map((schema) => {
                      const val = inst.params[schema.key] ?? schema.defaultValue;
                      if (schema.type === 'number') {
                        const numVal = typeof val === 'number' ? val : Number(schema.defaultValue);
                        const draftKey = `${inst.instanceId}:${schema.key}`;
                        const displayVal = draftInputs[draftKey] ?? String(numVal);

                        const commitDraft = (raw: string) => {
                          const parsed = parseFloat(raw);
                          setDraftInputs((prev) => {
                            const next = { ...prev };
                            delete next[draftKey];
                            return next;
                          });
                          if (!Number.isFinite(parsed)) return;
                          const clampedMin = schema.min !== undefined ? Math.max(schema.min, parsed) : parsed;
                          const clamped = schema.max !== undefined ? Math.min(schema.max, clampedMin) : clampedMin;
                          if (clamped !== numVal) {
                            updateIndicator(
                              inst.instanceId,
                              { params: { ...inst.params, [schema.key]: clamped } },
                              activePane.id
                            );
                          }
                        };

                        return (
                          <div key={schema.key} className="space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <label className="text-[11px] text-slate-600 dark:text-slate-300 font-medium">
                                {schema.label}
                              </label>
                              <input
                                type="number"
                                min={schema.min}
                                max={schema.max}
                                step={schema.step ?? 1}
                                value={displayVal}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  setDraftInputs((prev) => ({ ...prev, [draftKey]: raw }));
                                  const next = parseFloat(raw);
                                  if (
                                    Number.isFinite(next) &&
                                    (schema.min === undefined || next >= schema.min) &&
                                    (schema.max === undefined || next <= schema.max)
                                  ) {
                                    updateIndicator(
                                      inst.instanceId,
                                      { params: { ...inst.params, [schema.key]: next } },
                                      activePane.id
                                    );
                                  }
                                }}
                                onBlur={(e) => commitDraft(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    commitDraft((e.target as HTMLInputElement).value);
                                    (e.target as HTMLInputElement).blur();
                                  }
                                }}
                                className="w-16 px-1.5 py-0.5 text-right font-mono tabular-nums text-[11px] rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0E14] text-slate-900 dark:text-slate-100 outline-none focus:border-blue-500"
                              />
                            </div>
                            <input
                              type="range"
                              min={schema.min ?? 1}
                              max={schema.max ?? 100}
                              step={schema.step ?? 1}
                              value={numVal}
                              onChange={(e) => {
                                const next = parseFloat(e.target.value);
                                if (Number.isFinite(next)) {
                                  setDraftInputs((prev) => {
                                    if (!(draftKey in prev)) return prev;
                                    const copy = { ...prev };
                                    delete copy[draftKey];
                                    return copy;
                                  });
                                  updateIndicator(
                                    inst.instanceId,
                                    { params: { ...inst.params, [schema.key]: next } },
                                    activePane.id
                                  );
                                }
                              }}
                              className="w-full kestrel-slider"
                            />
                          </div>
                        );
                      }

                      if (schema.type === 'select' && schema.options) {
                        return (
                          <div key={schema.key} className="flex items-center justify-between gap-2">
                            <label className="text-[11px] text-slate-600 dark:text-slate-300 font-medium">
                              {schema.label}
                            </label>
                            <select
                              value={String(val)}
                              onChange={(e) =>
                                updateIndicator(
                                  inst.instanceId,
                                  { params: { ...inst.params, [schema.key]: e.target.value } },
                                  activePane.id
                                )
                              }
                              className="px-2 py-1 text-[11px] rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B0E14] text-slate-900 dark:text-slate-100"
                            >
                              {schema.options.map((opt) => (
                                <option key={opt} value={opt}>
                                  {opt}
                                </option>
                              ))}
                            </select>
                          </div>
                        );
                      }

                      if (schema.type === 'boolean') {
                        return (
                          <label key={schema.key} className="flex items-center justify-between cursor-pointer">
                            <span className="text-[11px] text-slate-600 dark:text-slate-300 font-medium">
                              {schema.label}
                            </span>
                            <input
                              type="checkbox"
                              checked={Boolean(val)}
                              onChange={(e) =>
                                updateIndicator(
                                  inst.instanceId,
                                  { params: { ...inst.params, [schema.key]: e.target.checked } },
                                  activePane.id
                                )
                              }
                              className="accent-blue-600 rounded"
                            />
                          </label>
                        );
                      }
                      return null;
                    })}

                    {/* Color & Line Width */}
                    <div className="pt-2 border-t border-slate-200/70 dark:border-slate-800 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">Color</span>
                        <div className="flex items-center gap-1">
                          {SWATCHES.map((hex) => (
                            <button
                              key={hex}
                              type="button"
                              onClick={() => {
                                const nextColors = [...inst.colors];
                                nextColors[0] = hex;
                                updateIndicator(inst.instanceId, { colors: nextColors }, activePane.id);
                              }}
                              className={`w-4 h-4 rounded-xs border ${
                                inst.colors[0] === hex
                                  ? 'border-white ring-1 ring-blue-500 scale-110'
                                  : 'border-black/15'
                              }`}
                              style={{ backgroundColor: hex }}
                              aria-label={`Set color ${hex}`}
                            />
                          ))}
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">Width</span>
                        <div className="flex items-center gap-1">
                          {[1, 1.5, 2, 3].map((w) => (
                            <button
                              key={w}
                              type="button"
                              onClick={() => updateIndicator(inst.instanceId, { lineWidth: w }, activePane.id)}
                              className={`px-1.5 py-0.5 rounded font-mono text-[10.5px] ${
                                inst.lineWidth === w
                                  ? 'bg-blue-600 text-white'
                                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                              }`}
                            >
                              {w}px
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
};
