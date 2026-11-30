import type { FlexGroup } from "@/lib/flex-inspection";

// HOSE REEL ROOM - CD.pdf, October 2026, one upright A4 page.
// The blank Level 1 Wing B positions are absent equipment, not new units.
// Each source row retains a stable worksheet-style address for PDF overlays.
export const CD_HOSE_REEL_GROUPS: FlexGroup[] = (["C", "D"] as const).flatMap(block =>
  Array.from({ length: 8 }, (_, index) => {
    const level = index + 1;
    return (["A", "B"] as const).flatMap(wing => {
      if (level === 1 && wing === "B") return [];
      const quantity = block === "C" ? (wing === "A" ? 1 : 2) : (wing === "A" ? 2 : 1);
      const sourceCell = `${wing === "A" ? "B" : "E"}${(block === "C" ? 5 : 17) + index}`;
      const id = `hose-reel-${block.toLowerCase()}-${sourceCell.toLowerCase()}`;
      return [{
        id, report: "hose-reel" as const, block, level, location: `Wing ${wing}`, quantity, sourceCell,
        units: Array.from({ length: quantity }, (_, unit) => ({ id: `${id}-${unit + 1}`, label: `Unit ${unit + 1}` })),
      }];
    });
  }).flat(),
);
