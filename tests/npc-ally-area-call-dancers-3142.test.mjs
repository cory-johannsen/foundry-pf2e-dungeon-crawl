// #3142: Laruhao's Call Dancers ("restoring 30 Hit Points to the dancing night parade") through the REAL vocabulary builder,
// target resolver and executor, on the real pf2e 8.7.2 item (tests/fixtures/npc-ally-area-slice.json). The parade is matched by
// identity (name, slug or the compendium actor id, `nameMatches`), so a renamed copy still counts; the auditory trait needs a
// target that can hear; the heal never passes max HP.
// Live shape of the parade (a world copy): name, `_stats.compendiumSource` = a Compendium uuid whose last segment is the actor
// `_id`, `system.attributes.hp` {value, max}; the compendium shape carries `system.slug` null. UNVERIFIED LIVE: no live copy was
// available when this was written, so the live shape is the one the module already reads for Commanding Shout (#2468).
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { validateAllyAreaTable, setAllyAreaTable, allyAreaEntryFor, nameOnlyMatchLists, LEFT_OUT } from "../scripts/npc-ally-area-table.mjs";
import { installGlobals, makeCombatant, makeCombat, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-ally-area-slice.json");
const { entries } = validateAllyAreaTable(load("data/npc-ally-area-effects.json"));
const DANCERS = "0141a581c5d7db";
const PARADE_ID = "vf59nmtYaF0se9Ui";
const PARADE_SRC = `Compendium.pf2e.fists-of-the-ruby-phoenix-bestiary.Actor.${PARADE_ID}`;
const parade = slice.actors["Dancing Night Parade (fists-of-the-ruby-phoenix-bestiary)"];

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.Roll = class {
    constructor(formula) { this.formula = formula; }
    async evaluate() { this.total = 30; return this; }
    async toMessage() {}
  };
  globalThis.fromUuid = vi.fn(async () => null);
  setAllyAreaTable(entries);
});
afterEach(() => setAllyAreaTable(null));

const realItem = (id = "cd1", patch = (t) => t) => {
  const f = slice.entries.find((x) => x.descriptionHash === DANCERS);
  const item = structuredClone(f.item);
  item.system.description.value = patch(item.system.description.value);
  return { ...item, id, slug: null, uuid: `Actor.npc.Item.${id}`, getOriginData: () => ({ rollOptions: [] }), update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) };
};
function member(id, gx, gy, { traits = ["chaotic", "spirit", "troop"], hp = [440, 450], disposition = -1, name, src, slug, conditions = [], defeated = false } = {}) {
  const c = makeCombatant({ id, gx, gy, disposition });
  const a = c.actor;
  a.name = name ?? id;
  if (slug !== undefined) a.slug = slug;
  if (src) a._stats = { compendiumSource: src };
  a.system.traits.value = traits;
  a.system.details = { level: { value: 19 }, languages: { value: [] } };
  a.system.attributes.hp = { value: hp[0], max: hp[1], temp: 0 };
  a.attributes.immunities = [];
  a.conditions = conditions;
  a.flags = {};
  a.setFlag = vi.fn(async () => {});
  a.applyDamage = vi.fn(async ({ damage }) => { const h = a.system.attributes.hp; h.value = Math.min(h.max, h.value - damage); });
  a.update = vi.fn(async () => {});
  c.isDefeated = defeated;
  return c;
}
const laruhao = () => member("npc", 1, 1, { name: "Laruhao", traits: ["chaotic", "evil", "humanoid"], hp: [360, 360] });
function setup(item, allies, { self, picks = [] } = {}) {
  const npc = self ?? laruhao();
  npc.actor.itemTypes.action = [item];
  npc.actor.items = [item];
  const combat = makeCombat(npc, allies, { picks, actionsRemaining: 3, width: 40 });
  combat.turns = [npc, ...allies];
  return { npc, combat };
}
const pick = [{ type: "npcSelf", slug: "call-dancers", targetId: null, rationale: "go" }];
const offerOf = async (combat) => (await getPendingAgentTurn(combat)).npcSelfVocabulary.find((v) => v.slug === "call-dancers");
const named = (id, hp) => member(id, 3, 1, { name: "Dancing Night Parade", hp });

describe("Call Dancers: the table entry (#3142)", () => {
  const entry = () => entries.find((e) => e.descriptionHash === DANCERS);
  it("is one hash-pinned entry that matches the real item by name, hash and action count", () => {
    expect(entries.filter((e) => e.name === "Call Dancers")).toHaveLength(1);
    const f = slice.entries.find((x) => x.descriptionHash === DANCERS);
    expect(f.item.system.actions.value).toBe(2);
    expect(f.item.system.traits.value).toEqual(["auditory", "healing"]);
    expect(entry()).toMatchObject({ key: "ally-area|call-dancers", cost: 2, distanceFeet: "scene", includeSelf: false, heal: { formula: "30", includeSelf: false, ignoreImmunity: true } });
    expect(entry().filters).toEqual([{ type: "nameMatches", value: ["Dancing Night Parade", PARADE_ID] }, { type: "notDeafened" }]);
    expect(allyAreaEntryFor(f.item, entries)).toBe(entry());
  });
  it("names the parade by its real pack id, so #2468's name-only check does not flag it", () => {
    expect(parade.id).toBe(PARADE_ID);
    expect(nameOnlyMatchLists(entries)).toEqual([]);
  });
  it("is no longer left out, and a changed description or action count disables it", () => {
    expect(LEFT_OUT.some((l) => l.name === "Call Dancers")).toBe(false);
    const f = slice.entries.find((x) => x.descriptionHash === DANCERS);
    const changed = { ...f.item, system: { ...f.item.system, description: { value: f.item.system.description.value.replace("30[healing]", "35[healing]") } } };
    expect(allyAreaEntryFor(changed, entries)).toBeNull();
  });
});

describe("Call Dancers: who is healed (#3142)", () => {
  it("is offered for the wounded parade only: Laruhao herself and the unrelated ally are not targets", async () => {
    const p = named("p", [300, 450]);
    const goblin = member("gob", 4, 1, { name: "Goblin Warrior", traits: ["goblin", "humanoid"], hp: [5, 20] });
    const { npc, combat } = setup(realItem(), [p, goblin]);
    npc.actor.system.attributes.hp.value = 100; // Laruhao hurt: still not a target (includeSelf false)
    const offer = await offerOf(combat);
    expect(offer).toMatchObject({ family: "allyEffectArea", cost: 2 });
    expect(offer.affectedIds).toEqual(["p"]);
  });
  it("heals 30 and takes no more than the maximum: 440/450 ends at 450, 300/450 at 330", async () => {
    const near = named("near", [440, 450]);
    const low = named("low", [300, 450]);
    const { combat } = setup(realItem(), [near, low], { picks: pick });
    await applyAgentDecision(combat, "npc", "npcSelf:cd1", "dance");
    expect(near.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(near.actor.system.attributes.hp.value).toBe(450);
    expect(low.actor.system.attributes.hp.value).toBe(330);
  });
  it("the text gives no range: a parade far across the scene (170 ft away) is healed, wounded Laruhao herself is not", async () => {
    const far = member("far", 35, 1, { name: "Dancing Night Parade", hp: [300, 450] });
    const { npc, combat } = setup(realItem(), [far], { picks: pick });
    npc.actor.system.attributes.hp.value = 100;
    await applyAgentDecision(combat, "npc", "npcSelf:cd1", "dance");
    expect(far.actor.system.attributes.hp.value).toBe(330);
    expect(npc.actor.applyDamage).not.toHaveBeenCalled();
    expect(npc.actor.system.attributes.hp.value).toBe(100);
  });
  it("a renamed parade (compendium source set, another name) is still healed, compendium-id source or the token actor's", async () => {
    const byStats = member("r1", 3, 1, { name: "Revellers of the Lantern Road", src: PARADE_SRC, hp: [300, 450] });
    const bySourceId = member("r2", 4, 1, { name: "Moon Festival", hp: [300, 450] });
    bySourceId.actor.flags = { core: { sourceId: PARADE_SRC } };
    const byToken = member("r3", 5, 1, { name: "Another Name", hp: [300, 450] });
    byToken.actor.token = { actor: { _stats: { compendiumSource: PARADE_SRC } } };
    const { combat } = setup(realItem(), [byStats, bySourceId, byToken], { picks: pick });
    expect((await offerOf(combat)).affectedIds).toEqual(["r1", "r2", "r3"]);
  });
  it("matches the compendium shape too: the pack name with a null system slug", async () => {
    const p = member("p", 3, 1, { name: "Dancing Night Parade", slug: null, hp: [300, 450] });
    p.actor.system.slug = null;
    const { combat } = setup(realItem(), [p]);
    expect((await offerOf(combat)).affectedIds).toEqual(["p"]);
  });
  it("a deaf parade is not healed (the auditory trait), a defeated one is not, a foe parade is not, and a look-alike with another identity is not", async () => {
    const deaf = member("deaf", 3, 1, { name: "Dancing Night Parade", hp: [300, 450], conditions: [{ slug: "deafened" }] });
    const dead = member("dead", 4, 1, { name: "Dancing Night Parade", hp: [0, 450], defeated: true });
    const foe = member("foe", 5, 1, { name: "Dancing Night Parade", hp: [300, 450], disposition: 1 });
    const alike = member("alike", 6, 1, { name: "Dancing Night Parade Troupe", hp: [300, 450] });
    const other = member("other", 7, 1, { name: "Crowd of Revelers", src: "Compendium.pf2e.fists-of-the-ruby-phoenix-bestiary.Actor.AAAAAAAAAAAAAAAA", hp: [300, 450] });
    const ok = named("ok", [300, 450]);
    const { combat } = setup(realItem(), [deaf, dead, foe, alike, other, ok], { picks: pick });
    expect((await offerOf(combat)).affectedIds).toEqual(["ok"]);
    await applyAgentDecision(combat, "npc", "npcSelf:cd1", "dance");
    for (const c of [deaf, dead, foe, alike, other]) expect(c.actor.applyDamage, c.id).not.toHaveBeenCalled();
    expect(ok.actor.applyDamage).toHaveBeenCalledTimes(1);
  });
  it("is not offered when every parade is at full HP, or none is present", async () => {
    const full = named("full", [450, 450]);
    expect(await offerOf(setup(realItem(), [full]).combat)).toBeUndefined();
    expect(await offerOf(setup(realItem(), []).combat)).toBeUndefined();
  });
  it("a changed description disables the entry: nothing is offered", async () => {
    const p = named("p", [300, 450]);
    const { combat } = setup(realItem("cd1", (t) => t.replace("30[healing]", "35[healing]")), [p]);
    expect(await offerOf(combat)).toBeUndefined();
  });
});
