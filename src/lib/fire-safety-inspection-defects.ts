import { isFlexPeriod } from "@/lib/flex-inspection";

/** Only our deterministic references become internal inspection links. */
export function fireSafetyInspectionSource(reference: string | null | undefined) {
  const match = /^fire-inspection:(ab|cd):([0-9]{4}-[0-9]{2}):([a-zA-Z][a-zA-Z0-9-]*)$/.exec(reference ?? "");
  if (!match || !isFlexPeriod(match[2])) return null;
  const [, scope, period, unitId] = match;
  return {
    scope: scope as "ab" | "cd",
    period,
    unitId,
    label: `Block ${scope === "ab" ? "A & B" : "C & D"} · ${period}`,
    href: `/flex-inspections?scope=${scope}&period=${period}`,
  };
}
