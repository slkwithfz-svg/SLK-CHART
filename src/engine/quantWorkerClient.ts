import { IndicatorInstance, IndicatorOutput, OHLCV } from '../types/chart';
import { computeIndicator } from './indicators';
import { computeVolumeProfile, VolumeProfileResult } from './dataProviders';
import type { QuantWorkerResponse } from '../workers/quantWorker';

interface PendingEntry {
  resolve: (res: QuantWorkerResponse) => void;
  fallback: () => void;
  timer: ReturnType<typeof setTimeout>;
}

class QuantWorkerClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, PendingEntry>();

  constructor() {
    this.initWorker();
  }

  private initWorker() {
    if (typeof window === 'undefined' || typeof Worker === 'undefined') return;
    try {
      const worker = new Worker(new URL('../workers/quantWorker.ts', import.meta.url), {
        type: 'module',
      });
      worker.onmessage = (e: MessageEvent<QuantWorkerResponse>) => {
        const entry = this.pending.get(e.data.requestId);
        if (entry) {
          clearTimeout(entry.timer);
          this.pending.delete(e.data.requestId);
          entry.resolve(e.data);
        }
      };
      worker.onerror = () => {
        // Resolve every in-flight promise via synchronous fallback so callers never hang forever
        const entries = Array.from(this.pending.values());
        this.pending.clear();
        try {
          worker.terminate();
        } catch {
          // ignore
        }
        if (this.worker === worker) this.worker = null;
        for (const entry of entries) {
          clearTimeout(entry.timer);
          entry.fallback();
        }
      };
      this.worker = worker;
    } catch {
      this.worker = null;
    }
  }

  private computeIndicatorsSync(bars: OHLCV[], visible: IndicatorInstance[]): IndicatorOutput[] {
    const out: IndicatorOutput[] = [];
    for (const inst of visible) {
      const res = computeIndicator(bars, inst);
      if (res) out.push(res);
    }
    return out;
  }

  public async computeIndicators(
    bars: OHLCV[],
    instances: IndicatorInstance[]
  ): Promise<IndicatorOutput[]> {
    const visible = instances.filter((i) => i.visible);
    if (bars.length === 0 || visible.length === 0) return [];

    // For small bar counts (<1200) and <=3 indicators, main thread takes <0.4ms (avoids clone overhead);
    // for larger datasets or multi-indicator stacks, offload to Web Worker so 60–120fps stays untouched!
    if (!this.worker || (bars.length < 1200 && visible.length <= 3)) {
      return this.computeIndicatorsSync(bars, visible);
    }

    const requestId = this.nextId++;
    return new Promise<IndicatorOutput[]>((resolve) => {
      const fallback = () => resolve(this.computeIndicatorsSync(bars, visible));
      const timer = setTimeout(() => {
        if (this.pending.delete(requestId)) fallback();
      }, 4000);

      this.pending.set(requestId, {
        resolve: (msg) => {
          if (msg.type === 'indicatorsResult') resolve(msg.outputs);
          else fallback();
        },
        fallback,
        timer,
      });

      try {
        this.worker!.postMessage({
          type: 'computeIndicators',
          requestId,
          bars,
          instances: visible,
        });
      } catch {
        clearTimeout(timer);
        this.pending.delete(requestId);
        fallback();
      }
    });
  }

  public async computeVolumeProfile(
    bars: OHLCV[],
    startIdx: number,
    endIdx: number,
    rows = 36
  ): Promise<VolumeProfileResult> {
    if (bars.length === 0) {
      return { buckets: [], pocPrice: 0, vahPrice: 0, valPrice: 0, maxVol: 0 };
    }
    if (!this.worker || endIdx - startIdx < 600) {
      return computeVolumeProfile(bars, startIdx, endIdx, rows);
    }

    const requestId = this.nextId++;
    return new Promise<VolumeProfileResult>((resolve) => {
      const fallback = () => resolve(computeVolumeProfile(bars, startIdx, endIdx, rows));
      const timer = setTimeout(() => {
        if (this.pending.delete(requestId)) fallback();
      }, 4000);

      this.pending.set(requestId, {
        resolve: (msg) => {
          if (msg.type === 'volumeProfileResult') resolve(msg.profile);
          else fallback();
        },
        fallback,
        timer,
      });

      try {
        this.worker!.postMessage({
          type: 'computeVolumeProfile',
          requestId,
          bars,
          startIdx,
          endIdx,
          rows,
        });
      } catch {
        clearTimeout(timer);
        this.pending.delete(requestId);
        fallback();
      }
    });
  }
}

export const quantWorkerClient = new QuantWorkerClient();
