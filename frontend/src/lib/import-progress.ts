export const IMPORT_STAGES = ["Resolve format", "Replay history", "Train community model", "Preparing for chat"] as const;
export type ImportStageTiming = { start: number; end: number; stops: number[] };

export function createImportTimeline(random: () => number = Math.random): ImportStageTiming[] {
  let start = 0;
  return IMPORT_STAGES.map(() => {
    const duration = 2000 + random() * 1000;
    const weights = Array.from({ length: 5 }, () => 0.35 + random() * 1.3);
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    const stops = [0];
    for (const weight of weights) stops.push(stops[stops.length - 1] + weight / total);
    const stage = { start, end: start + duration, stops };
    start = stage.end;
    return stage;
  });
}

/** Labels, checkmarks and bar use one phase; server readiness only gates completion. */
export function importProgress(elapsed: number, timeline: ImportStageTiming[], preparationComplete: boolean) {
  const finalPhase = IMPORT_STAGES.length - 1;
  if (!timeline.length) return { phase: 0, percent: 0, visualPercent: 0, completedStages: 0, ready: false, statusText: IMPORT_STAGES[0] };
  const ready = preparationComplete && elapsed >= timeline[finalPhase].end;
  if (ready) return { phase: finalPhase, percent: 100, visualPercent: 100, completedStages: IMPORT_STAGES.length, ready: true, statusText: "Ready" };

  const next = timeline.findIndex((stage) => elapsed < stage.end);
  const phase = next < 0 ? finalPhase : next;
  const stage = timeline[phase];
  const position = Math.min(1, Math.max(0, (elapsed - stage.start) / (stage.end - stage.start))) * 5;
  const step = Math.min(4, Math.floor(position));
  const fraction = stage.stops[step] + (stage.stops[step + 1] - stage.stops[step]) * (position - step);
  // Keep sub-percent movement for the bar; only the displayed number is rounded down.
  // Both still follow this phase, and neither can claim completion before preparation finishes.
  const visualPercent = Math.min(99, phase * 25 + fraction * 25);
  const percent = Math.min((phase + 1) * 25 - 1, Math.floor(visualPercent));
  return { phase, percent, visualPercent, completedStages: phase, ready: false, statusText: IMPORT_STAGES[phase] };
}
