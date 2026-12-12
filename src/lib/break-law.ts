import { HISTORY, type HistoryRow } from "@/lib/history";
import {
  SIGMA,
  T_MODEL_START,
  daysSinceGenesis,
  fairPriceUsd,
  residualZ,
  tFromIso,
} from "@/lib/powerlaw";

/** Giovanni's popular "old floor": about 40% of the power-law trend. */
export const OLD_FLOOR_RATIO = 0.4;
export const BREAK_YEAR_DAYS = 365;
/** Extra R² at which a curve would actually replace the straight power law. */
export const CURVE_BREAK_DR2 = 0.02;
export const POST_ISO = "2026-12-06";
export const CHECKPOINT_ISO = "2027-12-06";
export const CHECKPOINT_USD = 75_000;

const MODEL_FLOOR_Z = -2;

export type FloorClock = {
  days: number;
  sinceT: number | null;
  year: number;
  pct: number;
};

export type PeakMark = {
  t: number;
  usd: number;
  fair: number;
  ratio: number;
};

export type BreakReading = {
  t: number;
  priceUsd: number;
  fairUsd: number;
  ratio: number;
  z: number;
  oldFloorUsd: number;
  modelFloorUsd: number;
  oldFloor: FloorClock;
  modelFloor: FloorClock;
  peaks: PeakMark[];
  latestPeak: PeakMark | null;
  missedPeak: boolean;
  r2: number;
  r2Curve: number;
  deltaR2: number;
  curvePct: number;
  beta: number;
  checkpointT: number;
  checkpointFairUsd: number;
  daysIntoCheckpoint: number;
  checkpointPct: number;
};

function clock(days: number, sinceT: number | null): FloorClock {
  const capped = Math.max(0, days);
  return {
    days: capped,
    sinceT,
    year: BREAK_YEAR_DAYS,
    pct: Math.min(100, (capped / BREAK_YEAR_DAYS) * 100),
  };
}

function streakBelow(
  rows: { t: number; usd: number }[],
  below: (t: number, usd: number) => boolean,
): FloorClock {
  let lastT: number | null = null;
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i]!;
    if (row.usd > 0 && row.t >= T_MODEL_START) {
      lastT = row.t;
      break;
    }
  }
  if (lastT == null) return clock(0, null);
  let since: number | null = null;
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i]!;
    if (!(row.usd > 0) || row.t < T_MODEL_START || row.t > lastT) continue;
    if (!below(row.t, row.usd)) break;
    since = row.t;
  }
  if (since == null) return clock(0, null);
  return clock(lastT - since + 1, since);
}

function solve3(a: number[][], b: number[]): number[] | null {
  const m = a.map((row, i) => [...row, b[i]!]);
  for (let col = 0; col < 3; col++) {
    let pivot = col;
    for (let r = col + 1; r < 3; r++) {
      if (Math.abs(m[r]![col]!) > Math.abs(m[pivot]![col]!)) pivot = r;
    }
    if (Math.abs(m[pivot]![col]!) < 1e-12) return null;
    if (pivot !== col) {
      const swap = m[col]!;
      m[col] = m[pivot]!;
      m[pivot] = swap;
    }
    const div = m[col]![col]!;
    for (let c = col; c < 4; c++) m[col]![c]! /= div;
    for (let r = 0; r < 3; r++) {
      if (r === col) continue;
      const f = m[r]![col]!;
      for (let c = col; c < 4; c++) m[r]![c]! -= f * m[col]![c]!;
    }
  }
  return [m[0]![3]!, m[1]![3]!, m[2]![3]!];
}

function curvature(rows: { t: number; usd: number }[]): {
  r2: number;
  r2Curve: number;
  beta: number;
} {
  let n = 0;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  const pts: { x: number; y: number }[] = [];
  for (const row of rows) {
    if (row.t < T_MODEL_START || !(row.usd > 0)) continue;
    const x = Math.log10(row.t);
    const y = Math.log10(row.usd);
    pts.push({ x, y });
    n++;
    sx += x;
    sy += y;
    sxx += x * x;
    sxy += x * y;
    syy += y * y;
  }
  if (n < 30) return { r2: 0, r2Curve: 0, beta: 0 };
  const den = n * sxx - sx * sx;
  const beta = den === 0 ? 0 : (n * sxy - sx * sy) / den;
  const intercept = (sy - beta * sx) / n;
  let ssTot = 0;
  let ssLin = 0;
  const mean = sy / n;
  for (const pt of pts) {
    const dy = pt.y - mean;
    ssTot += dy * dy;
    const e = pt.y - (intercept + beta * pt.x);
    ssLin += e * e;
  }
  const r2 = ssTot > 0 ? 1 - ssLin / ssTot : 0;
  let sxxx = 0;
  let sxxxx = 0;
  let sxxy = 0;
  const meanX = sx / n;
  for (const pt of pts) {
    const x = pt.x - meanX;
    sxxx += x * x * x;
    sxxxx += x * x * x * x;
    sxxy += x * x * pt.y;
  }
  let sxxc = 0;
  let sxyc = 0;
  let sxc = 0;
  for (const pt of pts) {
    const x = pt.x - meanX;
    sxc += x;
    sxxc += x * x;
    sxyc += x * pt.y;
  }
  const coef = solve3(
    [
      [n, sxc, sxxc],
      [sxc, sxxc, sxxx],
      [sxxc, sxxx, sxxxx],
    ],
    [sy, sxyc, sxxy],
  );
  if (!coef || !(ssTot > 0)) return { r2, r2Curve: r2, beta };
  let ssQ = 0;
  for (const pt of pts) {
    const x = pt.x - meanX;
    const fit = coef[0]! + coef[1]! * x + coef[2]! * x * x;
    const e = pt.y - fit;
    ssQ += e * e;
  }
  return { r2, r2Curve: 1 - ssQ / ssTot, beta };
}

const ERA_ENDS = ["2012-01-01", "2015-01-01", "2019-01-01", "2023-01-01"];

function cyclePeaks(rows: { t: number; usd: number }[]): PeakMark[] {
  const bounds = [T_MODEL_START, ...ERA_ENDS.map((iso) => tFromIso(iso) ?? T_MODEL_START)];
  const lastT = rows[rows.length - 1]?.t ?? bounds[bounds.length - 1]!;
  bounds.push(lastT + 1);
  const peaks: PeakMark[] = [];
  for (let i = 0; i < bounds.length - 1; i++) {
    const lo = bounds[i]!;
    const hi = bounds[i + 1]!;
    let best: { t: number; usd: number } | null = null;
    for (const row of rows) {
      if (row.t < lo || row.t >= hi || !(row.usd > 0)) continue;
      if (!best || row.usd > best.usd) best = { t: row.t, usd: row.usd };
    }
    if (!best) continue;
    const fair = fairPriceUsd(best.t);
    if (!(fair > 0)) continue;
    peaks.push({ t: best.t, usd: best.usd, fair, ratio: best.usd / fair });
  }
  return peaks;
}

export function readBreakLaw(rows: HistoryRow[] = HISTORY): BreakReading | null {
  const usable = rows.filter((row) => row.usd > 0 && row.t >= T_MODEL_START);
  const last = usable[usable.length - 1];
  if (!last) return null;
  const fairUsd = fairPriceUsd(last.t);
  if (!(fairUsd > 0)) return null;
  const oldFloorUsd = OLD_FLOOR_RATIO * fairUsd;
  const modelFloorUsd = fairUsd * 10 ** (MODEL_FLOOR_Z * SIGMA);
  const curve = curvature(usable);
  const deltaR2 = Math.max(0, curve.r2Curve - curve.r2);
  const postT = tFromIso(POST_ISO) ?? last.t;
  const checkpointT = tFromIso(CHECKPOINT_ISO) ?? last.t;
  const span = Math.max(1, checkpointT - postT);
  const into = Math.min(span, Math.max(0, last.t - postT));
  const peaks = cyclePeaks(usable);
  const latestPeak = peaks[peaks.length - 1] ?? null;
  return {
    t: last.t,
    priceUsd: last.usd,
    fairUsd,
    ratio: last.usd / fairUsd,
    z: residualZ(last.usd, last.t),
    oldFloorUsd,
    modelFloorUsd,
    oldFloor: streakBelow(usable, (t, usd) => usd < OLD_FLOOR_RATIO * fairPriceUsd(t)),
    modelFloor: streakBelow(usable, (t, usd) => usd < fairPriceUsd(t) * 10 ** (MODEL_FLOOR_Z * SIGMA)),
    peaks,
    latestPeak,
    missedPeak: peaks.some((peak) => peak.ratio < 1),
    r2: curve.r2,
    r2Curve: curve.r2Curve,
    deltaR2,
    curvePct: Math.min(100, (deltaR2 / CURVE_BREAK_DR2) * 100),
    beta: curve.beta,
    checkpointT,
    checkpointFairUsd: fairPriceUsd(checkpointT),
    daysIntoCheckpoint: into,
    checkpointPct: Math.min(100, (into / span) * 100),
  };
}

/** Replace today's close with the live print so the watches move with the price. */
export function withLiveSpot(
  reading: BreakReading,
  rows: HistoryRow[],
  spotUsd: number,
): BreakReading {
  if (!(spotUsd > 0)) return reading;
  const tNow = daysSinceGenesis();
  const fairUsd = fairPriceUsd(tNow);
  if (!(fairUsd > 0)) return reading;
  const series = rows.filter((row) => row.usd > 0 && row.t >= T_MODEL_START && row.t < tNow);
  series.push({ t: tNow, usd: spotUsd, cad: 0, xau: 0 });
  const postT = tFromIso(POST_ISO) ?? tNow;
  const span = Math.max(1, reading.checkpointT - postT);
  const into = Math.min(span, Math.max(0, tNow - postT));
  return {
    ...reading,
    t: tNow,
    priceUsd: spotUsd,
    fairUsd,
    ratio: spotUsd / fairUsd,
    z: residualZ(spotUsd, tNow),
    oldFloorUsd: OLD_FLOOR_RATIO * fairUsd,
    modelFloorUsd: fairUsd * 10 ** (MODEL_FLOOR_Z * SIGMA),
    oldFloor: streakBelow(series, (t, usd) => usd < OLD_FLOOR_RATIO * fairPriceUsd(t)),
    modelFloor: streakBelow(series, (t, usd) => usd < fairPriceUsd(t) * 10 ** (MODEL_FLOOR_Z * SIGMA)),
    daysIntoCheckpoint: into,
    checkpointPct: Math.min(100, (into / span) * 100),
  };
}
