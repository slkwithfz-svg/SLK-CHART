import React, { useEffect } from 'react';
import { TopToolbar } from './components/TopToolbar';
import { DrawingToolbar } from './components/DrawingToolbar';
import { ChartCanvas } from './components/ChartCanvas';
import { IndicatorPanel } from './components/IndicatorPanel';
import { RightSidebar } from './components/RightSidebar';
import { BottomDrawer } from './components/BottomDrawer';
import { WorkspaceModals } from './components/WorkspaceModals';
import { OfflineIndicator } from './components/PWAInstallButton';
import { BarReplayBar } from './components/BarReplayBar';
import { useWorkspaceStore } from './store/useWorkspaceStore';
import { SavedWorkspaceLayout } from './types/chart';

export default function App() {
  const layoutMode = useWorkspaceStore((s) => s.layoutMode);
  const activeChartId = useWorkspaceStore((s) => s.activeChartId);
  const charts = useWorkspaceStore((s) => s.charts);
  const theme = useWorkspaceStore((s) => s.theme);
  const toastMessage = useWorkspaceStore((s) => s.toastMessage);

  const setActiveChartId = useWorkspaceStore((s) => s.setActiveChartId);
  const setActiveTool = useWorkspaceStore((s) => s.setActiveTool);
  const setSelectedDrawingId = useWorkspaceStore((s) => s.setSelectedDrawingId);
  const setModal = useWorkspaceStore((s) => s.setModal);
  const hydrateFromSnapshot = useWorkspaceStore((s) => s.hydrateFromSnapshot);
  const showToast = useWorkspaceStore((s) => s.showToast);

  // Sync Tailwind v4 dark & high-contrast classes and PWA theme-color cleanly
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'light') {
      root.classList.remove('dark', 'high-contrast');
    } else if (theme === 'high-contrast') {
      root.classList.add('dark', 'high-contrast');
    } else {
      root.classList.add('dark');
      root.classList.remove('high-contrast');
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', theme === 'light' ? '#FFFFFF' : theme === 'high-contrast' ? '#000000' : '#0B0E14');
    }
  }, [theme]);

  // Hydrate shared snapshot from ?snap=<id> URL query if present
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const snapId = params.get('snap');
    if (!snapId) return;
    fetch(`/api/snapshots/${encodeURIComponent(snapId)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: Partial<SavedWorkspaceLayout> | null) => {
        if (data && data.charts) {
          hydrateFromSnapshot(data);
          showToast('Loaded shared workspace snapshot');
        }
      })
      .catch(() => {});
  }, [hydrateFromSnapshot, showToast]);

  // Global power-user keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput = Boolean(target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setModal('symbolSearchOpen', true);
        return;
      }

      if (e.key === 'Escape') {
        setActiveTool('cursor');
        setSelectedDrawingId(null);
        setModal('symbolSearchOpen', false);
        setModal('indicatorModalOpen', false);
        setModal('settingsModalOpen', false);
        setModal('alertModalOpen', false);
        setModal('shortcutsModalOpen', false);
        setModal('aiModalOpen', false);
        return;
      }

      if (inInput) return;

      if (e.key === '/') {
        e.preventDefault();
        setModal('indicatorModalOpen', true);
      } else if (e.key === '?') {
        e.preventDefault();
        setModal('shortcutsModalOpen', true);
      } else if (e.altKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        setModal('alertModalOpen', true);
      } else if (e.altKey && e.key.toLowerCase() === 't') {
        e.preventDefault();
        setActiveTool('trendline');
      } else if (e.altKey && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        setActiveTool('horizontal');
      } else if (e.altKey && e.key.toLowerCase() === 'v') {
        e.preventDefault();
        setActiveTool('vertical');
      } else if (e.altKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setActiveTool('fibRetracement');
      } else if (e.altKey && e.key.toLowerCase() === 'r') {
        e.preventDefault();
        setActiveTool('rectangle');
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [setActiveTool, setSelectedDrawingId, setModal]);

  const visibleCharts =
    layoutMode === '1'
      ? charts.slice(0, 1)
      : layoutMode === '2v' || layoutMode === '2h'
        ? charts.slice(0, 2)
        : charts.slice(0, 4);

  const gridClass =
    layoutMode === '1'
      ? 'grid-cols-1 grid-rows-1'
      : layoutMode === '2v'
        ? 'grid-cols-1 md:grid-cols-2 grid-rows-2 md:grid-rows-1'
        : layoutMode === '2h'
          ? 'grid-cols-1 grid-rows-2'
          : 'grid-cols-1 md:grid-cols-2 grid-rows-4 md:grid-rows-2';

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-slate-50 dark:bg-[#0B0E14] text-slate-900 dark:text-slate-100">
      {/* Top Toolbar */}
      <TopToolbar />

      {/* Main Workspace Area */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left Drawing Tool Rail */}
        <DrawingToolbar />

        {/* Center Multi-Chart Grid + Bottom Quant Drawer */}
        <main className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
          <div className={`flex-1 grid ${gridClass} gap-px bg-slate-200 dark:bg-slate-800 min-h-0 overflow-hidden`}>
            {visibleCharts.map((pane) => (
              <div key={pane.id} className="min-w-0 min-h-0 overflow-hidden bg-white dark:bg-[#0B0E14]">
                <ChartCanvas
                  pane={pane}
                  isActive={pane.id === activeChartId}
                  onActivate={() => setActiveChartId(pane.id)}
                />
              </div>
            ))}
          </div>

          <BarReplayBar />
          <BottomDrawer />
        </main>

        {/* Unified Docked Indicator Panel */}
        <IndicatorPanel />

        {/* Right Sidebar (Watchlists, Alerts, Object Tree, News) */}
        <RightSidebar />
      </div>

      {/* Modals */}
      <WorkspaceModals />

      {/* Offline Connectivity Indicator */}
      <OfflineIndicator />

      {/* Subtle Transient Toast */}
      {toastMessage && (
        <div
          role="status"
          className="fixed bottom-12 left-1/2 -translate-x-1/2 z-50 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#161C27] text-slate-900 dark:text-slate-100 shadow-xl text-xs font-medium"
        >
          {toastMessage}
        </div>
      )}
    </div>
  );
}
