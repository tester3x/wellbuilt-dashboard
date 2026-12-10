import { classifyWell, formatAge } from './dispatchPriority';
import { formatFeetWBM, parseFeetDecimal, parseFlowMinutesPerFoot } from './wbmLevelEstimator';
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
  pullableBarrels: number | null;
  tankCount: number | null;
  nearFull: boolean;
  planningLoadBbls: number;
  route: string;
}

export function chatLoadAvailabilityIssue(facts: AvailableWellFacts, loads: number): string | undefined {
  if (facts.measurementStale) return `The last well reading is ${facts.measuredAge}. A reading less than 24 hours old is needed to assign this request.`;
  if (facts.pullableBarrels == null) return 'Pullable barrels are unknown. Verify the well level and tank settings before assigning.';
  if ((facts.availableLoads ?? 0) >= loads) return;
  const needed = loads * facts.planningLoadBbls;
  return `About ${Math.round(facts.pullableBarrels)} BBL pullable. ${loads === 1 ? 'One load needs' : `${loads} loads need`} ${needed} BBL at the company’s planning size.`;
}

export function chatPartialLoadBarrels(facts: AvailableWellFacts, loads: number): number | null {
  if (loads !== 1 || facts.measurementStale || facts.availableLoads !== 0 ||
    facts.pullableBarrels == null || !Number.isFinite(facts.pullableBarrels)) return null;
  const barrels = Math.min(Math.round(facts.pullableBarrels), facts.planningLoadBbls - 1);
  return barrels > 0 ? barrels : null;
}

/** A post-pull bottom is a measurement. outgoing.currentLevel is a snapshot
 * estimate, so it must never be relabeled as a measured tank level. */
export function availableWellFacts(well: WellResponse, asOfMs: number, planningLoadBbls = 140): AvailableWellFacts {
  const classification = classifyWell(well, asOfMs, { loadBbls: planningLoadBbls });
  const demoSurvey = well.companyId === 'wellbuilt-demo' && typeof well.demoInitialLevelInches === 'number';
  const rawMeasured = demoSurvey ? well.demoInitialLevelInches! / 12 : parseFeetDecimal(well.lastPullBottomLevel);
  const measuredSourceTime = demoSurvey ? well.demoInitialAsOfUTC : well.lastPullDateTimeUTC;
  const parsedTime = measuredSourceTime ? Date.parse(measuredSourceTime) : NaN;
  const measuredAtMs = rawMeasured != null && Number.isFinite(parsedTime) && parsedTime <= asOfMs ? parsedTime : null;
  const measuredLevel = rawMeasured != null && measuredAtMs != null ? formatFeetWBM(rawMeasured) : 'Unavailable';
  const ageHours = measuredAtMs == null ? null : Math.max(0, (asOfMs - measuredAtMs) / 3600000);
  const hasProjection = classification.hasFlow && classification.estFeet != null && measuredAtMs != null;
  // A prior pull resets the usable tank volume. A prediction based on an older
  // threshold must never claim this tank has been ready since before that pull.
  const readyAtMs = classification.predictedReadyAtMs == null || measuredAtMs == null
    ? null : Math.max(classification.predictedReadyAtMs, measuredAtMs);
  const readyAge = readyAtMs != null && readyAtMs <= asOfMs && classification.hasFlow
    ? formatAge((asOfMs - readyAtMs) / 3600000) : null;
  const bblPerFoot = typeof well.bblPerFoot === 'number' && well.bblPerFoot > 0
    ? well.bblPerFoot : typeof well.tanks === 'number' && well.tanks > 0 ? well.tanks * 20 : null;
  const bottom = typeof well.bottomLevel === 'number' && Number.isFinite(well.bottomLevel) ? well.bottomLevel : null;
  const upper = typeof well.tankHeight === 'number' && Number.isFinite(well.tankHeight) && well.tankHeight > 0
    ? well.tankHeight : 20;
  // Down wells have no inflow projection. Their volume is historical and
  // should be displayed with the reading age, including old readings.
  const usableLevel = hasProjection ? classification.estFeet
    : ageHours != null && (classification.state === 'down' || ageHours < 24) ? rawMeasured : null;
  const pullableBarrels = usableLevel != null && bottom != null && bblPerFoot != null
    ? Math.max(0, (Math.min(usableLevel, upper) - bottom) * bblPerFoot) : null;
  const wholeLoads = pullableBarrels == null ? null : Math.floor((pullableBarrels + 1e-7) / planningLoadBbls);
  const flowMinutes = parseFlowMinutesPerFoot(well.flowRate);
  const trend = hasProjection && flowMinutes != null ? (() => {
    const minutes = flowMinutes;
    const hours = Math.floor(minutes / 60), mins = Math.round(minutes % 60);
    return `Rising 1 ft every ${hours ? `${hours}h` : ''}${mins ? ` ${mins}m` : ''}`.trim();
  })() : 'Inflow projection unavailable';
  return {
    measuredLevel,
    measuredAtMs,
    measuredAge: ageHours == null ? 'time unavailable' : formatAge(ageHours),
    measurementStale: ageHours != null && ageHours >= 24,
    estimatedLevel: hasProjection ? classification.estDisplay : null,
    estimatedAtMs: hasProjection ? asOfMs : null,
    readyThreshold: classification.readyFeet == null ? 'Unavailable' : formatFeetWBM(classification.readyFeet),
    readyAge,
    trend,
    availableLoads: wholeLoads,
    pullableBarrels,
    tankCount: typeof well.tanks === 'number' && well.tanks > 0 ? well.tanks : null,
    nearFull: typeof well.tankHeight === 'number' && well.tankHeight > 0
      && usableLevel != null && usableLevel >= well.tankHeight * 0.9,
    planningLoadBbls,
    route: well.route || 'Route unavailable',
  };
}
