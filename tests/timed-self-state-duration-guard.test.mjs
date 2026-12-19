// #2905: durationFromSpec's third branch turns a seconds spec that is not a whole number of minutes into rounds with a turn-start expiry. The
// timed self-state executor sets `endsAtRound` only for a rounds spec, so such an effect would be swept by neither endTimedSelfStatesAtCombatEnd nor
// the combat-end sweep and would outlive the fight. Every reviewed entry today is a whole number of minutes (world time). This is a PIN: it
// cannot change behaviour, and fails in CI the day a table row breaks that.
import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { validateTimedTable, durationSpec, durationFromSpec } from "../scripts/npc-timed-self-state.mjs";

const TABLE = validateTimedTable(JSON.parse(readFileSync(new URL("../data/npc-timed-self-states.json", import.meta.url), "utf8"))).entries;
const actor = { system: { abilities: { con: { mod: 2 } } } };

/** The entries whose duration is neither a rounds spec (which carries endsAtRound) nor a whole number of minutes (world time): [{ key, why }]. */
export function leakingDurations(entries) {
  const bad = [];
  for (const entry of entries) {
    const spec = durationSpec(entry, actor, () => 3);
    if (!spec) continue;
    if (spec.unit === "rounds") continue; // the executor records endsAtRound for it (dungeon-combat executeNpcSelfCandidate)
    const d = durationFromSpec(spec);
    if (spec.value % 60 !== 0 || d.unit === "rounds") bad.push({ key: entry.key, why: `${spec.value} seconds is not a whole number of minutes` });
  }
  return bad;
}

describe("#2905 every reviewed timed self-state duration is round-counted or world time", () => {
  it("reads the real table", () => expect(TABLE.length).toBeGreaterThan(20));
  it("has at least one seconds entry to check", () => expect(TABLE.some((e) => e.duration?.kind === "seconds")).toBe(true));
  it("no entry maps to a rounds duration without endsAtRound", () => expect(leakingDurations(TABLE)).toEqual([]));
  it("the guard goes red for a synthetic 90 second spec", () => {
    const bad = leakingDurations([...TABLE, { key: "synthetic-90", duration: { kind: "seconds", value: 90 } }]);
    expect(bad).toEqual([{ key: "synthetic-90", why: "90 seconds is not a whole number of minutes" }]);
  });
  it("whole minutes and hours stay world time", () => {
    expect(durationFromSpec({ unit: "seconds", value: 60 })).toMatchObject({ unit: "minutes", expiry: null });
    expect(durationFromSpec({ unit: "seconds", value: 3600 })).toMatchObject({ unit: "hours", expiry: null });
  });
});
