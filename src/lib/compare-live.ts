import { createServerFn } from "@tanstack/react-start";
import { assetSeries, type AssetId, type AssetPoint } from "@/lib/compare";
import { daysSinceGenesis, GENESIS_UTC, MS_PER_DAY } from "@/lib/powerlaw";

export type CompareTail = { id: AssetId; points: AssetPoint[] };

const FEEDS: { id: AssetId; symbol: string; cad: boolean }[] = [
  { id: "spx", symbol: "^SP500TR", cad: false },
  { id: "tsx", symbol: "XIC.TO", cad: true },
  { id: "cnq", symbol: "CNQ.TO", cad: true },
  { id: "nvda", symbol: "NVDA", cad: false },
  { id: "aapl", symbol: "AAPL", cad: false },
  { id: "cost", symbol: "COST", cad: false },
];

type Bar = { t: number; px: number };

function tFromSec(sec: number): number {
  return Math.round((sec * 1000 - GENESIS_UTC) / MS_PER_DAY);
}

async function yahooBars(symbol: string, startSec: number): Promise<{ bars: Bar[]; market: number }> {
  const endSec = Math.floor(Date.now() / 1000) + 86_400;
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&period1=${startSec}&period2=${endSec}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { accept: "application/json", "user-agent": "Mozilla/5.0" },
    });
    if (!res.ok) return { bars: [], market: 0 };
    const json = (await res.json()) as {
      chart?: {
        result?: Array<{
          timestamp?: number[];
          meta?: { regularMarketPrice?: number };
          indicators?: {
            quote?: Array<{ close?: Array<number | null> }>;
            adjclose?: Array<{ adjclose?: Array<number | null> }>;
          };
        }>;
      };
    };
    const row = json.chart?.result?.[0];
    const ts = row?.timestamp;
    const adj = row?.indicators?.adjclose?.[0]?.adjclose;
    const close = row?.indicators?.quote?.[0]?.close;
    const series = adj?.some((value) => Number(value) > 0) ? adj : close;
    if (!ts || !series) return { bars: [], market: 0 };
    const bars: Bar[] = [];
    for (let i = 0; i < ts.length; i++) {
      const px = Number(series[i]);
      const sec = Number(ts[i]);
      if (!(px > 0) || !Number.isFinite(sec)) continue;
      bars.push({ t: tFromSec(sec), px });
    }
    bars.sort((a, b) => a.t - b.t);
    return { bars, market: Number(row?.meta?.regularMarketPrice) || 0 };
  } catch {
    return { bars: [], market: 0 };
  } finally {
    clearTimeout(timer);
  }
}

function rateAt(bars: Bar[], t: number): number {
  let rate = 0;
  for (const bar of bars) {
    if (bar.t > t) break;
    rate = bar.px;
  }
  return rate > 0 ? rate : (bars[0]?.px ?? 0);
}

function tailFor(
  id: AssetId,
  cad: boolean,
  bars: Bar[],
  market: number,
  fxBars: Bar[],
): AssetPoint[] {
  const base = assetSeries(id);
  const last = base[base.length - 1];
  if (!last || bars.length === 0) return [];
  const usdOf = (t: number, px: number) => {
    if (!cad) return px;
    const fx = rateAt(fxBars, t);
    return fx > 0 ? px * fx : px;
  };
  let anchor = bars.find((bar) => bar.t === last.t);
  if (!anchor) {
    const near = bars.filter((bar) => Math.abs(bar.t - last.t) <= 4);
    near.sort((a, b) => Math.abs(a.t - last.t) - Math.abs(b.t - last.t));
    anchor = near[0];
  }
  if (!anchor) return [];
  const anchorUsd = usdOf(anchor.t, anchor.px);
  const ratio = anchorUsd > 0 ? last.usd / anchorUsd : 0;
  if (!(ratio > 0.5 && ratio < 2)) return [];
  const extra: AssetPoint[] = [];
  for (const bar of bars) {
    if (bar.t <= last.t) continue;
    const usd = usdOf(bar.t, bar.px) * ratio;
    if (usd > 0) extra.push({ t: bar.t, usd });
  }
  const today = daysSinceGenesis();
  if (market > 0 && today >= last.t) {
    const live = usdOf(today, market) * ratio;
    if (live > 0) {
      const same = extra.findIndex((point) => point.t === today);
      if (same >= 0) extra[same] = { t: today, usd: live };
      else extra.push({ t: today, usd: live });
    }
  }
  if (extra.length > 0 && today > extra[extra.length - 1]!.t) {
    extra.push({ t: today, usd: extra[extra.length - 1]!.usd });
  }
  return extra;
}

/** Daily bars after the bundled file, joined onto its last close, plus the live print. */
/** Daily bars after the bundled file, joined onto its last close, plus the live print. */
export const getLiveCompare = createServerFn({ method: "GET" }).handler(async (): Promise<CompareTail[]> => {
  const base = assetSeries("nvda");
  const lastT = base[base.length - 1]?.t ?? assetSeries("spx").at(-1)?.t ?? 0;
  const startSec = Math.floor((GENESIS_UTC + Math.max(0, lastT - 14) * MS_PER_DAY) / 1000);
  const [fx, ...feeds] = await Promise.all([
    yahooBars("CADUSD=X", startSec),
    ...FEEDS.map((feed) => yahooBars(feed.symbol, startSec)),
  ]);
  return FEEDS.map((feed, i) => ({
    id: feed.id,
    points: tailFor(feed.id, feed.cad, feeds[i]?.bars ?? [], feeds[i]?.market ?? 0, fx.bars),
  })).filter((tail) => tail.points.length > 0);
});

export function mergeLiveAsset(id: AssetId, extra: AssetPoint[] | undefined): AssetPoint[] {
  const base = assetSeries(id);
  if (!extra || extra.length === 0) return base;
  const lastT = base[base.length - 1]?.t ?? -1;
  const add = extra.filter((point) => point.t > lastT && point.usd > 0);
  if (add.length === 0) return base;
  return base.concat(add);
}
