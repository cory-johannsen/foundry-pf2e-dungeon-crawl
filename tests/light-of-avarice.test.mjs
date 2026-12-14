// #2353: Light of Avarice (Nalfeshnee, pf2e 8.7.2): the reviewed entry, the item choice, the Reflex saves and the glow.
// The tests drive the REAL prose pipeline (buildNpcProseVocabulary -> executeNpcProseCandidate) with the real Nalfeshnee item.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { buildNpcProseVocabulary } from "../scripts/npc-prose-abilities.mjs";
import { executeNpcProseCandidate } from "../scripts/npc-prose-execute.mjs";
import { descriptionHash, matchProseEntry, validateProseEntry, validateProseTable, PROSE_OPS } from "../scripts/npc-prose-table.mjs";
import { readLightOfAvarice, collectFlaggedItems, claimItems, readReachFeet } from "../scripts/stolen-items.mjs";
import { eligibleItems, chooseItems, castItems } from "../scripts/light-of-avarice-cast.mjs";
import { isDemon, isHolding, isGlowing, glowFlag } from "../scripts/light-of-avarice.mjs";
import { checkPf2eDataDir, requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { FakeCollection, MID, makeItem, makeActor, makeCombat, tokenFor, makeGate, loaEffects, grantedValues, readPack, useSpies } from "./helpers/light-of-avarice-world.mjs";

useSpies(vi.fn);
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const table = load("data/npc-prose-abilities.json");
const schema = load("data/schema/npc-prose-abilities.schema.json");
const ajvValidate = new Ajv({ allErrors: true, strict: false }).compile(schema);
const shipped = table.find((e) => e.key === "light-of-avarice|nalfeshnee");
const data = checkPf2eDataDir();
const NOW = 5000;
const STEP = { op: "lightOfAvarice", rangeFeet: 60, maxItems: 4, glowSeconds: 60, saveDc: 34 };

// The pf2e 8.7.2 Nalfeshnee item text, verbatim (the pack test below checks it against the real file).
const HTML = "<p><strong>Frequency</strong> once per hour</p>\n<hr />\n<p><strong>Effect</strong> Beams of unholy light shoot from the nalfeshnee toward four items within 60 feet. If someone is holding or wearing a targeted item, they can keep it from being affected with a successful @Check[reflex|dc:34] save. For 1 minute, the affected items glow in nauseating colors. Any non-demon is @UUID[Compendium.pf2e.conditionitems.Item.Sickened]{Sickened 2} and @UUID[Compendium.pf2e.conditionitems.Item.Slowed]{Slowed 1} as long as it holds, wears, or touches a glowing item.</p>\n<p>Recovering from the sickness requires a successful @Check[will|dc:29] save instead of a Fortitude save. Ending the sickness this way ends the slowed condition and makes the creature temporarily immune to Light of Avarice for 24 hours.</p>\n<p>If the creature removes or drops the item, both conditions end immediately but the creature doesn't become immune to Light of Avarice.</p>";
const liveItem = (over = {}) => ({ id: "loa1", type: "action", name: "Light of Avarice", system: { actionType: { value: "action" }, actions: { value: 2 }, traits: { value: ["divine", "light", "mental"] }, frequency: { max: 1, per: "PT1H", value: 1 }, description: { value: HTML }, ...over }, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}) });

describe("Light of Avarice entry", () => {
  it("is shipped, valid under both validators and pinned to the real Nalfeshnee text", () => {
    expect(shipped).toBeTruthy();
    expect(validateProseEntry(shipped)).toEqual([]);
    expect(ajvValidate([shipped]), JSON.stringify(ajvValidate.errors)).toBe(true);
    expect(shipped).toMatchObject({ name: "Light of Avarice", cost: 2, requirements: [], source: "pathfinder-bestiary-2" });
    expect(shipped.fixture).toEqual({ name: "Light of Avarice", cost: 2, descriptionHash: "185da1ff8a8ae6" });
    expect(shipped.steps).toEqual([STEP]);
    expect(shipped.toggleVia).toBeUndefined();
    expect(PROSE_OPS).toContain("lightOfAvarice");
    expect(validateProseTable(table).problems).toEqual([]);
  });

  it("rejects a malformed step under both validators (wrong type, extra field, non-positive number)", () => {
    const claim = table.find((e) => e.key === "claim-wealth|nalfeshnee");
    expect(validateProseEntry({ ...structuredClone(claim), steps: [STEP] })).toEqual([]); // the well-formed step is accepted
    expect(ajvValidate([{ ...structuredClone(claim), steps: [STEP] }]), JSON.stringify(ajvValidate.errors)).toBe(true);
    for (const bad of [{ ...STEP, rangeFeet: 0 }, { ...STEP, maxItems: 1.5 }, { ...STEP, glowSeconds: -1 }, { ...STEP, saveDc: "34" }, { ...STEP, extra: 1 }, { op: "lightOfAvarice" }]) {
      const entry = { ...structuredClone(claim), steps: [bad] };
      expect(validateProseEntry(entry).join(), JSON.stringify(bad)).toMatch(/lightOfAvarice|rangeFeet|maxItems|glowSeconds|saveDc|field/);
      expect(ajvValidate([entry]), JSON.stringify(bad)).toBe(false);
    }
  });

  it("states what it does not model: contact beyond a pick-up, the preference, the per-item save", () => {
    const text = shipped.limitations.join(" | ");
    expect(text).toMatch(/touch/i);
    expect(text).toMatch(/GM/);
    expect(text).toMatch(/up to four/i);
    expect(text).toMatch(/retch/i);
    expect(shipped.reviewer).toContain("nalfeshnee");
  });

  it("matches the item text and a changed text disables it", () => {
    expect(matchProseEntry(table, { type: "action", name: "Light of Avarice", system: { description: { value: HTML } } }).entry?.key).toBe("light-of-avarice|nalfeshnee");
    const r = matchProseEntry(table, { type: "action", name: "Light of Avarice", system: { description: { value: HTML.replace("four items", "five items") } } });
    expect(r.entry).toBeNull();
    expect(r.stale?.name).toBe("Light of Avarice");
  });

  it.skipIf(data.missing)("matches the real pack item (hash, cost, frequency, traits and verbatim text)", () => {
    requirePf2eDataDir();
    const real = readPack("pathfinder-bestiary-2/nalfeshnee.json").items.find((i) => i.name === "Light of Avarice");
    expect(matchProseEntry(table, real).entry?.key).toBe("light-of-avarice|nalfeshnee");
    expect(descriptionHash(real.system.description.value)).toBe("185da1ff8a8ae6");
    expect(real.system.actions.value).toBe(2);
    expect(real.system.frequency).toEqual({ max: 1, per: "PT1H" });
    expect(real.system.traits.value).toEqual(["divine", "light", "mental"]);
    expect(real.system.description.value).toBe(HTML);
  });
});

// ---- the world --------------------------------------------------------------------------------------------------
/**
 * A demon at (0,0) with the real Light of Avarice item, `held` creatures with items, and loot tokens.
 * `creatures`: [{ id, gx, disposition, traitList, traits, items: [item], hasEntry }] ; `loot`: [{ gx, gy, items, itemsMode }].
 */
function world({ creatures = [], loot = [], saves = {}, gate = null, frequencyValue = 1, round = 3 } = {}) {
  const loa = liveItem();
  loa.system.frequency.value = frequencyValue;
  const demon = makeActor({ id: "demonActor", name: "Nalfeshnee", traitList: ["demon", "fiend", "unholy"], items: [] });
  demon.itemTypes.action = [loa];
  const demonTok = tokenFor(demon, { id: "demonTok", gx: 0, gy: 0, disposition: -1 });
  const heroes = creatures.map((c) => {
    const actor = makeActor({ id: c.id, name: c.name ?? c.id, type: c.type ?? "character", traitList: c.traitList ?? ["human", "humanoid"], traits: c.traits ?? "both", items: c.items ?? [], itemsMode: c.itemsMode, hasPlayerOwner: c.hasPlayerOwner ?? false });
    return { actor, token: tokenFor(actor, { id: `tok-${c.id}`, gx: c.gx ?? 2, gy: c.gy ?? 0, disposition: c.disposition ?? 1 }), spec: c };
  });
  const lootTokens = loot.map((l, i) => {
    const actor = makeActor({ id: `loot${i}`, name: `Loot ${i}`, type: "loot", items: l.items ?? [], itemsMode: l.itemsMode });
    return tokenFor(actor, { id: `lootTok${i}`, gx: l.gx ?? 1, gy: l.gy ?? 0, disposition: 0 });
  });
  const all = [{ actor: demon, token: demonTok }, ...heroes.map((h) => ({ actor: h.actor, token: h.token }))];
  const { combat, scene, rows } = makeCombat({ tokens: [demonTok, ...heroes.map((h) => h.token), ...lootTokens], combatants: all, round });
  const outcomes = saves.outcomes ?? {};
  const rollSave = vi.fn(async (_combat, _source, target) => (target.id in outcomes ? outcomes[target.id] : (saves.default ?? "failure")));
  const deps = {
    table, actorActionItems: () => [loa], actionItemSlug: () => "light-of-avarice", isAbilityRecharged: () => true,
    worldTime: () => NOW, rollSaveWithReactions: rollSave,
  };
  return { demon, demonTok, combat, scene, rows, combatant: rows[0], loa, deps, rollSave, heroes, lootTokens, hero: heroes[0], gate };
}
const cand = { type: "npcSelf", family: "prose", itemId: "loa1", entryKey: "light-of-avarice|nalfeshnee", mode: "on", cost: 2 };
const vocab = (w, actions = 3) => buildNpcProseVocabulary(w.combat, w.combatant, actions, w.deps);
const run = (w) => executeNpcProseCandidate(w.combat, w.combatant, cand, w.deps);
const weapon = (over = {}) => makeItem({ name: "Longsword", type: "weapon", carryType: "held", handsHeld: 1, level: 0, ...over });
const flagOf = (item) => item.flags?.[MID]?.lightOfAvarice;
const holderRows = (rows, name) => rows.filter((r) => r.item.name === name);

describe("Light of Avarice offer gate", () => {
  beforeEach(() => { vi.spyOn(console, "warn").mockImplementation(() => {}); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => vi.restoreAllMocks());

  it("is offered once, for 2 actions, with an item held by an opponent within 60 feet", () => {
    const out = vocab(world({ creatures: [{ id: "hero", gx: 2, items: [weapon()] }] }));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ family: "prose", entryKey: "light-of-avarice|nalfeshnee", mode: "on", cost: 2 });
    expect(out[0].summary).toContain("Longsword");
  });

  it("is offered for an unattended item on a loot token in range", () => {
    expect(vocab(world({ loot: [{ gx: 3, items: [makeItem({ name: "Gold Ring", carryType: "dropped" })] }] }))).toHaveLength(1);
  });

  it("is not offered with nothing in range: no item, a stowed item, an item 13 squares away, or only an ally's item", () => {
    expect(vocab(world({ creatures: [{ id: "hero", gx: 12, items: [weapon()] }] }))).toHaveLength(1); // the control: the same item in range
    expect(vocab(world())).toEqual([]);
    expect(vocab(world({ creatures: [{ id: "hero", items: [makeItem({ name: "Rope", carryType: "stowed" })] }] }))).toEqual([]);
    expect(vocab(world({ creatures: [{ id: "hero", gx: 13, items: [weapon()] }] }))).toEqual([]);
    expect(vocab(world({ creatures: [{ id: "ally", gx: 2, disposition: -1, items: [weapon()] }] }))).toEqual([]);
  });

  it("measures 60 feet as 12 squares (the nearest edge), offered at 12 and not at 13", () => {
    expect(vocab(world({ creatures: [{ id: "hero", gx: 12, items: [weapon()] }] }))).toHaveLength(1);
    expect(vocab(world({ creatures: [{ id: "hero", gx: 13, items: [weapon()] }] }))).toEqual([]);
  });

  it("is not offered with the frequency used (value 0), with 1 action left, or with a changed text", () => {
    const creatures = [{ id: "hero", items: [weapon()] }];
    expect(vocab(world({ creatures }))).toHaveLength(1); // the control: the same world is offered
    expect(vocab(world({ creatures, frequencyValue: 0 }))).toEqual([]);
    expect(vocab(world({ creatures }), 1)).toEqual([]);
    const w = world({ creatures });
    w.loa.system.description.value = HTML.replace("four items", "five items");
    expect(vocab(w)).toEqual([]);
  });

  it("is not offered when every item in range already glows, and is offered again once the glow has lapsed", () => {
    const glowing = weapon({ flag: { sourceTokenId: "demonTok", expiresAtWorldTime: NOW + 30 } });
    expect(vocab(world({ creatures: [{ id: "hero", items: [glowing] }] }))).toEqual([]);
    const lapsed = weapon({ flag: { sourceTokenId: "demonTok", expiresAtWorldTime: NOW - 1 } });
    expect(vocab(world({ creatures: [{ id: "hero", items: [lapsed] }] }))).toHaveLength(1);
  });
});

describe("item rows and the choice of up to four", () => {
  it("eligibleItems reads held and worn items of opponents (the system's isHeld / isWorn), unattended loot, never the demon's own or an ally's", () => {
    const w = world({
      creatures: [
        { id: "hero", gx: 2, items: [weapon({ name: "Held Sword" }), makeItem({ name: "Worn Cloak", type: "equipment", carryType: "worn" }), makeItem({ name: "Pack Rope", carryType: "stowed" }), makeItem({ name: "Zero Hands", type: "weapon", carryType: "held", handsHeld: 0 })] },
        { id: "ally", gx: 3, disposition: -1, items: [weapon({ name: "Ally Sword" })] },
      ],
      loot: [{ gx: 4, items: [makeItem({ name: "Gold Ring", carryType: "dropped" })] }],
    });
    const rows = eligibleItems(w.combat, w.combatant, { rangeFeet: 60, now: NOW });
    expect(rows.map((r) => r.item.name).sort()).toEqual(["Gold Ring", "Held Sword", "Worn Cloak"]);
    expect(rows.find((r) => r.item.name === "Gold Ring")).toMatchObject({ kind: "unattended", holder: null, lootTokenId: "lootTok0" });
    expect(rows.find((r) => r.item.name === "Held Sword")).toMatchObject({ kind: "held", lootTokenId: null });
    expect(rows.find((r) => r.item.name === "Held Sword").holder.id).toBe(w.rows[1].id);
  });

  it("isHolding follows the system: held with at least one hand, or worn; not stowed, dropped or implanted", () => {
    expect(isHolding(makeItem({ carryType: "held", handsHeld: 2 }))).toBe(true);
    expect(isHolding(makeItem({ carryType: "held", handsHeld: 1 }))).toBe(true);
    expect(isHolding(makeItem({ carryType: "worn" }))).toBe(true);
    for (const carryType of ["stowed", "dropped", "implanted"]) expect(isHolding(makeItem({ carryType })), carryType).toBe(false);
    expect(isHolding(makeItem({ carryType: "held", handsHeld: 0 }))).toBe(false);
    expect(isHolding({ system: {} })).toBe(false);
    expect(isHolding(null)).toBe(false);
  });

  it("isDemon reads the live Set, the system Array, or both (and either one alone)", () => {
    expect(isDemon(makeActor({ traitList: ["demon"], traits: "set" }))).toBe(true);
    expect(isDemon(makeActor({ traitList: ["demon"], traits: "array" }))).toBe(true);
    expect(isDemon(makeActor({ traitList: ["demon"], traits: "both" }))).toBe(true);
    for (const traits of ["set", "array", "both"]) expect(isDemon(makeActor({ traitList: ["fiend"], traits })), traits).toBe(false);
    expect(isDemon(null)).toBe(false);
  });

  it("isGlowing is true only for a flag whose expiry is still ahead", () => {
    expect(isGlowing(makeItem({ flag: { sourceTokenId: "t", expiresAtWorldTime: NOW + 1 } }), NOW)).toBe(true);
    expect(isGlowing(makeItem({ flag: { sourceTokenId: "t", expiresAtWorldTime: NOW } }), NOW)).toBe(false);
    expect(isGlowing(makeItem({}), NOW)).toBe(false);
    expect(isGlowing(makeItem({ plain: true, flag: { sourceTokenId: "t", expiresAtWorldTime: NOW + 1 } }), NOW)).toBe(true);
  });

  const row = (name, { kind = "held", level = 0, demon = false, immune = false, holderId = "h" } = {}) => ({ item: { id: name, name, level, system: { level: { value: level } } }, kind, holder: kind === "held" ? { id: holderId, actor: makeActor({ traitList: demon ? ["demon"] : ["human"] }) } : null, holderImmune: immune, lootTokenId: kind === "held" ? null : "l" });

  it("chooseItems takes at most four", () => {
    const rows = ["a", "b", "c", "d", "e", "f"].map((n) => row(n));
    expect(chooseItems(rows, { max: 4 })).toHaveLength(4);
    expect(chooseItems(rows.slice(0, 2), { max: 4 })).toHaveLength(2);
    expect(chooseItems([], { max: 4 })).toEqual([]);
  });

  it("chooseItems prefers a non-demon opponent's held or worn item over an unattended one, ties by level (higher first) then name", () => {
    const rows = [row("Zed Ring", { kind: "unattended", level: 9 }), row("Bow", { level: 1 }), row("Axe", { level: 1 }), row("Plate", { level: 5 }), row("Cup", { kind: "unattended", level: 2 })];
    expect(chooseItems(rows, { max: 4 }).map((r) => r.item.name)).toEqual(["Plate", "Axe", "Bow", "Zed Ring"]);
    expect(chooseItems(rows, { max: 5 }).map((r) => r.item.name)).toEqual(["Plate", "Axe", "Bow", "Zed Ring", "Cup"]);
  });

  it("chooseItems drops an item held by a demon or by a creature immune to Light of Avarice (nothing to gain)", () => {
    const rows = [row("DemonSword", { demon: true }), row("ImmuneSword", { immune: true }), row("Sword")];
    expect(chooseItems(rows, { max: 4 }).map((r) => r.item.name)).toEqual(["Sword"]);
  });

  it("eligibleItems never returns an item that already glows, whoever lit it", () => {
    const w = world({ creatures: [{ id: "hero", items: [weapon({ name: "Lit", flag: { sourceTokenId: "otherDemonTok", expiresAtWorldTime: NOW + 5 } }), weapon({ name: "Dim" })] }] });
    expect(eligibleItems(w.combat, w.combatant, { rangeFeet: 60, now: NOW }).map((r) => r.item.name)).toEqual(["Dim"]);
  });
});

describe("executing Light of Avarice (the real prose pipeline)", () => {
  beforeEach(() => { vi.spyOn(console, "warn").mockImplementation(() => {}); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => vi.restoreAllMocks());

  it.each([
    ["criticalSuccess", false],
    ["success", false],
    ["failure", true],
    ["criticalFailure", true],
  ])("a holder's Reflex DC 34 %s: the item %s", async (outcome, flagged) => {
    const sword = weapon();
    const w = world({ creatures: [{ id: "hero", items: [sword] }], saves: { default: outcome } });
    const out = await run(w);
    expect(out.performed).toBe(true);
    expect(w.rollSave).toHaveBeenCalledTimes(1);
    const [, source, target, slug, dc] = w.rollSave.mock.calls[0];
    expect(source.actor).toBe(w.demon);
    expect(target.actor).toBe(w.hero.actor);
    expect([slug, dc]).toEqual(["reflex", 34]);
    expect(!!flagOf(sword)).toBe(flagged);
    if (!flagged) expect(out.text).toMatch(/Longsword/);
  });

  it("flags every affected item: sourceTokenId, 60 s of world time, ten rounds, the combat id", async () => {
    const sword = weapon();
    const w = world({ creatures: [{ id: "hero", items: [sword] }] });
    await run(w);
    expect(flagOf(sword)).toEqual({ sourceTokenId: "demonTok", expiresAtWorldTime: NOW + 60, combatId: "combat1", expiresAtRound: 13 });
    expect(glowFlag({ tokenId: "demonTok", now: NOW, round: 3, combatId: "combat1", seconds: 60 })).toEqual(flagOf(sword));
  });

  it("an unattended item is flagged without a save", async () => {
    const ring = makeItem({ name: "Gold Ring", carryType: "dropped" });
    const w = world({ loot: [{ gx: 3, items: [ring] }] });
    const out = await run(w);
    expect(out.performed).toBe(true);
    expect(w.rollSave).not.toHaveBeenCalled();
    expect(flagOf(ring)).toMatchObject({ sourceTokenId: "demonTok", expiresAtWorldTime: NOW + 60 });
  });

  it("Claim Wealth (#1979) reads every flagged item through readLightOfAvarice, and claims only the unattended one", async () => {
    const ring = makeItem({ name: "Gold Ring", carryType: "dropped" });
    const sword = weapon();
    const kept = weapon({ name: "Kept Dagger" });
    const w = world({ creatures: [{ id: "hero", items: [sword, kept] }], loot: [{ gx: 3, items: [ring] }], saves: { default: "failure" } });
    w.rollSave.mockImplementation(async () => (w.rollSave.mock.calls.length === 2 ? "success" : "failure"));
    await run(w);
    const flaggedNames = [ring, sword, kept].filter((i) => readLightOfAvarice(i, { sourceTokenId: "demonTok", now: NOW })).map((i) => i.name);
    expect(flaggedNames).toHaveLength(2);
    expect(flaggedNames).toContain("Gold Ring");
    const found = collectFlaggedItems(w.combat, w.combatant, { reachSquares: Math.floor(readReachFeet(w.demon) / 5) + 5, now: NOW });
    expect(found.map((f) => f.item.name)).toEqual(["Gold Ring"]);
    expect(readLightOfAvarice(ring, { sourceTokenId: "otherTok", now: NOW })).toBe(false);
  });

  it("a demon holder rolls no save and is not affected, but its item still glows; the Set path, the Array path and both", async () => {
    for (const traits of ["set", "array", "both"]) {
      const sword = weapon();
      const w = world({ creatures: [{ id: "imp", traitList: ["demon", "fiend"], traits, items: [sword] }] });
      const rows = eligibleItems(w.combat, w.combatant, { rangeFeet: 60, now: NOW });
      expect(rows, traits).toHaveLength(1);
      const result = await castItems(w.combat, w.combatant, rows, STEP, w.deps);
      expect(w.rollSave, traits).not.toHaveBeenCalled();
      expect(flagOf(sword), traits).toMatchObject({ sourceTokenId: "demonTok" });
      expect(result.affected[0], traits).toMatchObject({ itemName: "Longsword", holderName: "imp", saved: false });
      expect(loaEffects(w.heroes[0].actor), traits).toEqual([]);
    }
  });

  it("a non-demon is not mistaken for a demon on either trait path", async () => {
    for (const traits of ["set", "array", "both"]) {
      const sword = weapon();
      const w = world({ creatures: [{ id: "hero", traitList: ["human"], traits, items: [sword] }] });
      await run(w);
      expect(w.rollSave, traits).toHaveBeenCalledTimes(1);
    }
  });

  it("affects up to four, and fewer when fewer are in range", async () => {
    const six = ["a", "b", "c", "d", "e", "f"].map((n) => weapon({ name: `W${n}`, level: ["a", "b", "c", "d", "e", "f"].indexOf(n) }));
    const w = world({ creatures: [{ id: "hero", items: six }] });
    await run(w);
    expect(six.filter(flagOf).map((i) => i.name)).toEqual(["Wc", "Wd", "We", "Wf"]);
    expect(w.rollSave).toHaveBeenCalledTimes(4);
    const two = [weapon({ name: "P" }), weapon({ name: "Q" })];
    const w2 = world({ creatures: [{ id: "hero", items: two }] });
    await run(w2);
    expect(two.filter(flagOf)).toHaveLength(2);
  });

  it("one save per targeted item: a holder of two targeted items rolls twice", async () => {
    const w = world({ creatures: [{ id: "hero", items: [weapon({ name: "A" }), makeItem({ name: "B", type: "armor", carryType: "worn" })] }] });
    await run(w);
    expect(w.rollSave).toHaveBeenCalledTimes(2);
  });

  it("works on every container shape: loot items as an Array or a Collection, flags with or without getFlag, real pack items", async () => {
    const real = data.missing ? [] : [readPack("equipment/longsword.json"), readPack("equipment/leather-armor.json")];
    for (const itemsMode of ["collection", "array"]) {
      const plain = makeItem({ name: "Plain Ring", carryType: "dropped", plain: true });
      const live = makeItem({ name: "Live Ring", carryType: "dropped" });
      const packed = real.map((r, i) => makeItem({ name: r.name, type: r.type, carryType: "dropped", level: r.system.level.value, id: `real${i}`, base: r }));
      const w = world({ loot: [{ gx: 3, items: [plain, live, ...packed], itemsMode }] });
      const out = await run(w);
      expect(out.performed, itemsMode).toBe(true);
      // a bare document (no getFlag/setFlag) is written through its own update path
      expect(!!flagOf(plain), itemsMode).toBe(true);
      expect(!!flagOf(live), itemsMode).toBe(true);
      for (const item of packed) expect(!!flagOf(item), `${itemsMode} ${item.name}`).toBe(true);
    }
  });

  it("a holder who cannot roll the save is affected and the GM is told (no throw)", async () => {
    const sword = weapon();
    const w = world({ creatures: [{ id: "hero", items: [sword] }] });
    w.rollSave.mockResolvedValue(null);
    const out = await run(w);
    expect(out.performed).toBe(true);
    expect(flagOf(sword)).toBeTruthy();
    expect(out.gmNote).toMatch(/Reflex/);
  });

  it("a failed flag write is a GM note and the other items still glow; the action is unspent only when nothing glows", async () => {
    const bad = weapon({ name: "Bad" });
    bad.setFlag.mockRejectedValue(new Error("document deleted"));
    const good = weapon({ name: "Good", level: 1 });
    const w = world({ creatures: [{ id: "hero", items: [bad, good] }] });
    const out = await run(w);
    expect(out.performed).toBe(true);
    expect(flagOf(good)).toBeTruthy();
    expect(flagOf(bad)).toBeUndefined();
    expect(out.gmNote).toMatch(/Bad/);
    const only = weapon({ name: "Only" });
    only.setFlag.mockRejectedValue(new Error("gone"));
    const w2 = world({ creatures: [{ id: "hero", items: [only] }] });
    expect((await run(w2)).performed).toBe(false);
  });

  it("a holder's save that succeeds on every item leaves nothing glowing and reports it", async () => {
    const sword = weapon();
    const w = world({ creatures: [{ id: "hero", items: [sword] }], saves: { default: "success" } });
    const out = await run(w);
    expect(flagOf(sword)).toBeUndefined();
    expect(out.performed).toBe(true);
    expect(out.text).toMatch(/keeps|unaffected/i);
  });

  it("spends the hourly use: the frequency value goes down by one and the ability is no longer offered", async () => {
    const w = world({ creatures: [{ id: "hero", items: [weapon()] }] });
    await run(w);
    expect(w.loa.update).toHaveBeenCalledWith({ "system.frequency.value": 0 });
  });

  it("the card says players retch by hand (Will DC 29, a success reduces Sickened by 1, a critical success by 2)", async () => {
    const w = world({ creatures: [{ id: "hero", items: [weapon()] }] });
    const out = await run(w);
    expect(out.gmNote).toMatch(/retch/i);
    expect(out.gmNote).toMatch(/Will DC 29/);
  });

  it("failed holder gets Sickened 2 and Slowed 1 through the conditions module (the chain end to end)", async () => {
    const sword = weapon();
    const w = world({ creatures: [{ id: "hero", items: [sword] }] });
    await run(w);
    const effects = loaEffects(w.hero.actor);
    expect(effects).toHaveLength(1);
    expect(grantedValues(effects[0])).toEqual({ sickened: 2, slowed: 1 });
    expect(effects[0].flags[MID].lightOfAvariceEffect).toMatchObject({ itemId: sword.id, sourceTokenId: "demonTok", sickenedValue: 2, retchDc: 29 });
  });

  it("a deleted holder item between the offer and the cast does not throw", async () => {
    const sword = weapon();
    const w = world({ creatures: [{ id: "hero", items: [sword, weapon({ name: "Dagger", level: 2 })] }] });
    w.rollSave.mockImplementation(async () => { await sword.delete(); return "failure"; });
    const out = await run(w);
    expect(out.performed).toBe(true);
  });
});

describe("the flag writes and Claim Wealth's reads (an async setFlag applies only after its roundtrip)", () => {
  beforeEach(() => { vi.spyOn(console, "warn").mockImplementation(() => {}); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => vi.restoreAllMocks());
  const tick = () => new Promise((r) => setTimeout(r, 0));

  it("the cast does not finish until each flag has been applied, so a claim started after the action sees every glow", async () => {
    const gate = makeGate();
    const ring = makeItem({ name: "Gold Ring", carryType: "dropped", gate });
    const w = world({ loot: [{ gx: 3, items: [ring] }] });
    let done = false;
    const running = run(w).then((r) => { done = true; return r; });
    await tick(); await tick();
    expect(gate.pending).toHaveLength(1); // the flag write is in flight
    expect(done).toBe(false);
    expect(readLightOfAvarice(ring, { sourceTokenId: "demonTok", now: NOW })).toBe(false); // a claim read now cannot see it yet
    expect(collectFlaggedItems(w.combat, w.combatant, { reachSquares: 10, now: NOW })).toEqual([]);
    gate.release();
    await running;
    expect(done).toBe(true);
    expect(collectFlaggedItems(w.combat, w.combatant, { reachSquares: 10, now: NOW }).map((f) => f.item.name)).toEqual(["Gold Ring"]);
  });

  it("a claim that deletes the item while its flag write is in flight leaves the cast unthrown", async () => {
    const gate = makeGate();
    const ring = makeItem({ name: "Gold Ring", carryType: "dropped", gate });
    const w = world({ loot: [{ gx: 3, items: [ring] }] });
    const running = run(w);
    await tick(); await tick();
    const lootActor = w.lootTokens[0].actor;
    await claimItems(w.demon, [{ lootActor: Object.assign(lootActor, { deleteEmbeddedDocuments: async (_t, ids) => { for (const id of ids) lootActor.items.delete(id); } }), tokenId: "lootTok0", item: ring, contents: [] }], { now: NOW }).catch(() => {});
    gate.releaseAll();
    await expect(running).resolves.toBeTruthy();
  });
});
