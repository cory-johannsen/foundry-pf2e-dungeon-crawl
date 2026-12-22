/**
 * #3626: the module-built Effect: Sythi: Nervous Retreat (+2 circumstance AC) and #3599's lifecycle that ends it after the next attack that
 * targets the bearer. The effect is the module's own (the pack has no effect item), so the table row pins the module's fixed text.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import {
  NERVOUS_RETREAT_SLUG, NERVOUS_RETREAT_TEXT, nervousRetreatEffectSource, createNervousRetreatEffect,
} from "../scripts/ally-move-reactions.mjs";
import { validateIncomingEndsTable, stampIncomingEnds, setIncomingEndsTable, makeIncomingAttackHandler, LEFT_OUT } from "../scripts/incoming-attack-lifecycle.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const shipped = JSON.parse(readFileSync(new URL("../data/effect-incoming-attack-ends.json", import.meta.url), "utf8"));
const { entries, problems } = validateIncomingEndsTable(shipped);
afterEach(() => setIncomingEndsTable(null));

describe("the table row", () => {
  it("validates, is keyed by the module effect's slug and pins the module's own fixed text", () => {
    expect(problems).toEqual([]);
    const row = entries.find((e) => e.effectSlug === NERVOUS_RETREAT_SLUG);
    expect(row).toMatchObject({ attackKinds: ["strike", "spell"], attacker: "any", ends: "afterAnyOutcome" });
    expect(descriptionHash(NERVOUS_RETREAT_TEXT)).toBe(row.descriptionHash);
  });
  it("a changed module description constant disables the row (the effect is then not stamped)", () => {
    setIncomingEndsTable(entries);
    const edited = nervousRetreatEffectSource("sab");
    edited.system.description.value += "<p>Changed.</p>";
    expect(stampIncomingEnds(edited, "sab")).toBe(edited);
    expect(stampIncomingEnds(nervousRetreatEffectSource("sab"), "sab").flags[MODULE_ID].endsOnIncomingAttack).toEqual({ attackKinds: ["strike", "spell"], attacker: "any", sourceId: "sab" });
  });
  it("Sythi: Nervous Retreat is no longer on the left-out list", () => {
    expect(LEFT_OUT.map((l) => l.ability)).not.toContain("Sythi: Nervous Retreat");
  });
});

describe("the effect source", () => {
  it("is one +2 circumstance FlatModifier on ac, unlimited duration, an agent self-effect that ends with the combat", () => {
    const s = nervousRetreatEffectSource("sab-actor");
    expect(s).toMatchObject({ name: "Effect: Sythi: Nervous Retreat", type: "effect" });
    expect(s.system.slug).toBe(NERVOUS_RETREAT_SLUG);
    expect(s.system.rules).toEqual([{ key: "FlatModifier", selector: ["ac"], type: "circumstance", value: 2, label: "Sythi: Nervous Retreat" }]);
    expect(s.system.duration).toMatchObject({ unit: "unlimited", value: -1 });
    expect(s.flags[MODULE_ID]).toMatchObject({ agentSelfEffect: true, endsWithCombat: true });
  });
});

function bearer() {
  const effects = [];
  const actor = {
    id: "sab-actor", name: "Saboteur", itemTypes: { effect: effects },
    createEmbeddedDocuments: vi.fn(async (_t, docs) => {
      for (const d of docs) {
        const fx = { ...d, id: `fx${effects.length}`, delete: vi.fn(async () => { effects.splice(effects.indexOf(fx), 1); }) };
        effects.push(fx);
      }
    }),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { for (const id of ids) effects.splice(effects.findIndex((e) => e.id === id), 1); }),
  };
  return { actor, effects };
}
const reactor = (b) => ({ id: "sab", name: "Saboteur", actor: b.actor });
const ctx = (over = {}) => ({ type: "attack-roll", domains: ["attack-roll", "strike-attack-roll"], options: ["action:strike"], action: "strike", target: { actor: "Actor.sab-actor", token: "Scene.s1.Token.t1" }, ...over });
const msg = (over = {}, id = "m1") => ({ id, speaker: { scene: "s1", actor: "attacker" }, flags: { pf2e: { context: ctx(over) } } });
function handlerFor(b) {
  const token = { id: "t1", actor: b.actor };
  const combat = { scene: { id: "s1", tokens: { get: (id) => (id === "t1" ? token : null) } }, combatants: [{ id: "c1", tokenId: "t1", token, actor: b.actor }] };
  return makeIncomingAttackHandler({ isActiveGm: () => true, combats: () => [combat] });
}

describe("createNervousRetreatEffect and the lifecycle", () => {
  it("creates the stamped effect on the reactor", async () => {
    setIncomingEndsTable(entries);
    const b = bearer();
    const src = await createNervousRetreatEffect(reactor(b), { loadTable: async () => {} });
    expect(src).not.toBeNull();
    expect(b.effects).toHaveLength(1);
    expect(b.effects[0].flags[MODULE_ID].endsOnIncomingAttack).toMatchObject({ attackKinds: ["strike", "spell"], attacker: "any", sourceId: "sab-actor" });
  });
  it("a second use replaces the first: exactly one effect", async () => {
    setIncomingEndsTable(entries);
    const b = bearer();
    await createNervousRetreatEffect(reactor(b), { loadTable: async () => {} });
    await createNervousRetreatEffect(reactor(b), { loadTable: async () => {} });
    expect(b.effects).toHaveLength(1);
    expect(b.actor.deleteEmbeddedDocuments).toHaveBeenCalledTimes(1);
  });
  it("the next attack against the bearer (a miss too) ends it after the roll; an attack on someone else leaves it", async () => {
    setIncomingEndsTable(entries);
    const b = bearer();
    await createNervousRetreatEffect(reactor(b), { loadTable: async () => {} });
    const handler = handlerFor(b);
    await handler(msg({ target: { actor: "Actor.x", token: "Scene.s1.Token.other" } }, "m0"));
    expect(b.effects).toHaveLength(1);
    expect(b.effects[0].system.rules[0].value).toBe(2); // still in force when the triggering attack's roll exists
    await handler(msg({ outcome: "failure" }, "m1"));
    expect(b.effects).toHaveLength(0);
  });
  it("a spell attack ends it too, and a second attack finds nothing more to end", async () => {
    setIncomingEndsTable(entries);
    const b = bearer();
    await createNervousRetreatEffect(reactor(b), { loadTable: async () => {} });
    const handler = handlerFor(b);
    await handler(msg({ action: null, options: ["item:type:spell"], domains: ["spell-attack-roll"] }, "s1"));
    expect(b.effects).toHaveLength(0);
    await handler(msg({}, "s2"));
    expect(b.effects).toHaveLength(0);
  });
  it("without the table the effect is created unstamped (it then lasts to the end of the combat) and creation never throws", async () => {
    const b = bearer();
    expect(await createNervousRetreatEffect(reactor(b), { loadTable: async () => {} })).not.toBeNull();
    expect(b.effects[0].flags[MODULE_ID].endsOnIncomingAttack).toBeUndefined();
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    b.actor.createEmbeddedDocuments = vi.fn(async () => { throw new Error("x"); });
    expect(await createNervousRetreatEffect(reactor(b), { loadTable: async () => {} })).toBeNull();
    err.mockRestore();
  });
});
