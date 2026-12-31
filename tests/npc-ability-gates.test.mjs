import { describe, it, expect, beforeEach, beforeAll, afterAll, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { explainCombatantAbilityGates, explainNpcAbilityGates } from "../scripts/npc-ability-gates.mjs";
import { loadOwnOfferTables } from "../scripts/npc-own-offer-families.mjs";
import { getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { validateSaveOverridesTable, setSaveOverridesTable } from "../scripts/npc-save-overrides-table.mjs";
import { validateDiveTable, setDiveTable } from "../scripts/npc-powerful-dive.mjs";
import { checkPf2eDataDir, requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon, G } from "./helpers/feat-execution-fixture.mjs";

// #2970: the read-only gate printout for an NPC's abilities. Each case names the gate that rejects the ability; the
// consistency block pins `offered` to what getPendingAgentTurn's real vocabularies hold for the same board.
const readJson = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const { entries: SAVE_TABLE } = validateSaveOverridesTable(readJson("data/npc-save-overrides.json"));
const { entries: DIVE_TABLE } = validateDiveTable(readJson("data/npc-powerful-dive.json"));
const data = checkPf2eDataDir();

const EMANATION = '<p>Creatures within @Template[emanation|distance:50]{50 feet} must attempt a @Check[will|dc:27] save.</p><hr /><p><strong>Critical Success</strong> The creature is unaffected.</p><p><strong>Success</strong> The creature is unaffected.</p><p><strong>Failure</strong> The creature is frightened 1.</p><p><strong>Critical Failure</strong> The creature is frightened 2.</p>';
const TOUCH = '<p>The vanth touches a creature, which must attempt a @Check[will|dc:25] save.</p><hr /><p><strong>Critical Success</strong> The target is unaffected.</p><p><strong>Success</strong> The target is unaffected.</p><p><strong>Failure</strong> The target is stupefied 1 for 1 minute.</p><p><strong>Critical Failure</strong> As failure.</p>';

function actionItem({ id, name, description, cost = 2, frequency = null, traits = [], type = "action" }) {
  return { id, name, slug: null, type, system: { actionType: { value: "action" }, actions: { value: cost }, traits: { value: traits }, frequency, description: { value: description } } };
}
/** A compendium item as the live actor carries it: id, and the derived `frequency.value` (live shape, checked read-only). */
function packItem(rel, name, { live = true } = {}) {
  const actor = JSON.parse(readFileSync(`${data.packsDir}/${rel}`, "utf8"));
  const raw = structuredClone(actor.items.find((i) => i.name === name));
  const item = { id: `i-${raw._id}`, name: raw.name, slug: raw.system.slug ?? null, type: raw.type, system: raw.system };
  if (live && item.system.frequency && item.system.frequency.value === undefined) item.system.frequency = { ...item.system.frequency, value: item.system.frequency.max };
  return item;
}

function board({ items, allies = [], foes = [{ id: "pc1", gx: 2, gy: 0 }], elevation = 0, foeElevation = 0, viewed = "s", actionsRemaining = 3, speeds = null, size = null } = {}) {
  const claw = makeStrike(makeWeapon({ id: "claw-w", slug: "claw" }));
  const me = makeCombatant({ id: "me", gx: 0, gy: 0, disposition: -1, action: items.filter((i) => i.type === "action"), actions: [claw] });
  me.actor.items = items;
  me.actor.itemTypes.feat = items.filter((i) => i.type === "feat");
  me.token.elevation = elevation;
  if (speeds) Object.assign(me.actor.system.movement.speeds, speeds);
  if (size) me.actor.system.traits.size.value = size;
  const others = foes.map((f) => {
    const c = makeCombatant({ id: f.id, gx: f.gx, gy: f.gy, disposition: 1, type: "character" });
    c.token.elevation = f.elevation ?? foeElevation;
    c.actor.conditions = [];
    c.actor.isImmuneTo = f.immune ? vi.fn(() => true) : vi.fn(() => false);
    return c;
  });
  for (const a of allies) {
    const c = makeCombatant({ id: a.id, gx: a.gx, gy: a.gy, disposition: -1 });
    c.actor.conditions = [];
    c.actor.isImmuneTo = vi.fn(() => false);
    if (a.name) { c.name = a.name; c.actor.name = a.name; }
    others.push(c);
  }
  const combat = makeCombat(me, others, { picks: null, actionsRemaining, width: 24 });
  combat.combatants = Object.assign([me, ...others], { get: (id) => [me, ...others].find((c) => c.id === id) });
  combat.scene.createEmbeddedDocuments = vi.fn(async (_t, d) => d.map((x, i) => ({ id: `t${i}`, ...x })));
  combat.scene.deleteEmbeddedDocuments = vi.fn(async () => {});
  combat.scene.tokens = [];
  combat.turns = combat.combatants;
  globalThis.game.scenes = { viewed: { id: viewed } };
  globalThis.game.combat = combat;
  globalThis.canvas = { templates: { get: (id) => { const i = Number(id.slice(1)); const r = combat.scene.createEmbeddedDocuments.mock.calls.flatMap((c) => c[1])[i]; return { shape: { contains: (dx, dy) => Math.hypot(dx, dy) <= (r.distance / 5) * G - 1 } }; } } };
  return { combat, me, others };
}
const explain = async (b, opts) => explainCombatantAbilityGates(b.combat, b.me, opts);
const find = (res, name, vocabulary) => {
  const r = res.find((x) => x.ability === name && (!vocabulary || x.vocabulary === vocabulary));
  expect(r, `a printout row for ${name}`).toBeTruthy();
  return r;
};
const gateOf = (r, prefix) => r.reasons.filter((x) => x.startsWith(`${prefix}:`));

beforeEach(() => {
  installGlobals();
  setSaveOverridesTable(SAVE_TABLE);
  setDiveTable(DIVE_TABLE);
});
afterEach(() => {
  setSaveOverridesTable([]);
  setDiveTable(null);
  vi.restoreAllMocks();
});

describe("save abilities: one rejecting gate each, and the reason names it", () => {
  it("offered: an emanation with an opponent inside it has no reasons", async () => {
    const b = board({ items: [actionItem({ id: "i1", name: "Terrifying Display", description: EMANATION })] });
    const r = find(await explain(b), "Terrifying Display");
    expect(r).toMatchObject({ offered: true, reasons: [], vocabulary: "npcAbility", itemId: "i1" });
  });
  it("range: a touch ability with the opponent four squares away", async () => {
    const b = board({ items: [actionItem({ id: "i3", name: "Vanth's Curse", description: TOUCH })], foes: [{ id: "pc1", gx: 4, gy: 0 }] });
    const r = find(await explain(b), "Vanth's Curse");
    expect(r.offered).toBe(false);
    expect(r.reasons[0]).toMatch(/^range: /);
    expect(r.reasons[0]).toMatch(/4 squares/);
  });
  it("sight: an adjacent opponent behind a solid wall is in range but not in sight", async () => {
    const b = board({ items: [actionItem({ id: "i3", name: "Vanth's Curse", description: TOUCH })], foes: [{ id: "pc1", gx: 1, gy: 0 }] });
    b.combat.scene.walls = { contents: [{ move: 20, door: 0, ds: 0, c: [G, 0, G, G] }] };
    const r = find(await explain(b), "Vanth's Curse");
    expect(r.offered).toBe(false);
    expect(r.reasons[0]).toMatch(/^sight: /);
  });
  it("count: an emanation that reaches no opponent names the count gate", async () => {
    const b = board({ items: [actionItem({ id: "i1", name: "Terrifying Display", description: EMANATION })], foes: [{ id: "pc1", gx: 14, gy: 0 }] });
    const r = find(await explain(b), "Terrifying Display");
    expect(r.offered).toBe(false);
    expect(r.reasons[0]).toMatch(/^count: /);
  });
  it("count (added late, #4256): a Large (2x2) opponent with one square inside the 50 ft emanation is caught, as the real placer catches it", async () => {
    const b = board({ items: [actionItem({ id: "i1", name: "Terrifying Display", description: EMANATION })], foes: [{ id: "pc1", gx: 10, gy: 0 }] });
    b.others[0].token.width = 2; b.others[0].token.height = 2; // squares at 10-11: the nearest square centre is exactly 10 squares (50 ft) from the user; the token middle is 11
    expect(find(await explain(b), "Terrifying Display")).toMatchObject({ offered: true, reasons: [] });
    const medium = board({ items: [actionItem({ id: "i1", name: "Terrifying Display", description: EMANATION })], foes: [{ id: "pc1", gx: 11, gy: 0 }] });
    expect(find(await explain(medium), "Terrifying Display").reasons[0]).toMatch(/^count: /); // a Medium one square farther is out, as before
  });
  it("cone: a cone's template is not evaluated read-only, so offered is null with a cone reason (and the real path holds nothing either)", async () => {
    const CONE = '<p>The creature breathes a @Template[cone|distance:30]{30-foot cone}. Each creature in the area must attempt a @Check[reflex|dc:20] save.</p><hr /><p><strong>Critical Success</strong> The creature is unaffected.</p><p><strong>Success</strong> The creature is unaffected.</p><p><strong>Failure</strong> The creature is frightened 1.</p><p><strong>Critical Failure</strong> The creature is frightened 2.</p>';
    const b = board({ items: [actionItem({ id: "i7", name: "Fearsome Roar", description: CONE })] });
    const r = find(await explain(b), "Fearsome Roar");
    expect(r.offered).toBeNull();
    expect(r.reasons[0]).toMatch(/^cone: /);
    expect(b.combat.scene.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("cost: a 2-action ability with one action left", async () => {
    const b = board({ items: [actionItem({ id: "i1", name: "Terrifying Display", description: EMANATION })], actionsRemaining: 1 });
    const r = find(await explain(b), "Terrifying Display");
    expect(r.offered).toBe(false);
    expect(r.reasons[0]).toMatch(/^cost: costs 2, 1 action\(s\) left/);
  });
  it("immune: every opponent immune to the ability's traits", async () => {
    const b = board({ items: [actionItem({ id: "i1", name: "Terrifying Display", description: EMANATION, traits: ["mental"] })], foes: [{ id: "pc1", gx: 2, gy: 0, immune: true }] });
    const r = find(await explain(b), "Terrifying Display");
    expect(r.offered).toBe(false);
    expect(gateOf(r, "immune")[0]).toMatch(/pc1/);
    expect(gateOf(r, "count")).toHaveLength(1); // every other failing gate is listed too
  });
  it("frequency: no uses left (live shape value 0); recharge: still cooling down", async () => {
    const spent = board({ items: [actionItem({ id: "i3", name: "Vanth's Curse", description: TOUCH, frequency: { value: 0, max: 3, per: "day" } })], foes: [{ id: "pc1", gx: 1, gy: 0 }] });
    expect(gateOf(find(await explain(spent), "Vanth's Curse"), "frequency")).toHaveLength(1);
    const cooling = board({ items: [actionItem({ id: "i1", name: "Terrifying Display", description: EMANATION })] });
    const flags = { abilityRecharge: { me: { "terrifying-display": { availableAtRound: 5 } } } };
    const base = cooling.combat.getFlag;
    cooling.combat.getFlag = (m, k) => (k in flags ? flags[k] : base(m, k));
    expect(gateOf(find(await explain(cooling), "Terrifying Display"), "recharge")).toHaveLength(1);
  });
  it("scene: placements are empty when the combat's scene is not the viewed scene", async () => {
    const b = board({ items: [actionItem({ id: "i1", name: "Terrifying Display", description: EMANATION })], viewed: "other" });
    const r = find(await explain(b), "Terrifying Display");
    expect(r.offered).toBe(false);
    expect(r.reasons[0]).toMatch(/^scene: .*viewed/);
    expect(gateOf(r, "count")).toEqual([]); // no placement was made, so there is no count to report
  });
  it.skipIf(data.missing)("skip-if: the real Light of Avarice is the reviewed prose entry, and the name alone is not enough", async () => {
    requirePf2eDataDir();
    const real = packItem("pathfinder-bestiary-2/nalfeshnee.json", "Light of Avarice");
    const r = find(await explain(board({ items: [real] })), "Light of Avarice");
    expect(r.offered).toBe(false);
    expect(r.reasons[0]).toMatch(/^skip-if: .*Light of Avarice/);
    const renamed = board({ items: [actionItem({ id: "i1", name: "Light of Avarice", description: EMANATION })] });
    expect(find(await explain(renamed), "Light of Avarice")).toMatchObject({ offered: true, reasons: [] });
  });
  it("skip-if: an area-move family ability is offered through the summon entries", async () => {
    const jaathoom = '<p><strong>Frequency</strong> once per round</p>\n<hr />\n<p><strong>Effect</strong> The jaathoom moves all creatures without the air trait in their turbulent skies aura 20 feet directly away, clockwise, or counterclockwise. A creature avoids being moved if it succeeds at a @Check[fortitude|dc:21] save.</p>';
    const b = board({ items: [actionItem({ id: "i9", name: "Hurricane Blast", description: jaathoom, cost: 1, traits: ["air", "arcane"], frequency: { max: 1, per: "round", value: 1 } })], foes: [{ id: "pc1", gx: 1, gy: 0 }] });
    const r = find(await explain(b), "Hurricane Blast");
    expect(r.offered).toBe(false);
    expect(r.reasons[0]).toMatch(/^skip-if: .*area-move/);
  });
  it("parse: an item that is no save ability says so and where else it may be offered", async () => {
    const b = board({ items: [actionItem({ id: "i2", name: "Bite", description: "<p>A plain Strike, no save.</p>", cost: 1 })] });
    const r = find(await explain(b), "Bite");
    expect(r.offered).toBe(false);
    expect(r.reasons[0]).toMatch(/^parse: .*not a save or movement ability/);
  });
});

describe("item kind and reviewed-table gates", () => {
  it.skipIf(data.missing)("feat-kind: the real Stunning Screech as a feat item is never read (only itemTypes.action is)", async () => {
    requirePf2eDataDir();
    const item = packItem("pathfinder-bestiary/vrock.json", "Stunning Screech");
    item.type = "feat";
    const b = board({ items: [item], foes: [{ id: "pc1", gx: 2, gy: 0 }] });
    const r = find(await explain(b), "Stunning Screech");
    expect(r.offered).toBe(false);
    expect(r.reasons[0]).toMatch(/^feat-kind: item type is "feat"/);
  });
  it.skipIf(data.missing)("table-miss: the real Stunning Screech with its text changed after review", async () => {
    requirePf2eDataDir();
    const item = packItem("pathfinder-bestiary/vrock.json", "Stunning Screech");
    item.system = { ...item.system, description: { value: `${item.system.description.value}<p>Changed.</p>` } };
    const b = board({ items: [item] });
    const r = find(await explain(b), "Stunning Screech");
    expect(r.offered).toBe(false);
    expect(r.reasons[0]).toMatch(/^table-miss: .*Stunning Screech/);
    expect(r.reasons[0]).toMatch(/14c00c9731c628/);
  });
  it.skipIf(data.missing)("table-miss: the Powerful Dive with a changed text names the dive table", async () => {
    requirePf2eDataDir();
    const item = packItem("pathfinder-monster-core/wyvern.json", "Powerful Dive");
    item.system = { ...item.system, description: { value: `${item.system.description.value}<p>Changed.</p>` } };
    const b = board({ items: [item], elevation: 10, speeds: { fly: { value: 60 } }, size: "lg", foes: [{ id: "pc1", gx: 6, gy: 0 }] });
    const r = find(await explain(b), "Powerful Dive");
    expect(r.offered).toBe(false);
    expect(r.reasons[0]).toMatch(/^table-miss: .*dive table/);
  });
});

describe("real pack items, live-shaped (frequency.value derived) and compendium-shaped (no value)", () => {
  const SCREECH = ["pathfinder-bestiary/vrock.json", "Stunning Screech"];
  const MANE = ["pathfinder-monster-core-2/grisantian-lion.json", "Blinding Mane"];
  it.skipIf(data.missing).each([SCREECH, MANE])("%s %s is offered with an opponent two squares away", async (rel, name) => {
    requirePf2eDataDir();
    const b = board({ items: [packItem(rel, name)] });
    expect(find(await explain(b), name)).toMatchObject({ offered: true, reasons: [] });
  });
  it.skipIf(data.missing).each([SCREECH, MANE])("%s %s: the compendium shape has no frequency.value, which the offer reads as spent", async (rel, name) => {
    requirePf2eDataDir();
    const b = board({ items: [packItem(rel, name, { live: false })] });
    const r = find(await explain(b), name);
    expect(r.offered).toBe(false);
    expect(gateOf(r, "frequency")).toHaveLength(1);
  });
  it.skipIf(data.missing)("Stunning Screech: the burst has no centre when no opponent is within its 30 ft or in sight", async () => {
    requirePf2eDataDir();
    const b = board({ items: [packItem(...SCREECH)], foes: [{ id: "pc1", gx: 9, gy: 0 }] });
    const r = find(await explain(b), "Stunning Screech");
    expect(r.offered).toBe(false);
    expect(r.reasons[0]).toMatch(/^range: .*9 squares/);
  });
  it.skipIf(data.missing)("Stunning Screech with the combat scene not viewed names the scene gate", async () => {
    requirePf2eDataDir();
    const b = board({ items: [packItem(...SCREECH)], viewed: "elsewhere" });
    expect(gateOf(find(await explain(b), "Stunning Screech"), "scene")).toHaveLength(1);
  });
  it.skipIf(data.missing)("trait collections as a Set (live) or an Array (compendium) read the same", async () => {
    requirePf2eDataDir();
    const a = packItem(...MANE);
    const s = packItem(...MANE);
    s.system = { ...s.system, traits: { ...s.system.traits, value: new Set(s.system.traits.value) } };
    const ra = find(await explain(board({ items: [a] })), "Blinding Mane");
    const rs = find(await explain(board({ items: [s] })), "Blinding Mane");
    expect(rs).toEqual(ra);
  });
  it.skipIf(data.missing)("elevation: Shape Ice is for creatures standing atop it, so an airborne opponent does not count", async () => {
    requirePf2eDataDir();
    const item = packItem("pathfinder-bestiary/white-dragon-adult.json", "Shape Ice");
    const grounded = find(await explain(board({ items: [item], foes: [{ id: "pc1", gx: 1, gy: 0 }] })), "Shape Ice");
    expect(grounded.offered).toBe(true);
    const flying = find(await explain(board({ items: [item], foes: [{ id: "pc1", gx: 1, gy: 0, elevation: 10 }] })), "Shape Ice");
    expect(flying.offered).toBe(false);
    expect(gateOf(flying, "elevation")).toHaveLength(1);
  });
});

describe("Powerful Dive (a movement vocabulary entry, not a save ability)", () => {
  const WYVERN = ["pathfinder-monster-core/wyvern.json", "Powerful Dive"];
  const dive = (b) => b;
  it.skipIf(data.missing)("offered from 10 ft up against an opponent far enough away", async () => {
    requirePf2eDataDir();
    const b = board({ items: [packItem(...WYVERN)], elevation: 10, speeds: { fly: { value: 60 } }, size: "lg", foes: [{ id: "pc1", gx: 6, gy: 0 }] });
    expect(find(await explain(dive(b)), "Powerful Dive", "npcMove")).toMatchObject({ offered: true, reasons: [] });
  });
  it.skipIf(data.missing)("dive-path: an opponent two squares away leaves no 20 ft forward to fly (hypothesis for #2397)", async () => {
    requirePf2eDataDir();
    const b = board({ items: [packItem(...WYVERN)], elevation: 10, speeds: { fly: { value: 60 } }, size: "lg", foes: [{ id: "pc1", gx: 2, gy: 0 }] });
    const r = find(await explain(b), "Powerful Dive", "npcMove");
    expect(r.offered).toBe(false);
    expect(gateOf(r, "dive-path")[0]).toMatch(/approach vs pc1.*at least 20 ft.*2 squares away/);
  });
  it.skipIf(data.missing)("elevation: from the ground there is nothing to descend", async () => {
    requirePf2eDataDir();
    const b = board({ items: [packItem(...WYVERN)], elevation: 0, speeds: { fly: { value: 60 } }, size: "lg", foes: [{ id: "pc1", gx: 6, gy: 0 }] });
    const r = find(await explain(b), "Powerful Dive", "npcMove");
    expect(r.offered).toBe(false);
    expect(gateOf(r, "elevation")[0]).toMatch(/carrier 0 ft.*target 0 ft.*descend at least 10/);
  });
  it.skipIf(data.missing)("cost: a 2-action dive with one action left", async () => {
    requirePf2eDataDir();
    const b = board({ items: [packItem(...WYVERN)], elevation: 10, speeds: { fly: { value: 60 } }, size: "lg", actionsRemaining: 1, foes: [{ id: "pc1", gx: 6, gy: 0 }] });
    expect(find(await explain(b), "Powerful Dive", "npcMove").reasons[0]).toMatch(/^cost: /);
  });
});

describe("#2448: Light Pulse (not offered live) beside Torturous Buzz and Mesmerizing Melody (offered)", () => {
  const LIGHT = ["pathfinder-bestiary-2/moonflower.json", "Light Pulse"];
  const BUZZ = ["pathfinder-bestiary-3/hellwasp-swarm.json", "Torturous Buzz"];
  const MELODY = ["fists-of-the-ruby-phoenix-bestiary/book-2-ready-fight/melodic-squall.json", "Mesmerizing Melody"];
  it.skipIf(data.missing).each([LIGHT, BUZZ, MELODY])("%s %s is offered with an opponent two squares away", async (rel, name) => {
    requirePf2eDataDir();
    expect(find(await explain(board({ items: [packItem(rel, name)] })), name)).toMatchObject({ offered: true, reasons: [] });
  });
  it.skipIf(data.missing)("Light Pulse recharge: a spent recharge (the 1d4-round lockout) names the recharge gate; Buzz has none", async () => {
    requirePf2eDataDir();
    const flags = (slug) => ({ abilityRecharge: { me: { [slug]: { availableAtRound: 5 } } } });
    for (const [pack, slug, expected] of [[LIGHT, "light-pulse", 1], [BUZZ, "torturous-buzz", 1]]) {
      const b = board({ items: [packItem(...pack)] });
      const base = b.combat.getFlag;
      b.combat.getFlag = (m, k) => (k in flags(slug) ? flags(slug)[k] : base(m, k));
      expect(gateOf(find(await explain(b), pack[1]), "recharge")).toHaveLength(expected);
    }
  });
  it.skipIf(data.missing)("Light Pulse: an opponent that is itself a moonflower is outside its stated targets (the 50 ft emanation then catches nobody else)", async () => {
    requirePf2eDataDir();
    const b = board({ items: [packItem(...LIGHT)] });
    b.others[0].name = "Moonflower";
    b.others[0].actor.name = "Moonflower";
    const r = find(await explain(b), "Light Pulse");
    expect(r.offered).toBe(false);
    expect(gateOf(r, "immune")[0]).toMatch(/outside the ability's stated targets/);
  });
  it.skipIf(data.missing)("Light Pulse: a non-moonflower ally inside the 50 ft emanation blocks it (allies), while the same ally outside the 20 ft Torturous Buzz does not", async () => {
    requirePf2eDataDir();
    const ally = [{ id: "ally", gx: 6, gy: 0, name: "Goblin" }];
    const pulse = find(await explain(board({ items: [packItem(...LIGHT)], allies: ally })), "Light Pulse");
    expect(pulse.offered).toBe(false);
    expect(pulse.reasons[0]).toMatch(/^allies: /);
    expect(find(await explain(board({ items: [packItem(...BUZZ)], allies: ally })), "Torturous Buzz").offered).toBe(true);
    const sisters = [{ id: "ally", gx: 6, gy: 0, name: "Moonflower" }];
    expect(find(await explain(board({ items: [packItem(...LIGHT)], allies: sisters })), "Light Pulse").offered).toBe(true);
  });
  it.skipIf(data.missing)("Light Pulse at 50 ft: an opponent 9 squares away is inside the emanation, 11 squares is not (count)", async () => {
    requirePf2eDataDir();
    expect(find(await explain(board({ items: [packItem(...LIGHT)], foes: [{ id: "pc1", gx: 9, gy: 0 }] })), "Light Pulse").offered).toBe(true);
    const far = find(await explain(board({ items: [packItem(...LIGHT)], foes: [{ id: "pc1", gx: 11, gy: 0 }] })), "Light Pulse");
    expect(gateOf(far, "count")).toHaveLength(1);
  });
});

describe("offered equals what getPendingAgentTurn's real vocabularies hold", () => {
  const cases = () => {
    const out = [];
    if (data.missing) return out;
    requirePf2eDataDir();
    const wy = () => packItem("pathfinder-monster-core/wyvern.json", "Powerful Dive");
    out.push(["emanation in range", () => board({ items: [actionItem({ id: "i1", name: "Terrifying Display", description: EMANATION })] })]);
    out.push(["emanation out of range", () => board({ items: [actionItem({ id: "i1", name: "Terrifying Display", description: EMANATION })], foes: [{ id: "pc1", gx: 14, gy: 0 }] })]);
    out.push(["touch adjacent", () => board({ items: [actionItem({ id: "i3", name: "Vanth's Curse", description: TOUCH })], foes: [{ id: "pc1", gx: 1, gy: 0 }] })]);
    out.push(["touch far", () => board({ items: [actionItem({ id: "i3", name: "Vanth's Curse", description: TOUCH })], foes: [{ id: "pc1", gx: 4, gy: 0 }] })]);
    out.push(["screech", () => board({ items: [packItem("pathfinder-bestiary/vrock.json", "Stunning Screech")] })]);
    out.push(["screech, scene not viewed", () => board({ items: [packItem("pathfinder-bestiary/vrock.json", "Stunning Screech")], viewed: "elsewhere" })]);
    out.push(["mane", () => board({ items: [packItem("pathfinder-monster-core-2/grisantian-lion.json", "Blinding Mane")] })]);
    out.push(["dive far", () => board({ items: [wy()], elevation: 10, speeds: { fly: { value: 60 } }, size: "lg", foes: [{ id: "pc1", gx: 6, gy: 0 }] })]);
    out.push(["dive near", () => board({ items: [wy()], elevation: 10, speeds: { fly: { value: 60 } }, size: "lg", foes: [{ id: "pc1", gx: 2, gy: 0 }] })]);
    out.push(["dive on the ground", () => board({ items: [wy()], elevation: 0, speeds: { fly: { value: 60 } }, size: "lg", foes: [{ id: "pc1", gx: 6, gy: 0 }] })]);
    out.push(["one action left", () => board({ items: [actionItem({ id: "i1", name: "Terrifying Display", description: EMANATION })], actionsRemaining: 1 })]);
    return out;
  };
  it.skipIf(data.missing)("every case agrees, ability by ability", async () => {
    for (const [label, make] of cases()) {
      const b = make();
      const pending = await getPendingAgentTurn(b.combat);
      const heldNames = new Set([...pending.npcAbilityVocabulary, ...pending.npcMoveVocabulary].map((e) => `${e.type}:${e.name}`));
      const res = await explain(b);
      expect(res.length, label).toBeGreaterThan(0);
      for (const r of res) {
        if (r.vocabulary !== "npcAbility" && r.vocabulary !== "npcMove") continue;
        const real = heldNames.has(`${r.vocabulary}:${r.ability}`);
        expect([label, r.ability, r.offered]).toEqual([label, r.ability, real]);
        if (!r.offered) expect(r.reasons.length, `${label}: ${r.ability}`).toBeGreaterThan(0);
        expect(r.reasons.filter((x) => x.startsWith("unexplained:")), `${label}: ${r.ability}`).toEqual([]);
      }
    }
  });
});

describe("read-only", () => {
  it.skipIf(data.missing)("calls no write, roll, chat, flag or condition method, and creates no template", async () => {
    requirePf2eDataDir();
    const b = board({ items: [packItem("pathfinder-bestiary/vrock.json", "Stunning Screech"), packItem("pathfinder-monster-core/wyvern.json", "Powerful Dive")], elevation: 10, speeds: { fly: { value: 60 } }, size: "lg", foes: [{ id: "pc1", gx: 2, gy: 0 }, { id: "pc2", gx: 7, gy: 1 }] });
    const spies = [
      vi.spyOn(b.combat, "setFlag"),
      b.combat.scene.createEmbeddedDocuments,
      b.combat.scene.deleteEmbeddedDocuments,
      globalThis.ChatMessage.create,
      globalThis.game.user.update,
    ];
    for (const c of b.combat.combatants) {
      c.actor.update = vi.fn();
      c.token.update = vi.fn();
      c.update = vi.fn();
      c.setFlag = vi.fn();
      c.unsetFlag = vi.fn();
      spies.push(c.actor.update, c.token.update, c.update, c.setFlag, c.unsetFlag, c.actor.createEmbeddedDocuments, c.actor.deleteEmbeddedDocuments, c.actor.increaseCondition, c.actor.decreaseCondition, c.actor.applyDamage);
    }
    const res = await explain(b);
    expect(res.map((r) => r.ability).sort()).toEqual(["Powerful Dive", "Stunning Screech"]);
    for (const s of spies) expect(s).not.toHaveBeenCalled();
  });
});

describe("explainNpcAbilityGates (the api entry)", () => {
  it("is registered on the module's api object", () => {
    const text = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(text).toMatch(/import \{ explainNpcAbilityGates \} from "\.\/npc-ability-gates\.mjs"/);
    expect(text).toMatch(/explainNpcAbilityGates: \(opts\) => explainNpcAbilityGates\(opts\),/);
  });
  it("resolves the combatant by actor name or id and returns plain JSON", async () => {
    const b = board({ items: [actionItem({ id: "i1", name: "Terrifying Display", description: EMANATION })] });
    globalThis.game.combats = { get: (id) => (id === "combat-1" ? b.combat : null), contents: [b.combat], has: () => true };
    const byName = await explainNpcAbilityGates({ actorName: "me" });
    expect(byName.combatant).toMatchObject({ id: "me", name: "me" });
    expect(byName.abilities.find((a) => a.ability === "Terrifying Display").offered).toBe(true);
    expect(JSON.parse(JSON.stringify(byName))).toEqual(byName);
    const byId = await explainNpcAbilityGates({ combatantId: "me" });
    expect(byId.abilities).toEqual(byName.abilities);
  });
  it("says which input failed instead of throwing", async () => {
    const b = board({ items: [actionItem({ id: "i1", name: "Terrifying Display", description: EMANATION })] });
    globalThis.game.combats = { get: () => b.combat, contents: [b.combat], has: () => true };
    expect(await explainNpcAbilityGates({ actorName: "nobody" })).toMatchObject({ error: expect.stringMatching(/no combatant/i) });
    globalThis.game.combat = null;
    globalThis.game.combats = { get: () => null, contents: [], has: () => false };
    expect(await explainNpcAbilityGates({})).toMatchObject({ error: expect.stringMatching(/no combat/i) });
  });
});

describe("actionsRemaining what-if (#4472)", () => {
  const withBoard = (actionsRemaining = 3) => {
    const b = board({ items: [actionItem({ id: "i1", name: "Terrifying Display", description: EMANATION })], actionsRemaining });
    globalThis.game.combats = { get: () => b.combat, contents: [b.combat], has: () => true };
    return b;
  };
  const row = (res) => res.abilities.find((a) => a.ability === "Terrifying Display");
  it("a 2-action ability is offered at 3 and 2 actions and refused with a cost reason at 1 and 0 (0 counts as passed), on a board whose real turn state is 3", async () => {
    withBoard(3);
    const out = {};
    for (const n of [3, 2, 1, 0]) out[n] = await explainNpcAbilityGates({ combatantId: "me", actionsRemaining: n });
    expect([3, 2, 1, 0].map((n) => row(out[n]).offered)).toEqual([true, true, false, false]);
    expect(row(out[1]).reasons[0]).toMatch(/^cost: costs 2, 1 action\(s\) left/);
    expect(row(out[0]).reasons[0]).toMatch(/^cost: costs 2, 0 action\(s\) left/);
    expect([3, 2, 1, 0].map((n) => out[n].actionsRemaining)).toEqual([3, 2, 1, 0]);
  });
  it.each([-1, 4, 1.5, "2", null, NaN])("a bad value %s returns an error naming actionsRemaining and runs nothing", async (bad) => {
    const b = withBoard(3);
    const turnSpy = vi.spyOn(b.combat, "getFlag");
    const res = await explainNpcAbilityGates({ combatantId: "me", actionsRemaining: bad });
    expect(res).toEqual({ error: expect.stringMatching(/actionsRemaining/) });
    expect(turnSpy).not.toHaveBeenCalled();
  });
  it("a bad value on a missing combat returns the value error first", async () => {
    globalThis.game.combat = null;
    globalThis.game.combats = { get: () => null, contents: [], has: () => false };
    expect(await explainNpcAbilityGates({ actionsRemaining: 9 })).toEqual({ error: expect.stringMatching(/actionsRemaining/) });
  });
  it("omitted: the result is the turn state's value and equals a call that passes the same number", async () => {
    withBoard(1);
    const plain = await explainNpcAbilityGates({ combatantId: "me" });
    const same = await explainNpcAbilityGates({ combatantId: "me", actionsRemaining: 1 });
    expect(plain.actionsRemaining).toBe(1);
    expect(same).toEqual(plain);
    expect(row(plain).reasons[0]).toMatch(/^cost: costs 2, 1 action\(s\) left/);
  });
  it("is a what-if only: the real turn state stays at 3 and nothing is written", async () => {
    const b = withBoard(3);
    const spies = [];
    for (const c of b.combat.combatants) for (const k of ["update", "setFlag", "unsetFlag"]) { c[k] = vi.fn(); spies.push(c[k]); }
    b.combat.setFlag = vi.fn(); b.combat.update = vi.fn(); spies.push(b.combat.setFlag, b.combat.update);
    globalThis.ChatMessage = { create: vi.fn() }; spies.push(globalThis.ChatMessage.create);
    const res = await explainNpcAbilityGates({ combatantId: "me", actionsRemaining: 1 });
    expect(res.actionsRemaining).toBe(1);
    expect((await explainNpcAbilityGates({ combatantId: "me" })).actionsRemaining).toBe(3);
    for (const s of spies) expect(s).not.toHaveBeenCalled();
    expect(JSON.parse(JSON.stringify(res))).toEqual(res);
  });
});

describe("#4520: an ability with its own offer path is named, not judged", () => {
  beforeAll(async () => {
    vi.stubGlobal("fetch", async (url) => ({ ok: true, json: async () => readJson(String(url).replace(/^modules\/pf2e-dungeon-crawl\//, "")) }));
    await loadOwnOfferTables();
  });
  afterAll(() => vi.unstubAllGlobals());
  const REAL = [
    ["lost-omens-bestiary/draconic-codex/vizier/vizier-dragon-young-spellcaster.json", "Word of Advice", "wordOfAdvice"],
    ["pathfinder-bestiary-3/japalisura.json", "False Foe", "falseFoe"],
    ["pathfinder-monster-core-2/obcisidaemon.json", "Consume Soul", "consumeSoul"],
  ];
  it.skipIf(data.missing).each(REAL)("%s: %s prints offered null, own-offer family %s, and no parse: reason", async (rel, name, family) => {
    requirePf2eDataDir();
    const r = find(await explain(board({ items: [packItem(rel, name)] })), name);
    expect(r.offered).toBeNull();
    expect(r.vocabulary).toBe("ownOffer");
    expect(r.reasons.at(-1)).toMatch(new RegExp(`^own-offer: family ${family} \\(#\\d+\\): read the candidate list`));
    expect(r.reasons.some((x) => x.startsWith("parse:"))).toBe(false);
  });
  it("an ordinary save ability keeps its rows (offered true, no reasons), and a plain non-save ability still says parse:", async () => {
    const ok = find(await explain(board({ items: [actionItem({ id: "i1", name: "Terrifying Display", description: EMANATION })] })), "Terrifying Display");
    expect(ok).toMatchObject({ offered: true, reasons: [], vocabulary: "npcAbility" });
    const bite = find(await explain(board({ items: [actionItem({ id: "i2", name: "Bite", description: "<p>A plain Strike, no save.</p>", cost: 1 })] })), "Bite");
    expect(bite.offered).toBe(false);
    expect(bite.reasons[0]).toMatch(/^parse: /);
  });
  it("the api's notes point at the candidate list reader", () => {
    expect(readFileSync(new URL("../scripts/npc-ability-gates.mjs", import.meta.url), "utf8")).toContain("runCandidate(combatId, { name })");
  });
});
