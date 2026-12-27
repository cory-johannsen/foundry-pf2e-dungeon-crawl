// #3972: an extra action granted mid-turn (the Strike-then-buff ally buff) joins the SAME one extra action as the seeded restricted Quickened.
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { grantExtraAction, grantStrikeBuffExtraAction, mergeExtraActionSeeds } from "../scripts/restricted-quickened-merge.mjs";
import { seedRestrictedExtraActions } from "../scripts/combat-leaves.mjs";
import { getAgentTurnState, setAgentTurnState } from "../scripts/combat-leaves-2.mjs";
import { initAgentTurnState, extraActionPermits, applyCandidateToTurnState, liveExtraActions } from "../scripts/agent-candidates.mjs";
import { readScriptText } from "./helpers/combat-source.mjs";

const MODULE = "pf2e-dungeon-crawl";
const at = { round: 3, turn: 2 };
const entry = (restrictTo = ["strike"]) => ({ count: 1, restrictTo, expiresAt: at });
const strike = () => ({ cost: 1, type: "npcMove", kind: "strike", name: "Claw" });
const stride = () => ({ cost: 1, type: "stride", name: "Stride" });
const step = () => ({ cost: 1, type: "step", name: "Step" });
// live shape: effect items in actor.itemTypes.effect carrying the module's restrictedQuickened flag
const eff = (restrictedQuickened) => ({ slug: "q", type: "effect", flags: { [MODULE]: { restrictedQuickened } } });
const combatWith = (effects, { round = 3, turn = 2, flags = {} } = {}) => ({
  id: "c1", round, turn,
  combatants: [{ id: "npc", actor: { itemTypes: { effect: effects } } }],
  getFlag: (_m, k) => flags[k],
  setFlag: async (_m, k, v) => { flags[k] = v; },
  flags,
});

describe("grantExtraAction", () => {
  it("no earlier grant: the entry is added and the turn is stamped", () => {
    const { turnState, result } = grantExtraAction(initAgentTurnState(), entry());
    expect(result).toBe("added");
    expect(turnState.extraGranted).toBe(true);
    expect(turnState.extraActions).toEqual([entry()]);
  });
  it("a live seeded entry: the new source MERGES into it (one entry, a permit per source)", () => {
    const seeded = { ...initAgentTurnState(), extraGranted: true, extraActions: [entry(["stride"])] };
    const { turnState, result } = grantExtraAction(seeded, entry(["strike"]));
    expect(result).toBe("merged");
    expect(turnState.extraActions).toEqual([{ count: 1, permits: [{ restrictTo: ["stride"] }, { restrictTo: ["strike"] }], expiresAt: at }]);
  });
  it("an already merged entry (permits) flattens: three sources, one entry, never nested", () => {
    const two = mergeExtraActionSeeds([entry(["stride"]), entry(["step"])]);
    const { turnState } = grantExtraAction({ ...initAgentTurnState(), extraGranted: true, extraActions: two }, entry(["strike"]));
    expect(turnState.extraActions).toHaveLength(1);
    expect(turnState.extraActions[0].permits.map((p) => p.restrictTo)).toEqual([["stride"], ["step"], ["strike"]]);
  });
  it("an earlier grant that was already SPENT counts: a later source adds nothing", () => {
    const spent = { ...initAgentTurnState(), extraGranted: true, extraActions: [] };
    const { turnState, result } = grantExtraAction(spent, entry());
    expect(result).toBe("already");
    expect(turnState).toBe(spent);
  });
  it("an unrestricted source (empty restrictTo) permits any action: it widens the merged entry", () => {
    const { turnState } = grantExtraAction({ ...initAgentTurnState(), extraGranted: true, extraActions: [entry(["stride"])] }, entry([]));
    const [e] = turnState.extraActions;
    expect(extraActionPermits(e, strike())).toBe(true);
    expect(extraActionPermits(e, step())).toBe(true);
  });
});

describe("the seeded entry and the ally-buff entry are ONE extra action", () => {
  it("seeding stamps extraGranted; a turn with no seed is not stamped", () => {
    const seeded = seedRestrictedExtraActions(combatWith([eff({ restrictTo: ["stride"], recurring: true })]), "npc", initAgentTurnState());
    expect(seeded.extraGranted).toBe(true);
    expect(seedRestrictedExtraActions(combatWith([]), "npc", initAgentTurnState()).extraGranted).toBeUndefined();
  });
  it("seeded Stride-only + buff Strike-only: the one extra action spends on either kind, once, and the next action is a normal one", () => {
    const seeded = seedRestrictedExtraActions(combatWith([eff({ restrictTo: ["stride"], recurring: true })]), "npc", { ...initAgentTurnState(), actionsRemaining: 3 });
    const { turnState } = grantExtraAction(seeded, entry(["strike"]));
    expect(liveExtraActions(turnState.extraActions)).toHaveLength(1);
    for (const first of [strike(), stride()]) {
      const s1 = applyCandidateToTurnState(turnState, first);
      expect(s1.actionsRemaining).toBe(3);
      expect(liveExtraActions(s1.extraActions)).toEqual([]);
      expect(applyCandidateToTurnState(s1, stride()).actionsRemaining).toBe(2);
    }
  });
  it("the seeded extra spent by the Strike itself, then the buff: no second extra action (the headline bug)", () => {
    const seeded = seedRestrictedExtraActions(combatWith([eff({ restrictTo: ["strike", "stride"], recurring: true })]), "npc", { ...initAgentTurnState(), actionsRemaining: 3 });
    const afterStrike = applyCandidateToTurnState(seeded, strike()); // spends the extra first
    expect(afterStrike.extraActions).toEqual([]);
    const { turnState, result } = grantExtraAction(afterStrike, entry(["strike", "stride"]));
    expect(result).toBe("already");
    expect(liveExtraActions(turnState.extraActions)).toEqual([]);
  });
});

describe("the stored turn state keeps extraGranted and the merged entry (live round-trip)", () => {
  it("setAgentTurnState / getAgentTurnState round-trip permits and extraGranted, through JSON", async () => {
    const combat = combatWith([]);
    combat.combatant = { id: "npc" };
    const merged = { ...initAgentTurnState(), extraGranted: true, extraActions: mergeExtraActionSeeds([entry(["stride"]), entry(["strike"])]) };
    await setAgentTurnState(combat, "npc", merged);
    const stored = JSON.parse(JSON.stringify(combat.flags.agentTurnState));
    expect(stored.extraGranted).toBe(true);
    const read = getAgentTurnState({ ...combat, getFlag: () => stored }, "npc");
    expect(read.extraGranted).toBe(true);
    expect(read.extraActions).toEqual(merged.extraActions);
    const spent = { ...merged, extraActions: [] };
    await setAgentTurnState(combat, "npc", spent);
    expect(getAgentTurnState({ ...combat, getFlag: () => JSON.parse(JSON.stringify(combat.flags.agentTurnState)) }, "npc").extraGranted).toBe(true);
  });
});

describe("grantStrikeBuffExtraAction (the call-through dungeon-combat.mjs makes)", () => {
  const run = async (state, restrictTo = ["strike", "stride"]) => {
    let stored = state;
    const deps = { getAgentTurnState: vi.fn(() => stored), setAgentTurnState: vi.fn(async (_c, _id, s) => { stored = s; }) };
    const text = await grantStrikeBuffExtraAction({ round: 3, turn: 2 }, { id: "npc" }, { restrictTo }, deps);
    return { text, stored, deps };
  };
  it("adds when nothing was granted, merges into a live entry, and refuses (no write) once the turn's one extra action was spent", async () => {
    const added = await run(initAgentTurnState());
    expect(added.text).toBe("gains an extra action for strike and stride only");
    expect(added.stored.extraActions).toEqual([entry(["strike", "stride"])]);
    const merged = await run({ ...initAgentTurnState(), extraGranted: true, extraActions: [entry(["step"])] });
    expect(merged.text).toMatch(/also be used for strike and stride/);
    expect(merged.stored.extraActions[0].permits).toHaveLength(2);
    const spent = await run({ ...initAgentTurnState(), extraGranted: true, extraActions: [] });
    expect(spent.text).toMatch(/already quickened/);
    expect(spent.deps.setAgentTurnState).not.toHaveBeenCalled();
  });
});

describe("source pins", () => {
  const read = (f) => readScriptText(new URL(`../${f}`, import.meta.url), "utf8");
  it("dungeon-combat.mjs calls through to the leaf and no longer pushes the extra action itself or reads the condition for it", () => {
    const dc = read("scripts/dungeon-combat.mjs");
    expect(dc).toMatch(/text\.push\(await grantStrikeBuffExtraAction\(combat, combatant, buff, \{ getAgentTurnState, setAgentTurnState \}\)\);/);
    expect(dc).not.toMatch(/extraActions: \[\.\.\.\(turnState\.extraActions \?\? \[\]\), entry\]/);
    expect(dc).not.toMatch(/troopPresent\(combatant\.actor, "quickened"/);
    expect(dc).not.toMatch(/hasRestrictedQuickened/);
  });
  it("the drain variants no longer refuse on another Quickened", () => {
    expect(read("scripts/npc-drain-variants-apply.mjs")).not.toMatch(/it does not stack|hasRestrictedQuickened/);
  });
});
