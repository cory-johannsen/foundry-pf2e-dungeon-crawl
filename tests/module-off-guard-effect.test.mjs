import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { DISTRACTING_HALFLING_SLUG, DISTRACTING_HALFLING_TEXT, distractingHalflingEffectSource } from "../scripts/tumble-through.mjs";
import {
  offGuardUntilSourceTurnSource, createModuleOffGuardEffect, runModuleEffectOutcome, MODULE_OFF_GUARD_EFFECTS, THREATENING_DANCE_SLUG, THREATENING_DANCE_TEXT, THREATENING_DANCE_NAME,
} from "../scripts/module-off-guard-effect.mjs";
import { setIncomingEndsTable, validateIncomingEndsTable } from "../scripts/incoming-attack-lifecycle.mjs";
import { MODULE_EFFECT_IDS } from "../scripts/npc-check-abilities.mjs";

// #3627: the Off-Guard effect builder shared by Distracting Halfling (#3610) and Threatening Dance. Live shapes: the effect source is plain item data;
// the target actor carries itemTypes.effect (embedded effect documents with flags) and createEmbeddedDocuments; the dancer's initiative comes off the combatant.
const MODULE = "pf2e-dungeon-crawl";
const TABLE = validateIncomingEndsTable(JSON.parse(readFileSync(new URL("../data/effect-incoming-attack-ends.json", import.meta.url), "utf8"))).entries;

beforeEach(() => { globalThis.game = { time: { worldTime: 600 } }; setIncomingEndsTable(TABLE); });
afterEach(() => { delete globalThis.game; setIncomingEndsTable(null); vi.restoreAllMocks(); });

describe("the builder", () => {
  it("distractingHalflingEffectSource is unchanged by the generalisation (the exact #3610 output, with and without start and origin)", () => {
    const expectedBase = {
      name: "Effect: Distracting Halfling", type: "effect", img: "systems/pf2e/icons/conditions/off-guard.webp",
      system: {
        slug: "effect-distracting-halfling", description: { value: DISTRACTING_HALFLING_TEXT }, duration: { value: 1, unit: "rounds", expiry: "turn-start", sustained: false },
        rules: [{ key: "GrantItem", uuid: expect.stringContaining("Compendium.pf2e.conditionitems.Item."), inMemoryOnly: true }], traits: { value: [] },
      },
      flags: { [MODULE]: { agentSelfEffect: true, endsWithCombat: true, distractingHalfling: { sourceActorId: "krell" } } },
    };
    expect(distractingHalflingEffectSource("krell")).toEqual(expectedBase);
    const start = { value: 6, initiative: 21 };
    const origin = { actor: "Actor.k", token: null, item: null, spellcasting: null, rollOptions: [] };
    expect(distractingHalflingEffectSource("krell", { start, origin })).toEqual({ ...expectedBase, system: { ...expectedBase.system, start, context: { origin, target: null, roll: null } } });
    expect(DISTRACTING_HALFLING_SLUG).toBe("effect-distracting-halfling");
  });
  it("with another slug, text and name only those fields change; the marker flag names the slug and source", () => {
    const a = distractingHalflingEffectSource("x");
    const b = offGuardUntilSourceTurnSource("x", { slug: THREATENING_DANCE_SLUG, text: THREATENING_DANCE_TEXT, name: THREATENING_DANCE_NAME });
    expect(b.name).toBe("Effect: Threatening Dance");
    expect(b.system.slug).toBe("effect-threatening-dance");
    expect(b.system.rules).toEqual(a.system.rules);
    expect(b.system.duration).toEqual(a.system.duration);
    expect(b.flags[MODULE]).toEqual({ agentSelfEffect: true, endsWithCombat: true, moduleOffGuard: { slug: "effect-threatening-dance", sourceActorId: "x" } });
  });
  it("the closed id list of the check table agrees with the builder's registry", () => {
    expect([...MODULE_EFFECT_IDS]).toEqual(Object.keys(MODULE_OFF_GUARD_EFFECTS));
  });
  it("THREATENING_DANCE_TEXT is the module's own text the lifecycle row pins", () => {
    const row = TABLE.find((e) => e.effectSlug === THREATENING_DANCE_SLUG);
    expect(row).toMatchObject({ attackKinds: ["strike", "spell"], attacker: "notSource", ends: "afterAnyOutcome" });
    expect(descriptionHash(THREATENING_DANCE_TEXT)).toBe(row.descriptionHash);
  });
});

function targetOf(id = "t1", { effects = [] } = {}) {
  const held = [...effects];
  const actor = {
    id, uuid: `Actor.${id}`, itemTypes: { effect: held },
    createEmbeddedDocuments: vi.fn(async (_t, sources) => sources.map((s, i) => { const d = { ...s, id: `e${held.length + i}`, uuid: `Actor.${id}.Item.e${held.length + i}` }; held.push(d); return d; })),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { for (const i of ids) { const at = held.findIndex((e) => e.id === i); if (at >= 0) held.splice(at, 1); } }),
  };
  return { id, name: id, actor, token: { uuid: `Scene.s.Token.${id}` } };
}
const dancer = { id: "d", name: "Amihan", initiative: 24, actor: { id: "amihan", uuid: "Actor.amihan" }, token: { uuid: "Scene.s.Token.d" } };
const item = { name: "Threatening Dance", uuid: "Actor.amihan.Item.td" };
const ID = "off-guard-until-source-turn";

describe("createModuleOffGuardEffect", () => {
  it("a critical-success outcome (no endsOnIncomingAttack) creates the effect with NO stamp, counted from the dancer's initiative, with the origin", async () => {
    const t = targetOf();
    const r = await createModuleOffGuardEffect(dancer, item, t, { kind: "moduleEffect", id: ID });
    expect(r).toEqual({ ok: true, stamped: true });
    const made = t.actor.itemTypes.effect[0];
    expect(made.system.slug).toBe("effect-threatening-dance");
    expect(made.flags[MODULE].endsOnIncomingAttack).toBeUndefined();
    expect(made.system.start).toEqual({ value: 600, initiative: 24 });
    expect(made.system.context.origin).toMatchObject({ actor: "Actor.amihan", item: "Actor.amihan.Item.td" });
    expect(made.system.context.target).toEqual({ actor: "Actor.t1", token: "Scene.s.Token.t1" });
  });
  it("a success outcome stamps with the OUTCOME's attacker filter and the dancer as the source", async () => {
    const t = targetOf();
    await createModuleOffGuardEffect(dancer, item, t, { kind: "moduleEffect", id: ID, endsOnIncomingAttack: { attacker: "notSource" } });
    expect(t.actor.itemTypes.effect[0].flags[MODULE].endsOnIncomingAttack).toEqual({ attackKinds: ["strike", "spell"], attacker: "notSource", sourceId: "amihan" });
    const u = targetOf("t2");
    await createModuleOffGuardEffect(dancer, item, u, { kind: "moduleEffect", id: ID, endsOnIncomingAttack: { attacker: "any" } });
    expect(u.actor.itemTypes.effect[0].flags[MODULE].endsOnIncomingAttack.attacker).toBe("any");
  });
  it("a changed lifecycle table (no row) leaves the effect unstamped and says so", async () => {
    setIncomingEndsTable([]);
    const t = targetOf();
    const r = await createModuleOffGuardEffect(dancer, item, t, { kind: "moduleEffect", id: ID, endsOnIncomingAttack: { attacker: "notSource" } });
    expect(r).toEqual({ ok: true, stamped: false });
    expect(t.actor.itemTypes.effect[0].flags[MODULE].endsOnIncomingAttack).toBeUndefined();
    expect(await runModuleEffectOutcome(dancer, item, targetOf("t3"), { kind: "moduleEffect", id: ID, endsOnIncomingAttack: { attacker: "notSource" } })).toMatch(/could not be set/);
  });
  it("a second effect from the same dancer on the same target replaces the first; another dancer's stays", async () => {
    const other = { id: "o1", flags: { [MODULE]: { moduleOffGuard: { slug: "effect-threatening-dance", sourceActorId: "maalya" } } }, system: { slug: "effect-threatening-dance" } };
    const t = targetOf("t1", { effects: [other] });
    await createModuleOffGuardEffect(dancer, item, t, { kind: "moduleEffect", id: ID });
    await createModuleOffGuardEffect(dancer, item, t, { kind: "moduleEffect", id: ID, endsOnIncomingAttack: { attacker: "notSource" } });
    const mine = t.actor.itemTypes.effect.filter((e) => e.flags[MODULE].moduleOffGuard.sourceActorId === "amihan");
    expect(mine).toHaveLength(1);
    expect(mine[0].flags[MODULE].endsOnIncomingAttack).toBeDefined();
    expect(t.actor.itemTypes.effect).toContain(other);
  });
  it("an unknown id or a throwing create is not ok and never throws", async () => {
    expect(await createModuleOffGuardEffect(dancer, item, targetOf(), { kind: "moduleEffect", id: "nope" })).toEqual({ ok: false, stamped: false });
    const t = targetOf();
    t.actor.createEmbeddedDocuments = vi.fn(async () => { throw new Error("boom"); });
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await createModuleOffGuardEffect(dancer, item, t, { kind: "moduleEffect", id: ID })).toEqual({ ok: false, stamped: false });
    expect(await runModuleEffectOutcome(dancer, item, t, { kind: "moduleEffect", id: ID })).toMatch(/by hand/);
  });
  it("the card text names which Off-Guard the degree gives", async () => {
    expect(await runModuleEffectOutcome(dancer, item, targetOf(), { kind: "moduleEffect", id: ID })).toMatch(/all attacks until the start of Amihan's next turn/);
    expect(await runModuleEffectOutcome(dancer, item, targetOf("t9"), { kind: "moduleEffect", id: ID, endsOnIncomingAttack: { attacker: "notSource" } })).toMatch(/next attack by another creature/);
  });
});
