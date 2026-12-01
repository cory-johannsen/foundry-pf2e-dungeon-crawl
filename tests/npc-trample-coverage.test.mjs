import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { parseTrample } from "../scripts/npc-trample.mjs";
import { parseMovementAbility } from "../scripts/npc-move-parse.mjs";

// #986: real-population audit. The fixture is every NPC item in the pf2e
// system's bestiary packs whose description links the Trample glossary entry
// (127: the spec's "43" counted only Monster Core/Bestiary 1-3). Items that
// are exactly `<size> or smaller, <limb>, @Check[reflex|dc:N|basic]` + the
// glossary link parse (106); variants (Swim/Fly instead of Stride, triple
// Speed, extra damage, "As Trample" riders, "(Ooze Form Only)") do not.
const { entries } = JSON.parse(readFileSync(new URL("./fixtures/npc-trample-audit.json", import.meta.url), "utf8"));
const parsed = entries.map((e) => ({ e, p: parseTrample(e.item) }));

describe("npc trample coverage (#986)", () => {
  it("covers the whole population and parses the exact-form majority", () => {
    expect(entries).toHaveLength(127);
    const ok = parsed.filter((r) => r.p);
    expect(ok).toHaveLength(106);
    const bySize = {};
    for (const { p } of ok) bySize[p.plan.maxSize] = (bySize[p.plan.maxSize] ?? 0) + 1;
    expect(bySize).toEqual({ sm: 1, med: 42, lg: 31, huge: 32 });
  });

  it("every parsed item also goes through parseMovementAbility as a trample plan", () => {
    for (const { e, p } of parsed.filter((r) => r.p)) {
      expect(parseMovementAbility(e.item)?.plan.kind, `${e.actor}: ${e.name}`).toBe("trample");
    }
  });

  it("golden rows: {creature, limb, dc, size} for every parsed item", () => {
    const rows = parsed.filter((r) => r.p).map(({ e, p }) => `${e.actor}|${p.plan.maxSize}|${p.plan.limb}|${p.plan.dc}`);
    expect(rows.length).toBe(106);
    expect(rows).toContain("Stegosaurus|lg|foot|25");
    expect(rows).toContain("Mammoth|lg|foot|28");
    // Gated or compound variants are left out: "(Ooze Form Only)", Swim/triple-Speed riders, "As Trample".
  });
});
