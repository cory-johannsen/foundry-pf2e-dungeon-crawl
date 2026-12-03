// tests/dungeon-combat-npc-strike-equipment.test.mjs
import { describe, it, expect, beforeEach, vi } from "vitest";
import { applyAgentDecision, getPendingAgentTurn, strikeUsable } from "../scripts/dungeon-combat.mjs";
import { recordGrab } from "../scripts/dungeon-strike-riders.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon } from "./helpers/feat-execution-fixture.mjs";

// #979: equipmentStrike through applyAgentDecision, with the real compendium
// text of Armor-Rending Bite, Rending Mandibles and Pierce Armor.

const ARMOR_RENDING_BITE =
  "<p>The ankhrav makes a mandibles Strike; if the Strike hits, the target's armor takes the damage and the acid damage bypasses the armor's Hardness.</p>";
const RENDING_MANDIBLES =
  "<p>The mantis makes a mandibles Strike against a creature it has @UUID[Compendium.pf2e.conditionitems.Item.Grabbed]. If that Strike hits and the creature is wearing armor with Hardness 12 or lower, the armor is broken. This Strike doesn't further damage armor that's already broken.</p>";
const MANGLING_REND =
  "<p>A megaprimatus makes two fist Strikes against the same target. If both hit, the attack deals an additional @Damage[2d6[bludgeoning]] damage, the target is @UUID[Compendium.pf2e.conditionitems.Item.Off-Guard], and the target takes a \u201320-foot status penalty to all Speeds until the end of its next turn.</p>\n<p>@UUID[Compendium.pf2e.bestiary-effects.Item.Effect: Mangling Rend]</p>";
const PIERCE_ARMOR =
  "<p>The smilodon makes a fangs Strike against a creature that's @UUID[Compendium.pf2e.conditionitems.Item.Grabbed] or @UUID[Compendium.pf2e.conditionitems.Item.Restrained].</p>\n<p>If the attack hits, the creature is knocked @UUID[Compendium.pf2e.conditionitems.Item.Prone]; if the creature is wearing armor with hardness 10 or lower, the armor is @UUID[Compendium.pf2e.conditionitems.Item.Broken].</p>\n<p>If this Strike breaks a creature's armor or damages a creature who is unarmored or wearing broken armor, the creature also takes @Damage[2d6[bleed]]. This Strike doesn't further damage armor that's already broken.</p>";

function ability({ id = "ab1", name, description, cost = 1, frequency = null }) {
  return {
    id,
    name,
    slug: null,
    uuid: `Actor.npc.Item.${id}`,
    type: "action",
    system: { actionType: { value: "action" }, actions: { value: cost }, traits: { value: [] }, frequency, description: { value: description } },
    update: vi.fn(async function (changes) {
      if ("system.frequency.value" in changes) this.system.frequency.value = changes["system.frequency.value"];
    }),
    toMessage: vi.fn(async () => {}),
  };
}

/** A ready Strike whose variant rolls post an attack message with
 * `outcome` (and a d20 `natural` / `total`), and whose damage roll is real
 * enough to apply. */
function strike(slug, { outcomes = ["success"], total = 25, natural = 12, reach = null } = {}) {
  const s = makeStrike(makeWeapon({ id: `w-${slug}`, slug }), { reach });
  let call = 0;
  for (const variant of s.variants) {
    variant.roll = vi.fn(async () => {
      const outcome = outcomes[Math.min(call, outcomes.length - 1)];
      call += 1;
      game.messages.contents.push({
        flags: { pf2e: { context: { outcome } } },
        rolls: [{ total, dice: [{ faces: 20, results: [{ result: natural, active: true }] }] }],
      });
    });
  }
  s.damage = vi.fn(async () => ({ total: 7, alter: async () => ({ total: 14 }) }));
  s.critical = vi.fn(async () => ({ total: 14, alter: async () => ({ total: 28 }) }));
  return s;
}

function withConditions(c, slugs) {
  c.actor.conditions = slugs.map((slug) => ({ slug }));
  c.actor.getCondition = (slug) => c.actor.conditions.find((x) => x.slug === slug) ?? null;
  c.actor.increaseCondition = vi.fn(async (slug) => {
    if (!c.actor.conditions.some((x) => x.slug === slug)) c.actor.conditions.push({ slug });
  });
  c.actor.decreaseCondition = vi.fn(async (slug) => {
    c.actor.conditions = c.actor.conditions.filter((x) => x.slug !== slug);
  });
  return c;
}

function setup({ item, strikes = [], opponents, picks, actionsRemaining = 3, mapIncrement = 0, npcItems = [] }) {
  const npc = makeCombatant({ id: "npc", gx: 1, gy: 1, disposition: -1, action: [item], actions: strikes });
  npc.actor.items = [item, ...npcItems];
  const combat = makeCombat(npc, opponents, { picks, actionsRemaining, mapIncrement, width: 12 });
  combat.turns = [npc, ...opponents];
  for (const c of [npc, ...opponents]) c.parent = combat;
  return { npc, combat };
}

function opponent(id, gx, gy, { conditions = [], ac = 18, size = "med", saveOutcome = "failure" } = {}) {
  const c = withConditions(makeCombatant({ id, gx, gy, disposition: 1 }), conditions);
  c.actor.armorClass = { value: ac };
  c.actor.size = size;
  c.toggleDefeated = vi.fn(async () => {});
  const save = { roll: vi.fn(async () => ({ degreeOfSuccess: DEGREES.indexOf(saveOutcome) })) };
  c.actor.saves = { fortitude: save, reflex: save, will: save };
  return c;
}

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.pf2e = { Modifier: class { constructor(data) { Object.assign(this, data); } } };
  class DamageRoll {
    constructor(formula) {
      this.formula = formula;
    }
    async evaluate() {
      this.total = 6;
      return this;
    }
    async alter(m) {
      return { formula: this.formula, total: this.total * m };
    }
  }
  globalThis.CONFIG.Dice.rolls = [DamageRoll];
  globalThis.game.packs = { get: () => null };
});

function armor({ hp = 18, hardness = 5, broken = false } = {}) {
  const system = { hp: { value: hp, max: 20, brokenThreshold: 10 }, hardness };
  return {
    name: "Chain Mail",
    system,
    get isBroken() {
      return broken;
    },
    isDestroyed: false,
    update: vi.fn(async (d) => {
      system.hp.value = d["system.hp.value"];
    }),
  };
}

const DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];

describe("equipmentStrike (#979)", () => {
  it("Armor-Rending Bite: the damage goes to the armor, bypassing Hardness, and the creature takes none", async () => {
    const mandibles = strike("mandibles");
    const item = ability({ name: "Armor-Rending Bite", description: ARMOR_RENDING_BITE, cost: 2 });
    const pc = opponent("pc", 2, 1);
    pc.actor.wornArmor = armor({ hp: 18, hardness: 12 });
    const { combat } = setup({ item, strikes: [mandibles], opponents: [pc], picks: [{ type: "npcStrike", slug: "armor-rending-bite", targetId: "pc" }] });
    const pending = await getPendingAgentTurn(combat);
    expect(pending.npcStrikeVocabulary).toEqual([expect.objectContaining({ shape: "equipmentStrike", targetId: "pc", cost: 2 })]);
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
    expect(pc.actor.applyDamage).not.toHaveBeenCalled(); // never both
    expect(pc.actor.wornArmor.system.hp.value).toBe(11); // 18 - 7, Hardness 12 bypassed
    const record = combat.getFlag("pf2e-dungeon-crawl", "agentLog").at(-1);
    expect(record.result.text).toContain("damage went to the armor");
  });

  it("Armor-Rending Bite against an unarmored target: the creature takes the damage as an ordinary Strike", async () => {
    const mandibles = strike("mandibles");
    const item = ability({ name: "Armor-Rending Bite", description: ARMOR_RENDING_BITE, cost: 2 });
    const pc = opponent("pc", 2, 1);
    const { combat } = setup({ item, strikes: [mandibles], opponents: [pc], picks: [{ type: "npcStrike", slug: "armor-rending-bite", targetId: "pc" }] });
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
    expect(pc.actor.applyDamage).toHaveBeenCalledTimes(1);
  });

  it("Armor-Rending Bite falls back to the creature when the armor cannot be updated", async () => {
    const mandibles = strike("mandibles");
    const item = ability({ name: "Armor-Rending Bite", description: ARMOR_RENDING_BITE, cost: 2 });
    const pc = opponent("pc", 2, 1);
    pc.actor.wornArmor = armor();
    pc.actor.wornArmor.update = vi.fn(async () => {
      throw new Error("denied");
    });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { combat } = setup({ item, strikes: [mandibles], opponents: [pc], picks: [{ type: "npcStrike", slug: "armor-rending-bite", targetId: "pc" }] });
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
    spy.mockRestore();
    expect(pc.actor.applyDamage).toHaveBeenCalledTimes(1);
  });

  it("Armor-Rending Bite on a miss touches neither the armor nor the creature", async () => {
    const mandibles = strike("mandibles", { outcomes: ["failure"] });
    const item = ability({ name: "Armor-Rending Bite", description: ARMOR_RENDING_BITE, cost: 2 });
    const pc = opponent("pc", 2, 1);
    pc.actor.wornArmor = armor();
    const { combat } = setup({ item, strikes: [mandibles], opponents: [pc], picks: [{ type: "npcStrike", slug: "armor-rending-bite", targetId: "pc" }] });
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
    expect(pc.actor.wornArmor.update).not.toHaveBeenCalled();
    expect(pc.actor.applyDamage).not.toHaveBeenCalled();
  });

  it("Rending Mandibles: offered only for the grabbed creature; a hit breaks armor of Hardness 12, the creature also takes the damage", async () => {
    const mandibles = strike("mandibles");
    const item = ability({ name: "Rending Mandibles", description: RENDING_MANDIBLES });
    const pc = opponent("pc", 2, 1, { conditions: ["grabbed"] });
    const other = opponent("other", 1, 2);
    pc.actor.wornArmor = armor({ hp: 18, hardness: 12 });
    const { npc, combat } = setup({ item, strikes: [mandibles], opponents: [pc, other], picks: [{ type: "npcStrike", slug: "rending-mandibles", targetId: "pc" }] });
    await recordGrab(combat, npc, pc, { limb: "mandibles" });
    const pending = await getPendingAgentTurn(combat);
    expect(pending.npcStrikeVocabulary.map((v) => v.targetId)).toEqual(["pc"]);
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
    expect(pc.actor.wornArmor.update).toHaveBeenCalledWith({ "system.hp.value": 10 });
    expect(pc.actor.applyDamage).toHaveBeenCalledTimes(1);
  });

  it("Rending Mandibles does not break armor above its Hardness limit", async () => {
    const mandibles = strike("mandibles");
    const item = ability({ name: "Rending Mandibles", description: RENDING_MANDIBLES });
    const pc = opponent("pc", 2, 1, { conditions: ["grabbed"] });
    pc.actor.wornArmor = armor({ hp: 18, hardness: 13 });
    const { npc, combat } = setup({ item, strikes: [mandibles], opponents: [pc], picks: [{ type: "npcStrike", slug: "rending-mandibles", targetId: "pc" }] });
    await recordGrab(combat, npc, pc, { limb: "mandibles" });
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
    expect(pc.actor.wornArmor.update).not.toHaveBeenCalled();
  });

  it("Rending Mandibles reads the armor's LIVE Hardness after the Strike's own roll, not an earlier snapshot", async () => {
    const mandibles = strike("mandibles");
    const live = armor({ hp: 18, hardness: 12 });
    // The Strike's own damage step changes the Hardness (e.g. an effect).
    mandibles.damage = vi.fn(async () => {
      live.system.hardness = 20;
      return { total: 7, alter: async () => ({ total: 14 }) };
    });
    const item = ability({ name: "Rending Mandibles", description: RENDING_MANDIBLES });
    const pc = opponent("pc", 2, 1, { conditions: ["grabbed"] });
    pc.actor.wornArmor = live;
    const { npc, combat } = setup({ item, strikes: [mandibles], opponents: [pc], picks: [{ type: "npcStrike", slug: "rending-mandibles", targetId: "pc" }] });
    await recordGrab(combat, npc, pc, { limb: "mandibles" });
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
    expect(live.update).not.toHaveBeenCalled();
  });

  it("Rending Mandibles leaves already-broken armor alone and a miss breaks nothing", async () => {
    const item = ability({ name: "Rending Mandibles", description: RENDING_MANDIBLES });
    const broken = opponent("pc", 2, 1, { conditions: ["grabbed"] });
    broken.actor.wornArmor = armor({ hp: 8, broken: true });
    const a = setup({ item, strikes: [strike("mandibles")], opponents: [broken], picks: [{ type: "npcStrike", slug: "rending-mandibles", targetId: "pc" }] });
    await recordGrab(a.combat, a.npc, broken, { limb: "mandibles" });
    await applyAgentDecision(a.combat, "npc", "npcStrike:ab1:pc", "r");
    expect(broken.actor.wornArmor.update).not.toHaveBeenCalled();

    const missed = opponent("pc", 2, 1, { conditions: ["grabbed"] });
    missed.actor.wornArmor = armor({ hp: 18, hardness: 5 });
    const b = setup({ item: ability({ name: "Rending Mandibles", description: RENDING_MANDIBLES }), strikes: [strike("mandibles", { outcomes: ["failure"] })], opponents: [missed], picks: [{ type: "npcStrike", slug: "rending-mandibles", targetId: "pc" }] });
    await recordGrab(b.combat, b.npc, missed, { limb: "mandibles" });
    await applyAgentDecision(b.combat, "npc", "npcStrike:ab1:pc", "r");
    expect(missed.actor.wornArmor.update).not.toHaveBeenCalled();
  });

  async function pierce(target, { strikeOpts = {}, grab = false } = {}) {
    const fangs = strike("fangs", strikeOpts);
    const item = ability({ name: "Pierce Armor", description: PIERCE_ARMOR });
    const { npc, combat } = setup({ item, strikes: [fangs], opponents: [target], picks: [{ type: "npcStrike", slug: "pierce-armor", targetId: "pc" }] });
    if (grab) await recordGrab(combat, npc, target, { limb: "fangs" });
    const pending = await getPendingAgentTurn(combat);
    if (!pending.npcStrikeVocabulary.length) return { offered: false, combat };
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
    return { offered: true, combat };
  }
  const bleedCalls = (target) => target.actor.applyDamage.mock.calls.filter(([a]) => a.damage?.formula === "2d6[bleed]");

  it("Pierce Armor: offered for a Restrained or Grabbed foe, never an ordinary one", async () => {
    expect((await pierce(opponent("pc", 2, 1))).offered).toBe(false);
    expect((await pierce(opponent("pc", 2, 1, { conditions: ["restrained"] }))).offered).toBe(true);
    expect((await pierce(opponent("pc", 2, 1, { conditions: ["grabbed"] }), { grab: true })).offered).toBe(true);
  });

  it("Pierce Armor: a hit knocks Prone and breaks Hardness-10 armor, and breaking it adds 2d6 bleed", async () => {
    const pc = opponent("pc", 2, 1, { conditions: ["restrained"] });
    pc.actor.wornArmor = armor({ hp: 18, hardness: 10 });
    await pierce(pc);
    expect(pc.actor.increaseCondition).toHaveBeenCalledWith("prone");
    expect(pc.actor.wornArmor.update).toHaveBeenCalledWith({ "system.hp.value": 10 });
    expect(bleedCalls(pc)).toHaveLength(1);
  });

  it("Pierce Armor: bleed also applies to an unarmored target and to one in already-broken armor", async () => {
    const unarmored = opponent("pc", 2, 1, { conditions: ["restrained"] });
    await pierce(unarmored);
    expect(bleedCalls(unarmored)).toHaveLength(1);

    const broken = opponent("pc", 2, 1, { conditions: ["restrained"] });
    broken.actor.wornArmor = armor({ hp: 8, broken: true });
    await pierce(broken);
    expect(broken.actor.wornArmor.update).not.toHaveBeenCalled();
    expect(bleedCalls(broken)).toHaveLength(1);
  });

  it("Pierce Armor: no bleed when the armor is too hard to break, and nothing on a miss", async () => {
    const hard = opponent("pc", 2, 1, { conditions: ["restrained"] });
    hard.actor.wornArmor = armor({ hp: 18, hardness: 11 });
    await pierce(hard);
    expect(hard.actor.wornArmor.update).not.toHaveBeenCalled();
    expect(bleedCalls(hard)).toHaveLength(0);

    const missed = opponent("pc", 2, 1, { conditions: ["restrained"] });
    missed.actor.wornArmor = armor({ hp: 18, hardness: 5 });
    await pierce(missed, { strikeOpts: { outcomes: ["failure"] } });
    expect(missed.actor.wornArmor.update).not.toHaveBeenCalled();
    expect(bleedCalls(missed)).toHaveLength(0);
  });

  it("passive riders fire from a multi-strike bundle too (Destructive Strike on each critical hit)", async () => {
    const fist = strike("fist", { outcomes: ["criticalSuccess", "success"] });
    const item = ability({ name: "Mangling Rend", description: MANGLING_REND, cost: 2 });
    const destructive = { id: "ds", type: "action", name: "Destructive Strike", system: { actionType: { value: "passive" }, description: { value: "" } } };
    const pc = opponent("pc", 2, 1);
    pc.actor.wornArmor = armor({ hp: 18, hardness: 5 });
    globalThis.game.packs = { get: () => null };
    const { npc, combat } = setup({ item, strikes: [fist], opponents: [pc], npcItems: [destructive], picks: [{ type: "npcStrike", slug: "mangling-rend", targetId: "pc" }] });
    npc.actor.itemTypes.action.push(destructive);
    await applyAgentDecision(combat, "npc", "npcStrike:ab1:pc", "r");
    expect(fist.variants[0].roll).toHaveBeenCalled();
    // Only the critical first Strike broke the armor; the second hit did not.
    expect(pc.actor.wornArmor.update).toHaveBeenCalledTimes(1);
    expect(pc.actor.wornArmor.update).toHaveBeenCalledWith({ "system.hp.value": 10 });
  });
});

describe("broken weapons are not offered as Strikes (#1051)", () => {
  it("strikeUsable: needs a ready strike on a weapon that is neither broken nor destroyed", () => {
    expect(strikeUsable({ type: "strike", ready: true, item: { isBroken: false, isDestroyed: false } })).toBe(true);
    expect(strikeUsable({ type: "strike", item: {} })).toBe(true);
    expect(strikeUsable({ type: "strike", ready: false, item: {} })).toBe(false);
    expect(strikeUsable({ type: "strike", ready: true, item: { isBroken: true } })).toBe(false);
    expect(strikeUsable({ type: "strike", ready: true, item: { isDestroyed: true } })).toBe(false);
    expect(strikeUsable({ type: "blast", ready: true, item: {} })).toBe(false);
    expect(strikeUsable(null)).toBe(false);
  });

  it("the owner's ready Strikes exclude a broken held weapon and keep an intact one", async () => {
    const intact = strike("dagger");
    const broken = strike("sword");
    broken.item.isBroken = true;
    const item = ability({ name: "Armor-Rending Bite", description: ARMOR_RENDING_BITE, cost: 2 });
    const pc = opponent("pc", 2, 1);
    const { combat } = setup({ item, strikes: [intact, broken], opponents: [pc], picks: [] });
    const pending = await getPendingAgentTurn(combat);
    const slugs = pending.candidates.filter((c) => c.type === "strike").map((c) => c.actionSlug);
    expect(slugs).toContain("dagger");
    expect(slugs).not.toContain("sword");
  });
});
