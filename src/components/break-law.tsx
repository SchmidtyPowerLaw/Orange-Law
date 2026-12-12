import { useMemo, type ReactNode } from "react";
import { formatDay, formatPrice, type Currency } from "@/lib/format";
import type { HistoryRow } from "@/lib/history";
import {
  BREAK_YEAR_DAYS,
  CHECKPOINT_USD,
  CURVE_BREAK_DR2,
  readBreakLaw,
  withLiveSpot,
} from "@/lib/break-law";
import { isoFromDay } from "@/lib/powerlaw";

function money(usd: number, currency: Currency, scale: number): string {
  return formatPrice(usd * (scale > 0 ? scale : 1), currency);
}

function Meter({
  pct,
  label,
  right,
}: {
  pct: number;
  label: string;
  right: string;
}) {
  const fill = Math.max(0, Math.min(100, pct));
  const color = fill >= 80 ? "#ff4b6a" : fill >= 40 ? "#ff8a3d" : "#ff5a12";
  return (
    <div>
      <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-xs">
        <span className="min-w-0 text-muted-foreground">{label}</span>
        <span className="shrink-0 font-mono tabular-nums text-foreground">{right}</span>
      </div>
      <div
        className="h-3 overflow-hidden rounded-full bg-card"
        role="meter"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(fill)}
        aria-label={label}
      >
        <div
          className="h-full rounded-full"
          style={{ width: `${fill}%`, background: color, minWidth: fill > 0 ? 6 : 0 }}
        />
      </div>
    </div>
  );
}

function Condition({
  n,
  title,
  children,
}: {
  n: number;
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0 rounded-lg bg-raised px-3 py-4 sm:px-4 sm:py-5 md:px-5">
      <p className="text-xs font-medium uppercase tracking-[0.14em] text-primary sm:tracking-[0.18em]">
        Condition {n}
      </p>
      <h3 className="mt-1.5 text-pretty font-display text-base leading-snug text-foreground sm:text-lg">
        {title}
      </h3>
      {children}
    </div>
  );
}

export function BreakLaw({
  rows,
  currency,
  scale,
  spotUsd,
}: {
  rows: HistoryRow[];
  currency: Currency;
  scale: number;
  spotUsd: number;
}) {
  const base = useMemo(() => readBreakLaw(rows), [rows]);
  const reading = useMemo(
    () => (base ? withLiveSpot(base, rows, spotUsd) : null),
    [base, rows, spotUsd],
  );
  if (!reading) return null;
  const peak = reading.latestPeak;
  const peakPct = peak ? Math.max(0, Math.min(100, (peak.ratio / 2) * 100)) : 0;

  return (
    <section className="min-w-0 overflow-hidden rounded-xl bg-card p-3 shadow-[var(--shadow-border)] sm:p-5 md:p-6">
      <p className="text-xs font-medium uppercase tracking-[0.14em] text-muted-foreground sm:tracking-[0.16em]">
        Giovanni, 6 Dec 2026
      </p>
      <h2 className="mt-2 text-pretty font-display text-xl leading-tight text-foreground sm:text-2xl">
        What would it take to break the power law?
      </h2>
      <p className="mt-2 max-w-3xl text-sm leading-relaxed text-muted-foreground">
        One crash does not. Giovanni’s test is a persistent failure: a year under the old floor
        near 40% of trend, a full cycle whose peak never reaches the trend, or a bend in the
        exponent big enough to beat the straight line. Today is{" "}
        <span className="font-mono text-primary">{(reading.ratio * 100).toFixed(0)}%</span> of
        trend ({money(reading.priceUsd, currency, scale)} against{" "}
        {money(reading.fairUsd, currency, scale)}), about{" "}
        <span className="font-mono text-foreground">{reading.z.toFixed(1)}σ</span> on this model.
        His −4.2σ uses a volatility that shrinks over time. This fit keeps one σ, so the same
        price is a deep print, not a once-in-180-years event. Four watches follow.
      </p>

      <div className="mt-6 flex flex-col gap-6 sm:mt-8 sm:gap-8 md:gap-10">
        <Condition n={1} title="Stuck under the old floor">
          <p className="mt-2 max-w-3xl text-sm text-muted-foreground">
            The popular floor is about 40% of trend,{" "}
            {money(reading.oldFloorUsd, currency, scale)} today. Live price is{" "}
            {money(reading.priceUsd, currency, scale)},{" "}
            {reading.priceUsd < reading.oldFloorUsd ? "under" : "above"} that floor by{" "}
            {money(Math.abs(reading.oldFloorUsd - reading.priceUsd), currency, scale)}. A year
            under it, without the usual recovery, is the first break he counts. This run is{" "}
            {reading.oldFloor.days.toLocaleString("en-CA")} day
            {reading.oldFloor.days === 1 ? "" : "s"}
            {reading.oldFloor.sinceT != null
              ? `, since ${formatDay(reading.oldFloor.sinceT)}`
              : ""}
            .
          </p>
          <div className="mt-4">
            <Meter
              pct={reading.oldFloor.pct}
              label={`Toward ${BREAK_YEAR_DAYS} days`}
              right={`${reading.oldFloor.pct.toFixed(0)}% of a year`}
            />
          </div>
          <p className="mt-4 text-sm text-muted-foreground">
            Same watch, stricter line. This chart’s own floor is −2σ, about{" "}
            {money(reading.modelFloorUsd, currency, scale)}, near 25% of trend. Price is{" "}
            {reading.modelFloor.days > 0 ? "under" : "still above"} it
            {reading.modelFloor.days > 0
              ? ` (${reading.modelFloor.days.toLocaleString("en-CA")} days)`
              : ""}
            .
          </p>
          <div className="mt-3">
            <Meter
              pct={reading.modelFloor.pct}
              label="Toward a year under the −2σ floor"
              right={
                reading.modelFloor.days > 0
                  ? `${reading.modelFloor.pct.toFixed(0)}% of a year`
                  : "Not started"
              }
            />
          </div>
        </Condition>

        <Condition n={2} title="A cycle peak that misses the trend">
          <p className="mt-2 max-w-3xl text-sm text-muted-foreground">
            {peak
              ? `The latest cycle high, ${formatDay(peak.t)}, was ${peak.ratio.toFixed(2)}× trend. It cleared the line. A miss would be the first.`
              : "No cycle peak in the series yet."}
          </p>
          <div className="relative mt-4 h-3 rounded-full bg-card">
            <div
              className="absolute inset-y-0 left-0 rounded-l-full bg-[#ff4b6a]/35"
              style={{ width: "50%" }}
            />
            <div className="absolute inset-y-0 left-1/2 w-px bg-foreground/80" />
            {peak ? (
              <div
                className="absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-background"
                style={{
                  left: `clamp(8px, ${peakPct}%, calc(100% - 8px))`,
                  background: peak.ratio >= 1 ? "#5dff7a" : "#ff4b6a",
                }}
              />
            ) : null}
          </div>
          <div className="mt-1.5 flex justify-between font-mono text-[10px] text-muted-foreground">
            <span>0×</span>
            <span>2×</span>
          </div>
          <p className="mt-1 text-[11px] leading-snug text-muted-foreground">
            A miss sits left of the center line. The line is the trend.
          </p>
          <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-muted-foreground">
            {reading.peaks.map((item) => (
              <li key={item.t} className={item.ratio >= 1 ? "text-foreground" : "text-[#ff4b6a]"}>
                {isoFromDay(item.t).slice(0, 4)} {item.ratio.toFixed(2)}×
              </li>
            ))}
          </ul>
        </Condition>

        <Condition n={3} title="The exponent bends">
          <p className="mt-2 max-w-3xl text-sm text-muted-foreground">
            A curve fitted to the same days lifts R² by {reading.deltaR2.toFixed(4)}, from{" "}
            {reading.r2.toFixed(3)} to {reading.r2Curve.toFixed(3)}. The fitted slope is{" "}
            {reading.beta.toFixed(2)}, against 5.69 in the published line. Calling the law broken
            would take about {CURVE_BREAK_DR2.toFixed(2)} extra R², enough to change the story
            rather than a bend still inside the noise.
          </p>
          <div className="mt-4">
            <Meter
              pct={reading.curvePct}
              label="Toward a curve that replaces the line"
              right={`${reading.curvePct.toFixed(0)}%`}
            />
          </div>
        </Condition>

        <Condition n={4} title="Still cheap a year from his post">
          <p className="mt-2 max-w-3xl text-sm text-muted-foreground">
            Still under about {money(CHECKPOINT_USD, currency, scale)} on{" "}
            {formatDay(reading.checkpointT)} would be his first serious evidence. That date is{" "}
            {Math.max(0, reading.checkpointT - reading.t).toLocaleString("en-CA")} days out. On
            this model the trend that day is {money(reading.checkpointFairUsd, currency, scale)},
            higher than the ~$118k center of his own range, because the two fits are not the same
            number.
          </p>
          <div className="mt-4">
            <Meter
              pct={reading.checkpointPct}
              label="Time elapsed until 6 Dec 2027"
              right={`${reading.checkpointPct.toFixed(0)}% of the wait`}
            />
          </div>
        </Condition>
      </div>

      <p className="mt-6 break-words text-[11px] leading-relaxed text-muted-foreground sm:mt-8">
        Source:{" "}
        <a
          className="underline decoration-primary/50 underline-offset-2 hover:text-foreground"
          href="https://x.com/Giovann35084111/status/2129388479255908619"
        >
          Giovanni, 6 Dec 2026
        </a>
        . Floors and σ use this site’s fit, log10 P = −16.509 + 5.690 log10(t). Not investment
        advice.
      </p>
    </section>
  );
}
