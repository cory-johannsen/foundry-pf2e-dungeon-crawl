// #2162: the wiring through the REAL turn path. A live-shaped sorcerer with the real Split Shot item (and a witch with the real
// Split Hex item) sets the pending record through applyAgentDecision; getPendingAgentTurn builds the candidates with the real
// builders and applyPendingSpellshape pairs them; applyAgentDecision runs the real dispatch seam with a stubbed rollAttack.
// It fails while the allowlist entry, the pairing or the dispatch line is absent. Live shapes read from source and marked
// "unverified live" in the PR: attributes.ac.value and armorClass.value, spell.system.duration as an object, loadVariant({ castRank }).
import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon, turnState, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";

const { packsDir } = requirePf2eDataDir();
const pack = (rel) => JSON.parse(readFileSync(`${packsDir}/feats/class/${rel}.json`, "utf8"));

/** A pack feat as the live actor holds it (`itemTypes.feat`): the system fields the feat parser reads, an Array of traits. */
function liveFeat(doc, id) {
  const sys = doc.system;
  return {
    id, slug: sys.slug ?? doc.name.toLowerCase().replace(/ /g, "-"), name: doc.name, type: "feat", uuid: `Actor.atk.Item.${id}`, img: "x.webp",
    system: { actionType: sys.actionType, actions: sys.actions, traits: { value: [...sys.traits.value] }, frequency: null, selfEffect: null, rules: [], description: { value: sys.description.value } },
    flags: { pf2e: { rulesSelections: {} } }, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}

const attackMsg = (outcome, total, natural) => ({ flags: { pf2e: { context: { outcome } } }, rolls: [{ total, dice: [{ faces: 20, results: [{ result: natural, active: true }] }] }] });
const damageRoll = (alters) => ({ total: 10, alter: async (m) => { alters.push(m); return { total: 10 * m, mult: m }; } });

function setup({ feat, spell, level }) {
  const alters = [];
  const sp = {
    id: "sp1", slug: "ray", name: "Ray",
    system: { traits: { value: [] }, level: { value: 1 }, location: {}, area: null, target: { value: "1 creature" }, time: { value: "2" }, range: { value: "60 feet" }, duration: { value: "", sustained: false }, damage: { d1: { type: "fire" } }, ...spell.system },
    rollAttack: vi.fn(async () => { game.messages.contents.push(spell.message); }),
    rollDamage: vi.fn(async () => damageRoll(alters)),
    loadVariant: vi.fn(() => null),
  };
  const entry = { id: "e1", tradition: "arcane", system: { prepared: { value: "innate" } }, statistic: { dc: { value: 20 } }, cast: vi.fn(async () => {}), spells: { contents: [sp] } };
  const attacker = makeCombatant({ id: "atk", gx: 0, gy: 0, disposition: -1, type: "character", actions: [makeStrike(makeWeapon({ id: "w", slug: "fist" }))] });
  attacker.actor.spellcasting = { contents: [entry] };
  attacker.actor.level = level;
  attacker.actor.getActiveTokens = () => [{}];
  attacker.actor.itemTypes.feat = [feat];
  const foe = (id, gx) => {
    const f = makeCombatant({ id, gx, gy: 0, disposition: 1 });
    Object.assign(f.actor, { conditions: [], getCondition: () => null, armorClass: { value: 15 }, size: "med", isImmuneTo: () => false });
    f.actor.attributes.ac = { value: 15 };
    f.actor.saves = { will: { roll: async () => { game.messages.contents.push({ flags: { pf2e: { context: { outcome: "failure" } } } }); } } };
    f.actor.applyDamage = vi.fn(async () => {});
    f.toggleDefeated = vi.fn(async () => {});
    return f;
  };
  const near = foe("near", 1);
  const far = foe("far", 2);
  const combat = makeCombat(attacker, [near, far], { picks: [] });
  combat.turns = [attacker, near, far];
  for (const c of [attacker, near, far]) c.parent = combat;
  attacker.combat = combat;
  combat.getFlag(MODULE_ID, "agentTurnState").maneuverPicks = [{ type: "feat", slug: feat.slug, targetId: null, rationale: "r" }];
  return { attacker, near, far, combat, entry, sp, alters };
}

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: () => undefined };
  globalThis.CONFIG.Dice = { rolls: [class { constructor(f) { this.formula = f; } async evaluate() { return this; } async alter(m) { return { mult: m }; } }] };
});

describe("Split Shot through the real turn path", () => {
  const FEAT = liveFeat(pack("sorcerer/level-4/split-shot"), "ss1");
  const build = () => setup({ feat: FEAT, level: 5, spell: { message: attackMsg("success", 17, 12), system: { defense: { passive: { statistic: "ac" } } } } });

  it("is offered; setting it pairs the attack-spell candidates; casting runs one attack roll and a halved hit on the second target", async () => {
    const w = build();
    const first = await getPendingAgentTurn(w.combat);
    expect(first.candidates.find((c) => c.kind === "spellshape")).toMatchObject({ slug: "split-shot", modification: { kind: "extraTargets", mode: "singleRollHalf" } });
    await applyAgentDecision(w.combat, "atk", "feat:ss1", "r");
    expect(turnState(w.combat).pendingSpellshape).toMatchObject({ slug: "split-shot" });

    const { candidates } = await getPendingAgentTurn(w.combat);
    const castNear = candidates.find((c) => c.id === "castAttack:ray:near");
    expect(castNear.spellshape.extraTargets).toEqual({ mode: "singleRollHalf", secondTargetId: "far", secondTargetName: "far" });
    expect(castNear.summary).toContain("Split Shot");
    expect(castNear.summary).toContain("far");
    expect(candidates.filter((c) => c.type === "castAttack")).toHaveLength(2);

    await applyAgentDecision(w.combat, "atk", castNear.id, "r");
    expect(w.sp.rollAttack).toHaveBeenCalledTimes(1);
    expect(w.near.actor.applyDamage).toHaveBeenCalledTimes(1); // the first target, unchanged path
    expect(w.far.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(w.far.actor.applyDamage.mock.calls[0][0]).toMatchObject({ outcome: "success" });
    expect(w.alters).toContain(0.5);
    expect(turnState(w.combat)).toMatchObject({ actionsRemaining: 0, pendingSpellshape: null });
    const rec = w.combat.getFlag(MODULE_ID, "agentLog").find((r) => r.candidateId === castNear.id);
    expect(rec.spellshape).toMatchObject({ slug: "split-shot" });
  });
  it("a spell with a duration is not offered with the modification", async () => {
    const w = setup({ feat: FEAT, level: 5, spell: { message: attackMsg("success", 17, 12), system: { duration: { value: "1 minute", sustained: false }, defense: { passive: { statistic: "ac" } } } } });
    await getPendingAgentTurn(w.combat);
    await applyAgentDecision(w.combat, "atk", "feat:ss1", "r");
    expect((await getPendingAgentTurn(w.combat)).candidates.some((c) => c.type === "castAttack")).toBe(false);
  });
});

describe("Split Hex through the real turn path", () => {
  const FEAT = liveFeat(pack("witch/level-18/split-hex"), "sh1");
  const build = () => {
    const w = setup({ feat: FEAT, level: 9, spell: { message: null, system: { traits: { value: ["hex", "curse"] }, duration: { value: "1 minute", sustained: false }, defense: { save: { statistic: "will", basic: false } }, range: { value: "30 feet" } } } });
    const variant = { ...w.sp, isVariant: true };
    w.sp.loadVariant = vi.fn(() => variant);
    return { ...w, variant };
  };
  it("casts at maximum rank minus 2 and resolves the save for both targets", async () => {
    const w = build();
    await getPendingAgentTurn(w.combat);
    await applyAgentDecision(w.combat, "atk", "feat:sh1", "r");
    const { candidates } = await getPendingAgentTurn(w.combat);
    const cast = candidates.find((c) => c.id === "cast:ray:near");
    expect(cast.spellshape.extraTargets).toMatchObject({ mode: "lowerRank", secondTargetId: "far" });
    await applyAgentDecision(w.combat, "atk", cast.id, "r");
    expect(w.sp.loadVariant).toHaveBeenCalledWith({ castRank: 3 });
    expect(w.entry.cast).toHaveBeenCalledTimes(1);
    expect(w.entry.cast.mock.calls[0][0]).toBe(w.variant);
    expect(w.entry.cast.mock.calls[0][1]).toMatchObject({ rank: 3 });
    expect(w.near.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(w.far.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(turnState(w.combat)).toMatchObject({ pendingSpellshape: null });
  });
});
