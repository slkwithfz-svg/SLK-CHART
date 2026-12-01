import { IndicatorInstance, IndicatorOutput, OHLCV } from '../types/chart';
import { computeIndicator } from '../engine/indicators';
import { computeVolumeProfile, VolumeProfileResult } from '../engine/dataProviders';

export type QuantWorkerRequest =
  | {
      type: 'computeIndicators';
      requestId: number;
      bars: OHLCV[];
      instances: IndicatorInstance[];
    }
  | {
      type: 'computeVolumeProfile';
      requestId: number;
      bars: OHLCV[];
      startIdx: number;
      endIdx: number;
      rows: number;
    };

export type QuantWorkerResponse =
  | {
      type: 'indicatorsResult';
      requestId: number;
      outputs: IndicatorOutput[];
    }
  | {
      type: 'volumeProfileResult';
      requestId: number;
      profile: VolumeProfileResult;
    };

self.onmessage = (event: MessageEvent<QuantWorkerRequest>) => {
  const msg = event.data;

  if (msg.type === 'computeIndicators') {
    const outputs: IndicatorOutput[] = [];
    for (const inst of msg.instances) {
      if (!inst.visible) continue;
      const out = computeIndicator(msg.bars, inst);
      if (out) outputs.push(out);
    }
    const response: QuantWorkerResponse = {
      type: 'indicatorsResult',
      requestId: msg.requestId,
      outputs,
    };
    self.postMessage(response);
    return;
  }

  if (msg.type === 'computeVolumeProfile') {
    const profile = computeVolumeProfile(msg.bars, msg.startIdx, msg.endIdx, msg.rows);
    const response: QuantWorkerResponse = {
      type: 'volumeProfileResult',
      requestId: msg.requestId,
      profile,
    };
    self.postMessage(response);
  }
};
