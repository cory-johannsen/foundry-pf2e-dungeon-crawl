import { describe, it, expect, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { clearFlag } from "../scripts/clear-flag.mjs";
import { setWilling, isWilling, clearWillingAtCombatEnd, WILLING_FLAG } from "../scripts/willing-signal.mjs";

// #3517: LIVE (ops-verifier, v0.134.467): on the synthetic actor of an UNLINKED token, `unsetFlag` (Foundry 14's ForcedDeletion operator) leaves
// the token delta's flag in place: api.setWilling(token, false) read `willing === true` 4 s later, and #2354's stolenItems record fell back
// to the base actor's copy; `actor.update({ "flags.<scope>.<key>": false })` worked. The fake below behaves that way: a synthetic actor's
// unsetFlag changes nothing, its setFlag writes the delta; a linked / world actor's unsetFlag really removes the key.
const MODULE = "pf2e-dungeon-crawl";
function syntheticActor(delta = {}, base = {}) {
  const store = { ...base, ...delta }; // the delta overlays the base actor's own flags
  return {
    isToken: true, store,
    unsetFlag: vi.fn(async () => {}), // ForcedDeletion is not applied to the delta
    setFlag: vi.fn(async (scope, key, value) => { store[key] = value; }),
    getFlag: (scope, key) => (scope === MODULE ? store[key] : undefined),
  };
}
function linkedActor(flags = {}) {
  const store = { ...flags };
  return {
    isToken: false, store,
    unsetFlag: vi.fn(async (scope, key) => { delete store[key]; }),
    setFlag: vi.fn(async (scope, key, value) => { store[key] = value; }),
    getFlag: (scope, key) => (scope === MODULE ? store[key] : undefined),
  };
}

describe("clearFlag (#3517)", () => {
  it("a synthetic actor whose delta carries the flag: the flag reads back empty afterwards", async () => {
    const a = syntheticActor({ willing: true });
    await clearFlag(a, MODULE, "willing", false);
    expect(a.getFlag(MODULE, "willing")).toBe(false);
  });
  it("the base actor also carries it (stolenItems): the empty list shadows the base copy", async () => {
    const rec = [{ item: { _id: "i1" } }];
    const a = syntheticActor({ stolenItems: rec }, { stolenItems: rec });
    await clearFlag(a, MODULE, "stolenItems", []);
    expect(a.getFlag(MODULE, "stolenItems")).toEqual([]);
  });
  it("a record flag falls back to null by default", async () => {
    const a = syntheticActor({ antagonize: { a: 1 } });
    await clearFlag(a, MODULE, "antagonize");
    expect(a.getFlag(MODULE, "antagonize")).toBeNull();
  });
  it("control: a linked actor takes the plain unsetFlag and nothing is written", async () => {
    const a = linkedActor({ willing: true });
    await clearFlag(a, MODULE, "willing", false);
    expect(a.getFlag(MODULE, "willing")).toBeUndefined();
    expect(a.setFlag).not.toHaveBeenCalled();
  });
  it("a synthetic actor whose unsetFlag DID work (nothing left) is not written to", async () => {
    const a = syntheticActor({});
    await clearFlag(a, MODULE, "willing", false);
    expect(a.setFlag).not.toHaveBeenCalled();
  });
  it("an empty list or value already in place is left alone", async () => {
    const a = syntheticActor({ stolenItems: [] });
    await clearFlag(a, MODULE, "stolenItems", []);
    expect(a.setFlag).not.toHaveBeenCalled();
  });
  it("a linked actor whose flag somehow still reads back is NOT written to (only a synthetic actor takes the fallback)", async () => {
    const a = linkedActor({ willing: true });
    a.unsetFlag = vi.fn(async () => {});
    await clearFlag(a, MODULE, "willing", false);
    expect(a.setFlag).not.toHaveBeenCalled();
  });
  it("a value already equal to the empty form (false) or null is left alone", async () => {
    const f = syntheticActor({ willing: false });
    await clearFlag(f, MODULE, "willing", false);
    expect(f.setFlag).not.toHaveBeenCalled();
    const n = syntheticActor({ rec: null });
    await clearFlag(n, MODULE, "rec", false);
    expect(n.setFlag).not.toHaveBeenCalled();
  });
  it("a missing actor or one without unsetFlag resolves quietly", async () => {
    await expect(clearFlag(null, MODULE, "x")).resolves.toBeUndefined();
    await expect(clearFlag({}, MODULE, "x")).resolves.toBeUndefined();
  });
  it("an unreadable flag after the unset is not written (fails safe)", async () => {
    const a = syntheticActor({ x: 1 });
    a.getFlag = () => { throw new Error("nope"); };
    await expect(clearFlag(a, MODULE, "x")).resolves.toBeUndefined();
    expect(a.setFlag).not.toHaveBeenCalled();
  });
});

describe("the willing toggle on an unlinked token's actor (#3517, #3442)", () => {
  const gm = () => true;
  it("setWilling(token, false) clears what setWilling(token, true) wrote", async () => {
    const actor = syntheticActor({});
    const token = { actor };
    await setWilling(token, true, { isGM: gm });
    expect(isWilling(actor)).toBe(true);
    await setWilling(token, false, { isGM: gm });
    expect(isWilling(actor)).toBe(false);
  });
  it("control: a linked token's actor clears the same way", async () => {
    const actor = linkedActor({});
    await setWilling({ actor }, true, { isGM: gm });
    await setWilling({ actor }, false, { isGM: gm });
    expect(isWilling(actor)).toBe(false);
  });
  it("the combat-end clear reaches a synthetic actor too", async () => {
    const actor = syntheticActor({ willing: true });
    const combat = { combatants: [{ actor }], scene: { tokens: [] } };
    const cleared = await clearWillingAtCombatEnd(combat, { isActiveGm: () => true, isModuleCombat: () => true });
    expect(cleared).toBe(1);
    expect(isWilling(actor)).toBe(false);
  });
});

describe("no raw unsetFlag is left on an actor (#3517)", () => {
  it("every unsetFlag in scripts/ is on a combat, combatant, token, region, item or other non-actor document, or in clear-flag.mjs", () => {
    const dir = new URL("../scripts/", import.meta.url);
    const bad = [];
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".mjs") && n !== "clear-flag.mjs")) {
      const src = readFileSync(new URL(f, dir), "utf8").split("\n");
      src.forEach((line, i) => {
        if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
        if (/\b(actor|thrall|guardian\.actor|hazardToken\.actor)\??\.unsetFlag/.test(line) && f !== "mythic-points.mjs") bad.push(`${f}:${i + 1}`);
      });
    }
    expect(bad).toEqual([]);
  });
});
