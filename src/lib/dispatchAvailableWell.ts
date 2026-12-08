import { classifyWell, formatAge } from './dispatchPriority';
import { formatFeetWBM, parseFeetDecimal } from './wbmLevelEstimator';
import type { WellResponse } from './wellPoolCore';

export interface AvailableWellFacts {
  measuredLevel: string;
  measuredAtMs: number | null;
  measuredAge: string;
  measurementStale: boolean;
  estimatedLevel: string | null;
  estimatedAtMs: number | null;
  readyThreshold: string;
  readyAge: string | null;
  trend: string;
  availableLoads: number | null;
  route: string;
}

/** A post-pull bottom is a measurement. outgoing.currentLevel is a snapshot
 * estimate, so it must never be relabeled as a measured tank level. */
export function availableWellFacts(well: WellResponse, asOfMs: number): AvailableWellFacts {
  const classification = classifyWell(well, asOfMs);
  const demoSurvey = well.companyId === 'wellbuilt-demo' && typeof well.demoInitialLevelInches === 'number';
  const rawMeasured = demoSurvey ? well.demoInitialLevelInches! / 12 : parseFeetDecimal(well.lastPullBottomLevel);
  const measuredSourceTime = demoSurvey ? well.demoInitialAsOfUTC : well.lastPullDateTimeUTC;
  const parsedTime = measuredSourceTime ? Date.parse(measuredSourceTime) : NaN;
  const measuredAtMs = rawMeasured != null && Number.isFinite(parsedTime) && parsedTime <= asOfMs ? parsedTime : null;
  const measuredLevel = rawMeasured != null && measuredAtMs != null ? formatFeetWBM(rawMeasured) : 'Unavailable';
  const ageHours = measuredAtMs == null ? null : Math.max(0, (asOfMs - measuredAtMs) / 3600000);
  const hasProjection = classification.hasFlow && classification.estFeet != null && measuredAtMs != null;
  const readyAge = classification.predictedReadyAtMs != null && classification.predictedReadyAtMs <= asOfMs
    && classification.hasFlow ? formatAge((asOfMs - classification.predictedReadyAtMs) / 3600000) : null;
  return {
    measuredLevel,
    measuredAtMs,
    measuredAge: ageHours == null ? 'time unavailable' : formatAge(ageHours),
    measurementStale: ageHours != null && ageHours >= 24,
    estimatedLevel: hasProjection ? classification.estDisplay : null,
    estimatedAtMs: hasProjection ? asOfMs : null,
    readyThreshold: classification.readyFeet == null ? 'Unavailable' : formatFeetWBM(classification.readyFeet),
    readyAge,
    trend: hasProjection ? `Rising · ${well.flowRate} per ft` : 'Inflow projection unavailable',
    availableLoads: hasProjection && classification.state === 'pull-now' ? classification.availableLoads : null,
    route: well.route || 'Route unavailable',
  };
}
