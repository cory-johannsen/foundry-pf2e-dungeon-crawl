// #2163: the wiring through the REAL turn path. A live-shaped wizard with the real Chaotic Spell pack item sets the pending
// record through applyAgentDecision; getPendingAgentTurn builds the candidates with the real builders (the ready-list `damageTypes`
// read from `spell.system.damage`, an object keyed by id) and applyPendingSpellshape rewrites them; applyAgentDecision runs the real
// save-spell outcome seam (single target) and the real area executor (two targets) with a stubbed d6 (the global Roll) and a
// live-shaped DamageRoll. It fails while the allowlist entry, the damage seam or the effect branch is absent.
// Live shapes read read-only on 2026-12-19: spell.system.damage `{ "0": { formula, type, kinds, materials } }`, spell.rank a number,
// DamageRoll JSON (tests/helpers/fake-damage-roll.mjs). Marked "unverified live": that fromData keeps the EVALUATED results of a rolled
// instance, the speed effect's expiry against start.initiative, and the persistent condition created by applyDamage.
import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { FakeDamageRoll } from "./helpers/fake-damage-roll.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon, turnState, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";

const { packsDir } = requirePf2eDataDir();
const CHAOTIC_DOC = JSON.parse(readFileSync(`${packsDir}/feats/class/shared-class-feats/level-8/chaotic-spell.json`, "utf8"));
const EFFECT_DOC = JSON.parse(readFileSync(`${packsDir}/feat-effects/effect-chaotic-spell.json`, "utf8"));

function liveFeat(doc, id) {
  const sys = doc.system;
  return {
    id, slug: "chaotic-spell", name: doc.name, type: "feat", uuid: `Actor.wiz.Item.${id}`, img: "x.webp",
    system: { actionType: sys.actionType, actions: sys.actions, traits: { value: [...sys.traits.value] }, frequency: null, selfEffect: null, rules: [], description: { value: sys.description.value } },
    flags: { pf2e: { rulesSelections: {} } }, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}

let d6 = 2;
let rolls = 0;
function stubDice() {
  globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { rolls += 1; this.total = d6; return this; } async toMessage() { globalThis.__chaoticPosted = (globalThis.__chaoticPosted ?? 0) + 1; } };
  globalThis.ChatMessage.getSpeaker = ({ token }) => ({ token });
  class DamageRoll { constructor(f) { this.formula = f; this.total = 3; } async evaluate() { return this; } }
  globalThis.CONFIG.Dice = { rolls: [class Roll {}, DamageRoll] };
  globalThis.game.users = [];
}

const fireRoll = () => FakeDamageRoll.of([{ formula: "(6d6)[fire]", flavor: "fire", total: 21 }]);
const mixedRoll = () => FakeDamageRoll.of([{ formula: "(3d6)[acid]", flavor: "acid", total: 10 }, { formula: "(1d6)[force]", flavor: "force", total: 3 }]);

function setup({ spells, level = 9 }) {
  const wiz = makeCombatant({ id: "wiz", gx: 0, gy: 0, disposition: -1, type: "character", actions: [makeStrike(makeWeapon({ id: "w", slug: "dagger" }))] });
  wiz.initiative = 22;
  const entry = { id: "e1", tradition: "arcane", system: { prepared: { value: "innate" } }, statistic: { dc: { value: 25 } }, cast: vi.fn(async () => {}), spells: { contents: spells } };
  wiz.actor.spellcasting = { contents: [entry] };
  wiz.actor.level = level;
  wiz.actor.getActiveTokens = () => [{}];
  const feat = liveFeat(CHAOTIC_DOC, "cs1");
  wiz.actor.itemTypes.feat = [feat];
  const foe = (id, gx, { hp = 30, temp = 0 } = {}) => {
    const f = makeCombatant({ id, gx, gy: 0, disposition: 1 });
    f.actor.system.attributes.hp = { value: hp, max: 40, temp };
    Object.assign(f.actor, { conditions: [], getCondition: () => null, armorClass: { value: 15 }, size: "med", isImmuneTo: () => false });
    f.actor.saves = { reflex: { roll: async () => { game.messages.contents.push({ flags: { pf2e: { context: { outcome: f.outcomeOverride ?? "failure" } } } }); } } };
    f.actor.applyDamage = vi.fn(async ({ damage }) => { if (f.resists) return; f.actor.system.attributes.hp.value -= damage.total; });
    f.toggleDefeated = vi.fn(async () => {});
    return f;
  };
  const near = foe("near", 1);
  const far = foe("far", 2);
  const combat = makeCombat(wiz, [near, far], { picks: [] });
  // the area placements come from a hidden MeasuredTemplate on the viewed scene (every token inside the shape)
  combat.scene.createEmbeddedDocuments = async (_kind, data) => data.map((_, i) => ({ id: `t${i}` }));
  combat.scene.deleteEmbeddedDocuments = async () => [];
  globalThis.game.scenes = { viewed: { id: "s" } };
  globalThis.canvas = { templates: { get: () => ({ shape: { contains: () => true } }) } };
  combat.turns = [wiz, near, far];
  for (const c of [wiz, near, far]) c.parent = combat;
  wiz.combat = combat;
  combat.getFlag(MODULE_ID, "agentTurnState").maneuverPicks = [{ type: "feat", slug: "chaotic-spell", targetId: null, rationale: "r" }];
  return { wiz, near, far, combat, entry };
}

const spellOf = (over = {}) => ({
  id: "sp1", slug: "scorch", name: "Scorch", rank: 3,
  system: { traits: { value: ["fire"] }, level: { value: 3 }, location: { heightenedLevel: 3 }, area: null, target: { value: "1 creature" }, time: { value: "2" }, range: { value: "60 feet" }, duration: { value: "", sustained: false },
    defense: { save: { statistic: "reflex", basic: true } }, damage: { 0: { formula: "6d6", type: "fire", kinds: {}, materials: [] } }, ...over.system },
  rollDamage: vi.fn(async () => fireRoll()),
  ...Object.fromEntries(Object.entries(over).filter(([k]) => k !== "system")),
});

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: () => undefined };
  d6 = 2; rolls = 0; globalThis.__chaoticPosted = 0;
  stubDice();
  globalThis.fromUuid = vi.fn(async (uuid) => (uuid === "Compendium.pf2e.feat-effects.Item.sgK3JkyLbXLoNjPI" ? { toObject: () => JSON.parse(JSON.stringify({ name: EFFECT_DOC.name, type: "effect", system: EFFECT_DOC.system, flags: {} })) } : null));
});

async function setShape(w) {
  const first = await getPendingAgentTurn(w.combat);
  expect(first.candidates.find((c) => c.kind === "spellshape")).toMatchObject({ slug: "chaotic-spell", modification: { kind: "changeDamageType" } });
  await applyAgentDecision(w.combat, "wiz", "feat:cs1", "r");
  expect(turnState(w.combat).pendingSpellshape).toMatchObject({ slug: "chaotic-spell" });
}

describe("Chaotic Spell through the real turn path: a single-target save spell", () => {
  it("is offered, is set, offers only qualifying spells, and a cold roll retypes the damage and slows the damaged creature", async () => {
    const forceOnly = spellOf({ id: "sp2", slug: "bolt", name: "Force Bolt", system: { damage: { 0: { formula: "4d6", type: "force", kinds: {}, materials: [] } } } });
    const w = setup({ spells: [spellOf(), forceOnly] });
    await setShape(w);
    const { candidates } = await getPendingAgentTurn(w.combat);
    const casts = candidates.filter((c) => c.type === "cast");
    expect(casts.map((c) => c.id).sort()).toEqual(["cast:scorch:far", "cast:scorch:near"]); // the force-only spell is filtered out
    expect(casts[0].damageTypes).toEqual(["fire"]);
    expect(casts[0].summary).toContain("Chaotic Spell");

    d6 = 2;
    await applyAgentDecision(w.combat, "wiz", "cast:scorch:near", "r");
    expect(rolls).toBe(1);
    expect(globalThis.__chaoticPosted).toBe(1); // the d6 is posted as a roll message
    const applied = w.near.actor.applyDamage.mock.calls[0][0].damage;
    expect(applied.instances.map((i) => i.type)).toEqual(["cold"]);
    expect(applied.total).toBe(21);
    expect(w.near.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    const [kind, docs] = w.near.actor.createEmbeddedDocuments.mock.calls[0];
    expect(kind).toBe("Item");
    expect(docs[0].system.start).toEqual({ value: 1000, initiative: 22 });
    expect(docs[0].system.rules).toEqual([{ key: "FlatModifier", selector: "all-speeds", value: -10 }]);
    expect(turnState(w.combat)).toMatchObject({ pendingSpellshape: null });
  });

  it("an electricity roll makes the damaged creature Off-Guard until the end of the CASTER's next turn", async () => {
    const w = setup({ spells: [spellOf()] });
    await setShape(w);
    d6 = 3;
    await applyAgentDecision(w.combat, "wiz", "cast:scorch:near", "r");
    expect(w.near.actor.applyDamage.mock.calls[0][0].damage.instances.map((i) => i.type)).toEqual(["electricity"]);
    expect(w.near.actor.increaseCondition).toHaveBeenCalledWith("off-guard");
    expect(w.combat.getFlag(MODULE_ID, "npcAbilityExpiry")).toEqual([expect.objectContaining({ targetId: "near", conditionSlug: "off-guard", source: "Chaotic Spell", expiry: { untilRoundTurn: { round: 2, turn: 1 } }, expiresAtWorldTime: null })]);
  });

  it("an acid roll makes the damaged creature Sickened 1", async () => {
    const w = setup({ spells: [spellOf()] });
    await setShape(w);
    d6 = 1;
    await applyAgentDecision(w.combat, "wiz", "cast:scorch:near", "r");
    expect(w.near.actor.increaseCondition).toHaveBeenCalledWith("sickened", { value: 1 });
  });

  it("a fire roll gives persistent fire equal to the cast rank (a heightened 5 too)", async () => {
    for (const rank of [3, 5]) {
      const sp = spellOf({ rank });
      const w = setup({ spells: [sp] });
      await setShape(w);
      d6 = 4;
      await applyAgentDecision(w.combat, "wiz", "cast:scorch:near", "r");
      const persistent = w.near.actor.applyDamage.mock.calls.map((c) => c[0].damage).find((d) => String(d.formula ?? "").includes("persistent"));
      expect(persistent?.formula).toBe(`${rank}[persistent,fire]`);
    }
  });

  it("a creature that took no damage (critical success on the save) gets nothing", async () => {
    const w = setup({ spells: [spellOf()] });
    w.near.outcomeOverride = "criticalSuccess";
    await setShape(w);
    d6 = 2;
    await applyAgentDecision(w.combat, "wiz", "cast:scorch:near", "r");
    expect(w.near.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(w.near.actor.system.attributes.hp.value).toBe(30);
  });

  it("a creature that resists the damage to 0 gets nothing", async () => {
    const w = setup({ spells: [spellOf()] });
    w.near.resists = true;
    await setShape(w);
    d6 = 2;
    await applyAgentDecision(w.combat, "wiz", "cast:scorch:near", "r");
    expect(w.near.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it("a cast with no shape pending is untouched: no d6, the roll is applied as rolled", async () => {
    const w = setup({ spells: [spellOf()] });
    w.combat.getFlag(MODULE_ID, "agentTurnState").maneuverPicks = [];
    const sp = w.entry.spells.contents[0];
    await getPendingAgentTurn(w.combat);
    await applyAgentDecision(w.combat, "wiz", "cast:scorch:near", "r");
    expect(rolls).toBe(0);
    expect(w.near.actor.applyDamage.mock.calls[0][0].damage.instances.map((i) => i.type)).toEqual(["fire"]);
    expect(sp.rollDamage).toHaveBeenCalledTimes(1);
  });
});

describe("Chaotic Spell through the real turn path: a spell attack", () => {
  const attackMsg = (outcome, total, natural) => ({ flags: { pf2e: { context: { outcome } } }, rolls: [{ total, dice: [{ faces: 20, results: [{ result: natural, active: true }] }] }] });
  const rayOf = (outcome) => spellOf({ id: "sp4", slug: "ray", name: "Ray", system: { defense: { passive: { statistic: "ac" } } }, rollAttack: vi.fn(async () => { game.messages.contents.push(attackMsg(outcome, 17, 12)); }) });

  it("a hit retypes the damage and the damaged creature takes the effect; a miss deals nothing and gives nothing", async () => {
    const w = setup({ spells: [rayOf("success")] });
    await setShape(w);
    expect((await getPendingAgentTurn(w.combat)).candidates.find((c) => c.id === "castAttack:ray:near")?.summary).toContain("Chaotic Spell");
    d6 = 2;
    await applyAgentDecision(w.combat, "wiz", "castAttack:ray:near", "r");
    expect(rolls).toBe(1);
    expect(w.near.actor.applyDamage.mock.calls[0][0].damage.instances.map((i) => i.type)).toEqual(["cold"]);
    expect(w.near.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);

    const miss = setup({ spells: [rayOf("failure")] });
    await setShape(miss);
    rolls = 0;
    await applyAgentDecision(miss.combat, "wiz", "castAttack:ray:near", "r");
    expect(rolls).toBe(0); // no damage, so no d6
    expect(miss.near.actor.applyDamage).not.toHaveBeenCalled();
    expect(miss.near.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
});

describe("Chaotic Spell through the real turn path: a two-target area spell", () => {
  const areaSpell = () => spellOf({ id: "sp3", slug: "blast", name: "Blast", system: { area: { type: "burst", value: 10 }, target: null, damage: { 0: { formula: "3d6", type: "acid", kinds: {}, materials: [] }, 1: { formula: "1d6", type: "force", kinds: {}, materials: [] } } }, rollDamage: vi.fn(async () => mixedRoll()) });

  it("rolls one d6 for both creatures, retypes only the acid part and gives each damaged creature the effect", async () => {
    const sp = areaSpell();
    const w = setup({ spells: [sp] });
    await setShape(w);
    const { candidates } = await getPendingAgentTurn(w.combat);
    const area = candidates.find((c) => c.type === "castArea");
    expect(area?.damageTypes).toEqual(["acid", "force"]);
    expect(area.summary).toContain("Chaotic Spell");
    d6 = 6; // sonic: Deafened for 2 rounds
    w.far.resists = true; // far takes no damage
    await applyAgentDecision(w.combat, "wiz", area.id, "r");
    expect(rolls).toBe(1);
    const nearDamage = w.near.actor.applyDamage.mock.calls[0][0].damage;
    expect(nearDamage.instances.map((i) => i.type)).toEqual(["sonic", "force"]);
    expect(nearDamage.total).toBe(13);
    expect(w.far.actor.applyDamage.mock.calls[0][0].damage.instances.map((i) => i.type)).toEqual(["sonic", "force"]); // the same d6 for every target
    expect(w.near.actor.createEmbeddedDocuments).not.toHaveBeenCalled(); // Deafened goes through the condition path, not an effect item
    expect(w.near.actor.increaseCondition).toHaveBeenCalledWith("deafened");
    expect(w.far.actor.increaseCondition).not.toHaveBeenCalled(); // far took no damage
    const expiry = w.combat.getFlag(MODULE_ID, "npcAbilityExpiry");
    expect(expiry).toHaveLength(1);
    expect(expiry[0]).toMatchObject({ targetId: "near", conditionSlug: "deafened", source: "Chaotic Spell", expiry: { untilRoundTurn: { round: 3, turn: 0 } }, expiresAtWorldTime: 1012 }); // 2 rounds (12 s) from now
  });
});
