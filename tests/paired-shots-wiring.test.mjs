// #2276 WIRING (owner lesson from #2663: a step the fixtures skip failed live): Paired Shots through the REAL entry points the
// game uses. Offering: getPendingAgentTurn -> buildPendingAgentTurn (computeGunslingerVocabularyEntries -> buildFeatVocabulary ->
// buildFeatCandidates). Execution: applyAgentDecision -> executeFeatCandidate -> executeGunslingerFeat -> executePairedShots ->
// the real rollAndApplyStrikeAtVariant. Real feat text, real pistols and crossbow; nothing here calls an executor or builder
// directly.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { setMisfireRule } from "../scripts/firearm-state.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { liveWeapon, psSetup, turnState, twoPistols } from "./helpers/paired-shots-fixture.mjs";

beforeEach(() => {
  installGlobals();
  globalThis.ChatMessage = { ...(globalThis.ChatMessage ?? {}), getSpeaker: () => ({}) };
});
afterEach(() => { setMisfireRule(null); vi.restoreAllMocks(); });

const paired = (list) => list.filter((e) => e.gunslingerKind === "pairedShots");
const offered = async (s) => paired((await getPendingAgentTurn(s.combat)).featVocabulary);

describe("the real turn builder offers Paired Shots only with two loaded one-handed ranged weapons in range", () => {
  it("offers one entry per foe at cost 2 with two identical pistols", async () => {
    const s = psSetup({ foes: [{ id: "a", gx: 2 }, { id: "b", gx: 4 }] });
    const entries = await offered(s);
    expect(entries.map((e) => e.targetId)).toEqual(["a", "b"]);
    expect(entries[0]).toMatchObject({ type: "feat", kind: "gunslinger", cost: 2, weaponId: s.weapons[0].id });
    expect(entries[0].slug).toContain("paired-shots");
    expect(entries[0].effectSummary).toMatch(/Paired Shots/);
  });
  it("offers a pistol plus a hand crossbow", async () => {
    const s = psSetup({ weapons: [liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1 }), liveWeapon("hand-crossbow", { handsHeld: 1, rounds: 1 })] });
    expect(await offered(s)).toHaveLength(1);
  });
  it("is not offered with one weapon, a two-handed weapon, an unloaded or jammed weapon, or three held weapons", async () => {
    expect(await offered(psSetup({ weapons: [liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1 })] }))).toEqual([]);
    expect(await offered(psSetup({ weapons: [liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1 }), liveWeapon("arquebus", { handsHeld: 2, rounds: 1 })] }))).toEqual([]);
    expect(await offered(psSetup({ weapons: [liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1 }), liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 0 })] }))).toEqual([]);
    const jammed = twoPistols();
    jammed[1].flags = { "pf2e-dungeon-crawl": { jammed: true } };
    expect(await offered(psSetup({ weapons: jammed }))).toEqual([]);
    expect(await offered(psSetup({ weapons: [...twoPistols(), liveWeapon("hand-crossbow", { handsHeld: 1, rounds: 1 })] }))).toEqual([]);
  });
  it("is not offered beyond the shorter weapon's maximum range (pistol 6 x 40 = 240 ft, hand crossbow 6 x 60 = 360 ft), in either order", async () => {
    const mixed = () => [liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1 }), liveWeapon("hand-crossbow", { handsHeld: 1, rounds: 1 })];
    expect(await offered(psSetup({ weapons: mixed(), foes: [{ id: "near", gx: 40 }] }))).toHaveLength(1); // 200 ft
    expect(await offered(psSetup({ weapons: mixed().reverse(), foes: [{ id: "near", gx: 40 }] }))).toHaveLength(1);
    expect(await offered(psSetup({ weapons: mixed(), foes: [{ id: "far", gx: 60 }] }))).toEqual([]); // 300 ft: past the pistol, within the crossbow
    expect(await offered(psSetup({ weapons: mixed().reverse(), foes: [{ id: "far", gx: 60 }] }))).toEqual([]);
  });
  it("is not offered with 1 action left, after a finisher, without the feat, or when the feat text drifted", async () => {
    expect(await offered(psSetup({ actions: 1 }))).toEqual([]);
    const finisher = psSetup();
    turnState(finisher.combat).finisherUsed = true;
    expect(await offered(finisher)).toEqual([]);
    expect(await offered(psSetup({ withFeat: false }))).toEqual([]);
    const drifted = psSetup();
    drifted.feat.system.description.value = drifted.feat.system.description.value.replace("apply resistances and weaknesses only once", "apply resistances and weaknesses twice");
    expect(await offered(drifted)).toEqual([]);
  });
  it("is offered whether or not the misfire rule is pinned (Paired Shots' text has no misfire and none is applied)", async () => {
    expect(await offered(psSetup())).toHaveLength(1);
    setMisfireRule({ pinned: false });
    expect(await offered(psSetup())).toHaveLength(1);
  });
  it("a persisted pick becomes a real candidate carrying both weapons, the target and the feat's cost", async () => {
    const s = psSetup();
    const [entry] = await offered(s);
    turnState(s.combat).maneuverPicks = [{ type: "feat", slug: entry.slug, targetId: entry.targetId, rationale: "r" }];
    const candidate = (await getPendingAgentTurn(s.combat)).candidates.find((c) => c.type === "feat" && c.gunslingerKind === "pairedShots");
    expect(candidate).toMatchObject({ kind: "gunslinger", targetId: "orc", weaponId: s.weapons[0].id, secondWeaponId: s.weapons[1].id, cost: 2 });
  });
  it("the pick is dropped once a finisher was used this turn (a Strike feat)", async () => {
    const s = psSetup();
    const [entry] = await offered(s);
    turnState(s.combat).maneuverPicks = [{ type: "feat", slug: entry.slug, targetId: entry.targetId, rationale: "r" }];
    turnState(s.combat).finisherUsed = true;
    const pending = await getPendingAgentTurn(s.combat);
    expect(pending.candidates.find((c) => c.gunslingerKind === "pairedShots")).toBeUndefined();
  });
});

describe("the real decision path executes the pick", () => {
  /** Picks the offered entry the way the model does and applies it through applyAgentDecision. */
  async function decide(s) {
    const [entry] = await offered(s);
    if (!entry) throw new Error("Paired Shots was not offered");
    turnState(s.combat).maneuverPicks = [{ type: "feat", slug: entry.slug, targetId: entry.targetId, rationale: "r" }];
    await getPendingAgentTurn(s.combat);
    return applyAgentDecision(s.combat, "gs", `feat:${entry.itemId}:${entry.targetId}:${entry.slug}`, "r");
  }
  it("fires both pistols at the unchanged multiple attack penalty, spends 2 actions, raises the penalty two steps, and applies the damage once", async () => {
    const s = psSetup({ mapIncrement: 1 });
    await decide(s);
    expect(s.rolled.map((r) => [r.weaponId, r.variant])).toEqual([[s.weapons[0].id, 1], [s.weapons[1].id, 1]]); // not 1 then 2
    expect(turnState(s.combat).actionsRemaining).toBe(1);
    expect(turnState(s.combat).mapIncrement).toBe(3);
    expect(s.foes[0].actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(s.weapons.map((w) => w.subitems[0].quantity)).toEqual([0, 0]);
  });
  it("a first hit that alone would defeat the target still fires the second pistol through applyAgentDecision (no defeat-skip)", async () => {
    const s = psSetup({ foes: [{ id: "orc", gx: 2, hp: 5 }], damage: [{ normal: [{ type: "piercing", total: 6, precision: 0 }] }, { normal: [{ type: "piercing", total: 6, precision: 0 }] }] });
    await decide(s);
    expect(s.rolled).toHaveLength(2);
    expect(turnState(s.combat).mapIncrement).toBe(2);
    expect(s.foes[0].actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(s.weapons.map((w) => w.subitems[0].quantity)).toEqual([0, 0]);
  });
});
