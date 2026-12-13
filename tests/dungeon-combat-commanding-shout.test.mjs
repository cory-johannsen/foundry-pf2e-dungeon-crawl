import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { validateAllyAreaTable, setAllyAreaTable } from "../scripts/npc-ally-area-table.mjs";
import { installGlobals, makeCombatant, makeCombat, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";
import { VOFNIR, GORUMITE, GORUMITE_SOURCE, SHOUT_UUID, effectDocs, liveItem, member } from "./helpers/troop-defence-fixture.mjs";

// #2270: Vofnir's Commanding Shout through the REAL getPendingAgentTurn -> applyAgentDecision path with the REAL pack items (Vofnir's
// Commanding Shout, the Gorumite infantry's Fire Crossbows! and Raise Swords!) and the REAL Effect: Commanding Shout. Actors carry the live shape
// (null slugs, id-form _stats.compendiumSource, ActorConditions collection).
const { entries } = validateAllyAreaTable(JSON.parse(readFileSync(new URL("../data/npc-ally-area-effects.json", import.meta.url), "utf8")));
const PICK = [{ type: "npcSelf", slug: "commanding-shout", targetId: null, rationale: "shout" }];
const OTHER_SOURCE = "Compendium.pf2e.prey-for-death-bestiary.Actor.AAAAAAAAAAAAAAAA";

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  const docs = effectDocs();
  globalThis.fromUuid = vi.fn(async (uuid) => docs[uuid] ?? null);
  setAllyAreaTable(entries);
});
afterEach(() => setAllyAreaTable(null));

const infantryItems = (owner) => [liveItem(GORUMITE, "Fire Crossbows!", `fc-${owner}`, owner), liveItem(GORUMITE, "Raise Swords!", `rs-${owner}`, owner)];
const infantry = (id, gx, extra = {}) => member(id, gx, 1, { name: "Gorumite Infantry", source: GORUMITE_SOURCE, traits: ["human", "humanoid", "troop"], size: "grg", items: infantryItems(id), ...extra });

function setup({ allies = [], vofnirItem = liveItem(VOFNIR, "Commanding Shout", "ab1", "vofnir"), picks = PICK } = {}) {
  const vofnir = member("vofnir", 1, 1, { name: "Vofnir", traits: ["human", "humanoid"], items: [vofnirItem], level: 12 });
  vofnir.initiative = 18;
  const combat = makeCombat(vofnir, allies, { picks, actionsRemaining: 3, width: 40 });
  combat.turns = [vofnir, ...allies];
  return { vofnir, combat, item: vofnirItem };
}
const created = (c) => c.actor.createEmbeddedDocuments.mock.calls.flatMap(([, docs]) => docs);
const shoutOffer = async (combat) => (await getPendingAgentTurn(combat)).npcSelfVocabulary.find((v) => v.slug === "commanding-shout");

describe("the offer (#2270)", () => {
  it("is offered with at least one Gorumite infantry on the scene, affecting every one regardless of distance (earshot not measured)", async () => {
    const near = infantry("inf1", 3);
    const far = infantry("inf2", 35);
    const { combat } = setup({ allies: [near, far] });
    const offer = await shoutOffer(combat);
    expect(offer).toMatchObject({ family: "allyEffectArea", cost: 1 });
    expect(offer.affectedIds).toEqual(["inf1", "inf2"]);
    expect(offer.summary).toMatch(/earshot not measured/);
  });
  it("reaches an infantry behind a wall: sound is not line of sight (and the scene range measures no distance)", async () => {
    const behind = infantry("inf1", 5);
    const { combat } = setup({ allies: [behind] });
    combat.scene.walls.contents = [{ c: [300, 0, 300, 1000], move: 20, door: 0, ds: 0 }];
    expect((await shoutOffer(combat)).affectedIds).toEqual(["inf1"]);
  });
  it("is not offered with no Gorumite infantry on the scene", async () => {
    const goblin = member("gob", 3, 1, { name: "Goblin", traits: ["goblin"] });
    const { combat } = setup({ allies: [goblin] });
    expect(await shoutOffer(combat)).toBeUndefined();
  });
  it("matches a renamed infantry only by its compendium id, and not a similarly named creature of another source", async () => {
    const renamed = infantry("inf1", 3, { name: "Troop 7" });
    const captain = member("cap", 4, 1, { name: "Gorumite Infantry Captain", source: OTHER_SOURCE, traits: ["human", "humanoid"] });
    const veteran = member("vet", 5, 1, { name: "Gorumite Veteran", traits: ["human", "humanoid"] });
    const { combat } = setup({ allies: [renamed, captain, veteran] });
    expect((await shoutOffer(combat)).affectedIds).toEqual(["inf1"]);
  });
  it("skips a Deafened infantry and fails closed when its conditions are unreadable", async () => {
    const deaf = infantry("deaf", 3, { conditions: ["deafened"] });
    const hearing = infantry("inf1", 4);
    const unreadable = infantry("unk", 5);
    unreadable.actor.conditions = null;
    const { combat } = setup({ allies: [deaf, hearing, unreadable] });
    expect((await shoutOffer(combat)).affectedIds).toEqual(["inf1"]);
  });
  it("is not offered when every infantry is Deafened, or already carries the effect", async () => {
    const deaf = infantry("deaf", 3, { conditions: ["deafened"] });
    expect(await shoutOffer(setup({ allies: [deaf] }).combat)).toBeUndefined();
    const has = infantry("inf1", 3);
    has.actor.itemTypes.effect.push({ slug: "effect-commanding-shout", system: { context: { origin: { item: "Actor.vofnir.Item.ab1" } } } });
    expect(await shoutOffer(setup({ allies: [has] }).combat)).toBeUndefined();
  });
  it("a changed text disables the entry", async () => {
    const changed = liveItem(VOFNIR, "Commanding Shout", "ab1", "vofnir");
    changed.system.description.value = changed.system.description.value.replace("DC 33", "DC 34");
    const { combat } = setup({ allies: [infantry("inf1", 3)], vofnirItem: changed });
    expect(await shoutOffer(combat)).toBeUndefined();
  });
});

describe("applying it (#2270)", () => {
  it("creates the real effect on each hearing infantry (origin Vofnir, counted from Vofnir's initiative, flagged to end when Deafened) and says earshot was not measured", async () => {
    const a = infantry("inf1", 3);
    const b = infantry("inf2", 30, { name: "Troop 7" });
    const deaf = infantry("deaf", 4, { conditions: ["deafened"] });
    const { vofnir, combat, item } = setup({ allies: [a, b, deaf] });
    await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, "vofnir", "npcSelf:ab1", "shout");
    for (const c of [a, b]) {
      const [doc] = created(c);
      expect(doc.name).toBe("Effect: Commanding Shout");
      expect(doc.flags[MODULE_ID]).toMatchObject({ agentSelfEffect: true, endsWhenDeafened: true });
      expect(doc.system.start).toEqual({ value: 1000, initiative: 18 });
      expect(doc.system.duration).toMatchObject({ expiry: "turn-start", unit: "rounds", value: 1 });
      expect(doc.system.context.origin).toMatchObject({ actor: "Actor.vofnir", item: "Actor.vofnir.Item.ab1" });
    }
    expect(created(deaf)).toEqual([]);
    expect(vofnir.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(item.toMessage).toHaveBeenCalledTimes(1);
    const record = combat.getFlag(MODULE_ID, "agentLog").at(-1);
    expect(record.result.text).toContain("gives Effect: Commanding Shout to Gorumite Infantry, Troop 7");
    expect(record.result.text).toMatch(/earshot was not measured/);
  });
});

describe("the DC seam through the real executor (#2270)", () => {
  /** The infantry acts: it has Fire Crossbows! and Raise Swords!; one foe is in the volley. */
  async function infantryTurn({ shouted }) {
    const inf = infantry("inf1", 3);
    const { vofnir, combat } = setup({ allies: [inf] });
    const foe = makeCombatant({ id: "foe", gx: 6, gy: 1, disposition: 1 });
    foe.actor.saves = { reflex: { roll: vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: "failure" } } } }); }) } };
    foe.actor.applyDamage = vi.fn(async () => {});
    combat.combatants.push(foe);
    combat.turns.push(foe);
    combat.scene.createEmbeddedDocuments = vi.fn(async (_t, data) => data.map((_d, i) => ({ id: `tpl${i}` })));
    combat.scene.deleteEmbeddedDocuments = vi.fn(async () => {});
    globalThis.game.scenes = { viewed: { id: "s" } };
    globalThis.canvas = { templates: { get: () => ({ shape: { contains: () => true } }) } };
    class DamageRoll {
      constructor(f) { this.formula = f; this.total = 10; this.instances = [{ type: "piercing", total: 10 }]; }
      async evaluate() { return this; }
      async alter() { return this; }
    }
    globalThis.CONFIG.Dice.rolls = [DamageRoll];
    globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = 2; return this; } async toMessage() {} };
    if (shouted) {
      await getPendingAgentTurn(combat);
      await applyAgentDecision(combat, "vofnir", "npcSelf:ab1", "shout");
    }
    // the infantry's own turn
    combat.combatant = inf;
    await combat.setFlag(MODULE_ID, "agentTurnState", { combatantId: "inf1", round: 1, turn: 1, actionsRemaining: 3, mapIncrement: 0, maneuverPicks: [], counter: 9 });
    return { inf, foe, combat, vofnir };
  }
  const volley = async (combat) => (await getPendingAgentTurn(combat)).candidates.find((c) => c.id.startsWith("breathWeapon:"));

  it("Fire Crossbows! rolls the foe's save at DC 31 with no Commanding Shout", async () => {
    const { foe, combat } = await infantryTurn({ shouted: false });
    const candidate = await volley(combat);
    expect(candidate, "Fire Crossbows! must be a candidate").toMatchObject({ dc: 31, save: "reflex", cost: 2 });
    await applyAgentDecision(combat, "inf1", candidate.id, "r");
    expect(foe.actor.saves.reflex.roll.mock.calls[0][0].dc.value).toBe(31);
  });
  it("Fire Crossbows! rolls DC 33 while the real Commanding Shout effect is live", async () => {
    const { inf, foe, combat } = await infantryTurn({ shouted: true });
    expect(inf.actor.itemTypes.effect.map((e) => e.name)).toEqual(["Effect: Commanding Shout"]);
    const candidate = await volley(combat);
    expect(candidate.dc).toBe(33);
    await applyAgentDecision(combat, "inf1", candidate.id, "r");
    expect(foe.actor.saves.reflex.roll.mock.calls[0][0].dc.value).toBe(33);
  });
  it("is back to DC 31 once the effect is gone", async () => {
    const { inf, foe, combat } = await infantryTurn({ shouted: true });
    inf.actor.itemTypes.effect = [];
    const candidate = await volley(combat);
    expect(candidate.dc).toBe(31);
    await applyAgentDecision(combat, "inf1", candidate.id, "r");
    expect(foe.actor.saves.reflex.roll.mock.calls[0][0].dc.value).toBe(31);
  });
  it("Raise Swords! has no executor that reads its DC: it is not offered at all, so no DC is guessed (INLINE_DC_UNROUTED)", async () => {
    for (const shouted of [false, true]) {
      const { combat } = await infantryTurn({ shouted });
      const pending = await getPendingAgentTurn(combat);
      const offered = [...pending.candidates.map((c) => `${c.id} ${c.name ?? ""} ${c.label ?? ""}`), ...(pending.npcSelfVocabulary ?? []).map((v) => v.name)];
      expect(offered.join("\n").toLowerCase()).not.toContain("raise-swords");
      expect(offered.join("\n").toLowerCase()).not.toContain("raise swords");
    }
  });
});
