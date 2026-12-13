import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { validateProseEntry, matchProseEntry, descriptionHash } from "../scripts/npc-prose-table.mjs";
import { executeNpcProseCandidate } from "../scripts/npc-prose-execute.mjs";
import { buildNpcProseVocabulary } from "../scripts/npc-prose-abilities.mjs";
import { classifyTransformation } from "../tools/audit-transformations.mjs";
import { currentForm, formOnlyFly, formSharesSpaces, formGiggles } from "../scripts/form-state.mjs";

// #1972: Cloud of Giggles (Delight Dragon (Ancient) DC 41, Delight Archdragon DC 45; pf2e 8.7.2, draconic-codex).
const table = JSON.parse(readFileSync(new URL("../data/npc-prose-abilities.json", import.meta.url), "utf8"));
const html = (dc) => `<p><strong>Frequency</strong> once per day</p><hr /><p><strong>Effect</strong> The delight dragon transforms into a Huge sparkling cloud of gas for 10 minutes. During this time, the dragon gains resistance 20 to physical damage and is immune to precision damage, but they can't cast spells, activate items, or use Strikes or actions that have the attack or manipulate trait. They can only use their fly Speed, can slip through tiny cracks, and occupy the same space as other creatures. If the dragon ends their turn sharing the same space as other creatures, each of those creatures must attempt a @Check[will|dc:${dc}|options:area-effect,inflicts:off-guard] save or be @UUID[Compendium.pf2e.conditionitems.Item.Off-Guard] from a fit of giggles until the end of the dragon's next turn. The dragon can Dismiss this action as long as it has space to take its original size.</p>`;
const CASES = [
  { key: "cloud-of-giggles|ancient-delight-dragon", dc: 41, hash: "082ba146585e84" },
  { key: "cloud-of-giggles|delight-archdragon", dc: 45, hash: "05345cebe6bdff" },
];
// The compendium shape carries `frequency { max, per }`; an embedded (live) item also carries `value`, the uses left.
const realItem = (dc, text = html(dc), frequency = { max: 1, per: "day" }) => ({
  id: "cg1", name: "Cloud of Giggles", type: "action",
  system: { actionType: { value: "action" }, actions: { value: 2 }, description: { value: text }, frequency, traits: { value: ["concentrate", "divine", "polymorph"] } },
  toMessage: vi.fn(), update: vi.fn(),
});

describe.each(CASES)("Cloud of Giggles entry $key (#1972)", ({ key, dc, hash }) => {
  const entry = table.find((e) => e.key === key);

  it("exists, validates, pins the real text's hash and drops on a changed text", () => {
    expect(entry).toBeTruthy();
    expect(validateProseEntry(entry)).toEqual([]);
    expect(descriptionHash(html(dc))).toBe(hash);
    expect(entry.fixture).toEqual({ name: "Cloud of Giggles", cost: 2, descriptionHash: hash });
    expect(matchProseEntry(table, realItem(dc)).entry?.key).toBe(key);
    const changed = matchProseEntry(table, realItem(dc, html(dc).replace("10 minutes", "11 minutes")));
    expect(changed.entry).toBeNull();
    expect(["cloud-of-giggles|ancient-delight-dragon", "cloud-of-giggles|delight-archdragon"]).toContain(changed.stale?.key);
  });

  it("is a 10-minute Huge form, resistance 20 physical, precision immunity, fly-only, shared space, giggles at the entry's DC", () => {
    expect(entry).toMatchObject({ name: "Cloud of Giggles", cost: 2, requirements: ["notInForm"] });
    const step = entry.steps[0];
    expect(step).toMatchObject({ op: "assumeForm", slug: "cloud-of-giggles", name: "Cloud of Giggles", durationSeconds: 600, dismissCost: 1, onlyFly: true, shareSpaces: true, giggles: { dc } });
    expect([...step.restricts].sort()).toEqual(["activate-item", "cast-spell", "manipulate-action"]);
    expect(step.rules).toContainEqual({ key: "Resistance", type: "physical", value: 20 });
    expect(step.rules).toContainEqual({ key: "Immunity", type: ["precision"] });
    expect(step.rules).toContainEqual({ key: "CreatureSize", value: "huge" });
    expect(entry.limitations.join(" ")).toMatch(/tiny cracks/);
  });
});

// Two token shapes: a TokenDocument as `combatant.token`, and a Token placeable wrapping it as `.document`.
function setup({ wrap = false, tokenUpdate = vi.fn(async () => {}) } = {}) {
  const key = CASES[0].key;
  const entry = table.find((e) => e.key === key);
  const store = {};
  const effects = new Map();
  const doc = { id: "t1", x: 300, y: 200, width: 2, height: 2, update: tokenUpdate };
  const actor = {
    name: "Dragon", type: "npc", uuid: "Actor.d1", items: effects,
    getFlag: (_n, k) => store[k], setFlag: vi.fn(async (_n, k, v) => { store[k] = v; }), unsetFlag: vi.fn(async (_n, k) => { delete store[k]; }),
    deleteEmbeddedDocuments: vi.fn(async () => {}), hasCondition: () => false, token: doc,
  };
  const combatant = { id: "c1", actor, token: wrap ? { id: "t1", document: doc } : doc };
  const combat = { round: 1, turn: 0, combatants: [combatant] };
  const item = realItem(41, undefined, { value: 1, max: 1, per: "day" });
  const createTimedEffectFromRules = vi.fn(async (_c, _i, _t, rules, seconds, opts) => {
    const fx = { id: "fx1", uuid: "Actor.d1.Item.fx1", type: "effect", parent: actor, rules, seconds, opts };
    effects.set("fx1", fx);
    return fx;
  });
  const deps = { table, actorActionItems: () => [item], actionItemSlug: () => "cloud-of-giggles", isAbilityRecharged: () => true, createTimedEffectFromRules, loadFormBase: vi.fn(), createLinkedEffect: vi.fn(), announce: vi.fn(), record: vi.fn() };
  return { entry, actor, combat, combatant, doc, deps, createTimedEffectFromRules, item };
}

describe("executing Cloud of Giggles (#1972)", () => {
  it("records the flags and the original footprint, and grows the token to Huge (3 by 3)", async () => {
    const { entry, actor, combat, combatant, doc, deps, createTimedEffectFromRules } = setup();
    const out = await executeNpcProseCandidate(combat, combatant, { itemId: "cg1", entryKey: entry.key, mode: "on" }, deps);
    expect(out).toMatchObject({ performed: true });
    expect(createTimedEffectFromRules.mock.calls[0][3]).toContainEqual({ key: "CreatureSize", value: "huge" });
    expect(currentForm(actor)).toMatchObject({ slug: "cloud-of-giggles", onlyFly: true, shareSpaces: true, giggles: { dc: 41 }, originalFootprint: { gw: 2, gh: 2 }, dismissCost: 1 });
    expect([formOnlyFly(actor), formSharesSpaces(actor), formGiggles(actor)]).toEqual([true, true, { dc: 41 }]);
    expect(doc.update).toHaveBeenCalledWith({ width: 3, height: 3 });
  });

  it("works through a Token placeable (combatant.token.document) as well as a TokenDocument", async () => {
    const { entry, actor, combat, combatant, doc, deps } = setup({ wrap: true });
    await executeNpcProseCandidate(combat, combatant, { itemId: "cg1", entryKey: entry.key, mode: "on" }, deps);
    expect(currentForm(actor).originalFootprint).toEqual({ gw: 2, gh: 2 });
    expect(doc.update).toHaveBeenCalledWith({ width: 3, height: 3 });
  });

  it("a failing token resize does not fail the form", async () => {
    const { entry, actor, combat, combatant, deps } = setup({ tokenUpdate: vi.fn(async () => { throw new Error("nope"); }) });
    const out = await executeNpcProseCandidate(combat, combatant, { itemId: "cg1", entryKey: entry.key, mode: "on" }, deps);
    expect(out).toMatchObject({ performed: true });
    expect(currentForm(actor)).toMatchObject({ slug: "cloud-of-giggles" });
  });

  it("a form without shareSpaces (Sand Form) records no footprint and leaves the token alone", async () => {
    const sand = table.find((e) => e.key === "sand-form|mummy-prophet-of-set");
    const { actor, combat, combatant, doc, deps } = setup();
    const SAND = "<p><strong>Frequency</strong> once per day</p><hr /><p><strong>Effect</strong> The prophet loses their coherent from and becomes an animated pile of sand. While in this form, the prophet gains resistance 10 to physical damage and is immune to precision damage. They can't cast spells, activate items, or use actions that have the attack or manipulate trait. They gain a fly Speed of 40 feet and can slip through tiny cracks. This lasts for 5 minutes, and the prophet can Dismiss the effect.</p>";
    deps.actorActionItems = () => [{ ...realItem(41, SAND, { value: 1, max: 1, per: "day" }), id: "sf1", name: "Sand Form" }];
    const out = await executeNpcProseCandidate(combat, combatant, { itemId: "sf1", entryKey: sand.key, mode: "on" }, deps);
    expect(out).toMatchObject({ performed: true });
    expect(currentForm(actor).originalFootprint).toBeUndefined();
    expect(currentForm(actor).onlyFly).toBeUndefined();
    expect(doc.update).not.toHaveBeenCalled();
  });
});

describe("the transformation audit (#1972)", () => {
  const audit = JSON.parse(readFileSync(new URL("./fixtures/npc-transformation-audit.json", import.meta.url), "utf8"));

  it("classifies Cloud of Giggles as a hand-reviewed table-clean entry", () => {
    expect(classifyTransformation(realItem(41))).toMatchObject({ cls: "table-clean", reason: "named-entry" });
  });

  it("lists both Cloud of Giggles groups as table-clean on their fixture hashes", () => {
    const groups = audit.groups.filter((g) => g.name === "Cloud of Giggles");
    expect(groups.map((g) => g.hash).sort()).toEqual(CASES.map((c) => c.hash).sort());
    for (const g of groups) {
      expect(g).toMatchObject({ cls: "table-clean", reason: "named-entry" });
      expect(g.missing).toBeUndefined();
    }
  });
});

// ---- Dismiss needs room (#1972) ------------------------------------------------------------------
describe("Dismiss needs room for the original size (#1972)", () => {
  const dismissOf = (entries) => entries.filter((e) => e.mode === "dismiss");

  async function inCloud() {
    const s = setup();
    await executeNpcProseCandidate(s.combat, s.combatant, { itemId: "cg1", entryKey: s.entry.key, mode: "on" }, s.deps);
    s.doc.width = 3; // the live token after the form grew it
    s.doc.height = 3;
    s.doc.update.mockClear();
    return s;
  }

  it("is offered while the original footprint is free, and not while another creature or a wall holds it", async () => {
    const s = await inCloud();
    let free = true;
    s.deps.originalFootprintFree = vi.fn(() => free);
    expect(dismissOf(buildNpcProseVocabulary(s.combat, s.combatant, 3, s.deps))).toHaveLength(1);
    free = false;
    expect(dismissOf(buildNpcProseVocabulary(s.combat, s.combatant, 3, s.deps))).toHaveLength(0);
    free = true; // the creature moves off
    expect(dismissOf(buildNpcProseVocabulary(s.combat, s.combatant, 3, s.deps))).toHaveLength(1);
    expect(s.deps.originalFootprintFree).toHaveBeenCalledWith(s.combat, s.combatant);
  });

  it("is not offered when the host cannot tell (no originalFootprintFree dep)", async () => {
    const s = await inCloud();
    expect(dismissOf(buildNpcProseVocabulary(s.combat, s.combatant, 3, s.deps))).toHaveLength(0);
  });

  it("executing it re-checks the room: refused (form kept) when blocked, and with room it ends the form and restores 2 by 2", async () => {
    const s = await inCloud();
    s.deps.originalFootprintFree = vi.fn(() => false);
    const candidate = { itemId: "cg1", entryKey: s.entry.key, mode: "dismiss" };
    expect(await executeNpcProseCandidate(s.combat, s.combatant, candidate, s.deps)).toEqual({ performed: false });
    expect(currentForm(s.actor)).toMatchObject({ slug: "cloud-of-giggles" });
    expect(s.doc.update).not.toHaveBeenCalled();
    s.deps.originalFootprintFree = vi.fn(() => true);
    expect(await executeNpcProseCandidate(s.combat, s.combatant, candidate, s.deps)).toMatchObject({ performed: true });
    expect(currentForm(s.actor)).toBeNull();
    expect(s.doc.update).toHaveBeenCalledWith({ width: 2, height: 2 });
  });

  it("a form without shareSpaces (Sand Form) is offered and executed as before, without asking", async () => {
    const sand = table.find((e) => e.key === "sand-form|mummy-prophet-of-set");
    const s = setup();
    const SAND = "<p><strong>Frequency</strong> once per day</p><hr /><p><strong>Effect</strong> The prophet loses their coherent from and becomes an animated pile of sand. While in this form, the prophet gains resistance 10 to physical damage and is immune to precision damage. They can't cast spells, activate items, or use actions that have the attack or manipulate trait. They gain a fly Speed of 40 feet and can slip through tiny cracks. This lasts for 5 minutes, and the prophet can Dismiss the effect.</p>";
    s.deps.actorActionItems = () => [{ ...realItem(41, SAND, { value: 1, max: 1, per: "day" }), id: "sf1", name: "Sand Form" }];
    await executeNpcProseCandidate(s.combat, s.combatant, { itemId: "sf1", entryKey: sand.key, mode: "on" }, s.deps);
    s.deps.originalFootprintFree = vi.fn(() => false);
    expect(dismissOf(buildNpcProseVocabulary(s.combat, s.combatant, 3, s.deps))).toHaveLength(1);
    expect(await executeNpcProseCandidate(s.combat, s.combatant, { itemId: "sf1", entryKey: sand.key, mode: "dismiss" }, s.deps)).toMatchObject({ performed: true });
    expect(s.deps.originalFootprintFree).not.toHaveBeenCalled();
  });
});

describe("originalFootprintFree (#1972)", () => {
  const G = 100;
  const tk = (gx, gy, size = 1) => ({ x: gx * G, y: gy * G, width: size, height: size });
  /** The cloud: a 3 by 3 token at (5,5) whose record remembers a 2 by 2 original. `others` are [id, gx, gy, {defeated}]. */
  function world({ others = [], walls = [], cover = [], original = { gw: 2, gh: 2 } } = {}) {
    const store = { form: { slug: "cloud-of-giggles", entryKey: "k", effectUuid: "Actor.d.Item.fx1", dismissCost: 1, restricts: [], shareSpaces: true, ...(original ? { originalFootprint: original } : {}) } };
    const actor = { id: "d", uuid: "Actor.d", items: Object.assign([], { get: (id) => (id === "fx1" ? { id } : undefined) }), getFlag: (_n, k) => store[k], unsetFlag: vi.fn() };
    const dragon = { id: "dragon", isDefeated: false, actor, token: tk(5, 5, 3) };
    const rest = others.map(([id, gx, gy, o = {}]) => ({ id, isDefeated: !!o.defeated, actor: { id }, token: tk(gx, gy) }));
    const combat = {
      id: "o1", round: 1, turn: 0, combatants: [dragon, ...rest],
      scene: {
        grid: { size: G }, width: 20 * G, height: 20 * G,
        walls: { contents: walls.map(([x1, y1, x2, y2]) => ({ c: [x1 * G, y1 * G, x2 * G, y2 * G], move: 20, door: 0, ds: 0 })) },
        tokens: cover.map(([gx, gy]) => ({ ...tk(gx, gy), getFlag: (_m, k) => (k === "coverItem" ? true : undefined), actor: { system: { attributes: { hp: { value: 5 } } } } })),
      },
    };
    return { combat, dragon };
  }
  const free = async (w) => (await import("../scripts/dungeon-combat.mjs")).originalFootprintFree(w.combat, w.dragon);
  beforeEach(() => {
    globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } };
  });

  it("is true with nobody else around", async () => {
    expect(await free(world())).toBe(true);
  });

  it("a creature inside the original 2 by 2 (at the cloud's top-left) blocks it; one in the cloud's other squares does not", async () => {
    expect(await free(world({ others: [["a", 6, 6]] }))).toBe(false);
    expect(await free(world({ others: [["a", 5, 5]] }))).toBe(false);
    expect(await free(world({ others: [["a", 7, 7]] }))).toBe(true); // the 3x3's far corner, outside the 2x2
    expect(await free(world({ others: [["a", 7, 5], ["b", 5, 7]] }))).toBe(true);
  });

  it("a defeated creature does not block it, and a creature that moves away unblocks it", async () => {
    expect(await free(world({ others: [["dead", 6, 6, { defeated: true }]] }))).toBe(true);
    const w = world({ others: [["a", 6, 6]] });
    expect(await free(w)).toBe(false);
    w.combat.combatants[1].token.x = 12 * G;
    expect(await free(w)).toBe(true);
  });

  it("a wall across the original footprint blocks it; a wall on its outer edge or in the cloud's far squares does not", async () => {
    expect(await free(world({ walls: [[6, 5, 6, 7]] }))).toBe(false); // between its two columns
    expect(await free(world({ walls: [[5, 6, 7, 6]] }))).toBe(false); // between its two rows
    expect(await free(world({ walls: [[7, 5, 7, 8]] }))).toBe(true); // on its outer edge, inside the cloud's third column
    expect(await free(world({ walls: [[7, 6, 8, 6]] }))).toBe(true); // in the far squares only
  });

  it("a living cover item in the footprint blocks it", async () => {
    expect(await free(world({ cover: [[6, 5]] }))).toBe(false);
    expect(await free(world({ cover: [[7, 7]] }))).toBe(true);
  });

  it("a record without a footprint (an older one) reads as free: nothing to check", async () => {
    expect(await free(world({ original: null, others: [["a", 6, 6]] }))).toBe(true);
  });

  it("works through a Token placeable (token.document) too", async () => {
    const w = world({ others: [["a", 6, 6]] });
    w.dragon.token = { id: "t", document: w.dragon.token };
    expect(await free(w)).toBe(false);
  });
});

describe("the prose deps carry the room check (#1972)", () => {
  it("proseDeps() hands originalFootprintFree to the vocabulary and the executor", () => {
    const src = readFileSync(new URL("../scripts/combat-leaves-4.mjs", import.meta.url), "utf8"); // #2388: proseDeps moved to combat-leaves-4.mjs
    const body = src.slice(src.indexOf("async function proseDeps() {"), src.indexOf("async function proseDeps() {") + 4000);
    expect(body).toMatch(/\n\s+originalFootprintFree,\n/);
  });
});
