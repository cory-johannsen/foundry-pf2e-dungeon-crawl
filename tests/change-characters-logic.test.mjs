// #2130 Task 1: the pure Change Characters logic: the mask list, the cycle, the next-mask choice, the persona item diff (against the REAL
// pf2e 8.7.2 stat blocks), the record helpers and Second Act's availability.
import { describe, it, expect } from "vitest";
import {
  CHANGE_CHARACTERS_PIN, SECOND_ACT_PIN, HEAL_AMOUNT, SECOND_ACT_MAX_HP, MASK_NAMES, personaOfMask, startingMask, masksOf, nextMask, chooseMask,
  countUsableOptions, personaItemNames, markMaskBroken, secondActAvailable, healedHp, isChangeCharactersItem, isSecondActItem, emptyRecord,
} from "../scripts/change-characters-logic.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { PACK_ACTORS, PERSONAS, MASKS, block } from "./helpers/taljjae-fixture.mjs";

const [BEAST, GENERAL, GRANDMOTHER, HERMIT, HERO, NOBLEMAN, WANDERER] = MASKS;
const rec = (over = {}) => ({ worn: null, wornThisCycle: [], broken: [], uses: {}, ...over });
const names = (a) => a.items.map((i) => i.name);

describe("the pins and constants", () => {
  it("pin the real pack texts of all eight stat blocks", () => {
    for (const a of Object.values(PACK_ACTORS)) {
      const cc = a.items.find((i) => i.name === CHANGE_CHARACTERS_PIN.name);
      const sa = a.items.find((i) => i.name === SECOND_ACT_PIN.name);
      expect(descriptionHash(cc.system.description.value), a.name).toBe(CHANGE_CHARACTERS_PIN.descriptionHash);
      expect(descriptionHash(sa.system.description.value), a.name).toBe(SECOND_ACT_PIN.descriptionHash);
      expect(isChangeCharactersItem(cc), a.name).toBe(true);
      expect(isSecondActItem(sa), a.name).toBe(true);
    }
  });
  it("the numbers are the text's: restoring 25 Hit Points, 200 or fewer Hit Points", () => {
    expect(HEAL_AMOUNT).toBe(25);
    expect(SECOND_ACT_MAX_HP).toBe(200);
  });
  it("a changed text, a wrong action type or cost, or another type is not the pinned item", () => {
    const cc = block(null).items.find((i) => i.name === "Change Characters");
    expect(isChangeCharactersItem({ ...cc, system: { ...cc.system, description: { value: `${cc.system.description.value}<p>x</p>` } } })).toBe(false);
    expect(isChangeCharactersItem({ ...cc, system: { ...cc.system, actions: { value: 2 } } })).toBe(false);
    expect(isChangeCharactersItem({ ...cc, type: "feat" })).toBe(false);
    const sa = block(null).items.find((i) => i.name === "Second Act");
    expect(isSecondActItem({ ...sa, system: { ...sa.system, actionType: { value: "action" } } })).toBe(false);
    expect(isChangeCharactersItem(null)).toBe(false);
  });
});

describe("masks", () => {
  it("MASK_NAMES are the seven mask names in pack order, each mapping to its persona stat block", () => {
    expect(MASK_NAMES).toEqual(MASKS);
    for (const [i, mask] of MASK_NAMES.entries()) expect(personaOfMask(mask)).toBe(`Taljjae (The ${PERSONAS[i]})`);
    expect(personaOfMask("Something else")).toBeNull();
  });
  it("masksOf reads the equipment masks in item order, from an array or an EmbeddedCollection stand-in", () => {
    const items = [{ type: "equipment", name: WANDERER }, { type: "melee", name: "Whirling Sash" }, { type: "equipment", name: BEAST }, { type: "equipment", name: "Rope" }, { type: "feat", name: HERO }];
    expect(masksOf(items)).toEqual([WANDERER, BEAST]);
    expect(masksOf({ contents: items })).toEqual([WANDERER, BEAST]);
    expect(masksOf(new Map(items.map((i, n) => [n, i])).values())).toEqual([WANDERER, BEAST]);
    expect(masksOf(null)).toEqual([]);
  });
  it("the real stat blocks each hold all seven masks (their item order differs between blocks, so the creature's own order is read)", () => {
    for (const a of Object.values(PACK_ACTORS)) expect([...masksOf(a.items)].sort(), a.name).toEqual([...MASKS].sort());
  });
});

describe("startingMask", () => {
  it.each(PERSONAS.map((p, i) => [p, MASKS[i]]))("an actor named Taljjae (The %s) starts in its mask", (p, mask) => {
    expect(startingMask({ name: `Taljjae (The ${p})`, items: [] })).toBe(mask);
  });
  it("the plain Taljjae has none", () => {
    expect(startingMask({ name: "Taljjae", items: block(null).items })).toBeNull();
  });
  it("an actor renamed in the world falls back to the persona whose own items it holds", () => {
    const byMask = Object.fromEntries(PERSONAS.map((p, i) => [MASKS[i], personaItemNames(block(p).items, block(null).items)]));
    expect(startingMask({ name: "The Dancer", items: block("Hero").items }, byMask)).toBe(HERO);
    expect(startingMask({ name: "The Dancer", items: block("Hermit").items }, byMask)).toBe(HERMIT);
    expect(startingMask({ name: "The Dancer", items: block(null).items }, byMask)).toBeNull();
    expect(startingMask({ name: "The Dancer", items: block("Hero").items })).toBeNull();
  });
});

describe("personaItemNames (against the real pack)", () => {
  const plain = block(null).items;
  const diff = (p) => personaItemNames(block(p).items, plain);
  it("the plain Taljjae is exactly the 15 shared names", () => {
    expect(plain.map((i) => i.name).sort()).toEqual([
      "Change Characters", "Exit Stage", "Goblinfire", "Jelly Gluttony", "Jelly Sense", "Prop Master", "Second Act", "Whirling Sash", ...MASKS,
    ].sort());
  });
  it.each([
    ["Beast", ["Claw", "Jaws", "Knockdown", "Rend"]],
    ["General", ["Attack of Opportunity (Special)", "Glaive", "Masterful Engagement"]],
    ["Hero", ["Cometfall Arrow", "Double Shot", "Longbow"]],
    ["Nobleman", ["Covetous Confiscation", "Parasitic Healing"]],
  ])("%s: exactly its own items", (p, expected) => {
    expect(diff(p).sort()).toEqual([...expected].sort());
  });
  it("Grandmother: its spellcasting entry, 11 spells and Gentle Facade (13)", () => {
    const d = diff("Grandmother");
    expect(d).toHaveLength(13);
    expect(d).toContain("Spontaneous Divine Spells");
    expect(d).toContain("Gentle Facade");
  });
  it("Hermit: Prepared Divine Spells, 13 spells and Flexible Counterspell (15; the plan's 12 spells was a miscount)", () => {
    const hermit = block("Hermit");
    expect(hermit.items.filter((i) => i.type === "spell")).toHaveLength(13);
    const d = diff("Hermit");
    expect(d).toHaveLength(15);
    expect(d).toContain("Prepared Divine Spells");
    expect(d).toContain("Flexible Counterspell");
  });
  it("Wanderer: Innate Divine Spells, its three constant spells and five more (9)", () => {
    const d = diff("Wanderer");
    expect(d).toHaveLength(9);
    for (const n of ["Innate Divine Spells", "Circling the Kingdom", "Constant Spells", "Sneak Attack", "Staff", "Waypoints"]) expect(d).toContain(n);
  });
  it("never contains a shared name; an empty persona list is empty; the order is the block's item order", () => {
    for (const p of PERSONAS) for (const n of diff(p)) expect(names({ items: plain })).not.toContain(n);
    expect(personaItemNames([], plain)).toEqual([]);
    expect(diff("Beast")).toEqual(block("Beast").items.filter((i) => ["Jaws", "Claw", "Rend", "Knockdown"].includes(i.name)).map((i) => i.name));
  });
});

describe("nextMask: the cycle", () => {
  it("a fresh persona record never returns the worn mask, and the removed mask is recorded as worn this cycle", () => {
    const r = nextMask(rec({ worn: HERO }), MASKS);
    expect(r.mask).not.toBe(HERO);
    expect(r.record).toMatchObject({ worn: r.mask, wornThisCycle: [HERO], broken: [] });
  });
  it("the plain Taljjae's first change removes nothing: the list stays empty", () => {
    const r = nextMask(rec({ worn: null }), MASKS);
    expect(r.mask).toBe(BEAST);
    expect(r.record).toMatchObject({ worn: BEAST, wornThisCycle: [] });
  });
  it("walks all seven masks once, never repeating, then the cycle restarts excluding only the current mask", () => {
    let record = rec({ worn: HERO });
    const seen = [HERO];
    for (let n = 0; n < 6; n += 1) {
      const r = nextMask(record, MASKS);
      expect(seen).not.toContain(r.mask);
      seen.push(r.mask);
      record = r.record;
    }
    expect(new Set(seen).size).toBe(7);
    expect(record.wornThisCycle).toHaveLength(6);
    const restart = nextMask(record, MASKS);
    expect(restart.mask).not.toBe(record.worn);
    expect(restart.record.wornThisCycle).toEqual([]);
  });
  it("the plain Taljjae needs seven changes to wear every mask; the eighth restarts the cycle", () => {
    let record = rec({ worn: null });
    const seen = [];
    for (let n = 0; n < 7; n += 1) {
      const r = nextMask(record, MASKS);
      expect(seen).not.toContain(r.mask);
      seen.push(r.mask);
      record = r.record;
    }
    expect(seen).toHaveLength(7);
    expect(record.wornThisCycle).toHaveLength(6);
    const eighth = nextMask(record, MASKS);
    expect(eighth.mask).not.toBe(record.worn);
    expect(eighth.record.wornThisCycle).toEqual([]);
  });
  it("with two masks broken the cycle completes after five", () => {
    const broken = [BEAST, GENERAL];
    let record = rec({ worn: HERO, broken });
    const seen = [HERO];
    for (let n = 0; n < 4; n += 1) {
      const r = nextMask(record, MASKS);
      expect(broken).not.toContain(r.mask);
      expect(seen).not.toContain(r.mask);
      seen.push(r.mask);
      record = r.record;
    }
    expect(new Set(seen).size).toBe(5);
    const restart = nextMask(record, MASKS);
    expect(restart.record.wornThisCycle).toEqual([]);
    expect(broken).not.toContain(restart.mask);
  });
  it("broken masks are never chosen", () => {
    for (let n = 0; n < 20; n += 1) {
      const r = nextMask(rec({ worn: HERO, broken: [BEAST, GRANDMOTHER, WANDERER], wornThisCycle: n % 2 ? [HERMIT] : [] }), MASKS, (c) => c[n % c.length]);
      expect([BEAST, GRANDMOTHER, WANDERER]).not.toContain(r.mask);
    }
  });
  it("nothing to choose returns null: every other mask broken, every mask broken, no masks", () => {
    expect(nextMask(rec({ worn: HERO, broken: MASKS.filter((m) => m !== HERO) }), MASKS)).toBeNull();
    expect(nextMask(rec({ worn: null, broken: MASKS }), MASKS)).toBeNull();
    expect(nextMask(rec({ worn: HERO }), [])).toBeNull();
    expect(nextMask(rec({ worn: HERO }), [HERO])).toBeNull();
  });
  it("a mask the creature does not hold is never chosen", () => {
    const r = nextMask(rec({ worn: HERO }), [HERO, NOBLEMAN]);
    expect(r.mask).toBe(NOBLEMAN);
  });
  it("applies the chooser to the candidates only", () => {
    const seen = [];
    const r = nextMask(rec({ worn: HERO, wornThisCycle: [BEAST, GENERAL], broken: [GRANDMOTHER] }), MASKS, (c) => { seen.push(...c); return c.at(-1); });
    expect(seen).toEqual([HERMIT, NOBLEMAN, WANDERER]);
    expect(r.mask).toBe(WANDERER);
    expect(r.record.wornThisCycle).toEqual([BEAST, GENERAL, HERO]);
  });
  it("does not mutate the record it is given", () => {
    const record = rec({ worn: HERO, wornThisCycle: [BEAST] });
    const copy = structuredClone(record);
    nextMask(record, MASKS);
    expect(record).toEqual(copy);
  });
  it("keeps the saved use counts", () => {
    expect(nextMask(rec({ worn: HERO, uses: { "Cometfall Arrow": 0 } }), MASKS).record.uses).toEqual({ "Cometfall Arrow": 0 });
  });
});

describe("chooseMask and countUsableOptions", () => {
  it("picks the candidate with the most usable options, the first in mask order on a tie", () => {
    const options = { [BEAST]: 2, [GENERAL]: 5, [GRANDMOTHER]: 5, [HERMIT]: 1 };
    expect(chooseMask([BEAST, GENERAL, GRANDMOTHER, HERMIT], (m) => options[m])).toBe(GENERAL);
    expect(chooseMask([HERMIT, BEAST], (m) => options[m])).toBe(BEAST);
    expect(chooseMask([HERMIT, BEAST], () => 0)).toBe(HERMIT);
    expect(chooseMask([], () => 1)).toBeNull();
  });
  it("counts Strikes, spells and non-passive actions of a persona's items, not its spellcasting entry or passives", () => {
    const hermit = block("Hermit").items.filter((i) => personaItemNames(block("Hermit").items, block(null).items).includes(i.name));
    expect(countUsableOptions(hermit)).toBe(14);
    const beast = block("Beast").items.filter((i) => ["Jaws", "Claw", "Rend", "Knockdown"].includes(i.name));
    expect(countUsableOptions(beast)).toBe(4);
    expect(countUsableOptions([])).toBe(0);
    expect(countUsableOptions([{ type: "action", system: { actionType: { value: "passive" } } }, { type: "spellcastingEntry" }, { type: "melee" }])).toBe(1);
  });
});

describe("the record", () => {
  it("emptyRecord holds the starting mask and empty lists", () => {
    expect(emptyRecord(HERO)).toEqual({ worn: HERO, wornThisCycle: [], broken: [], uses: {}, slots: {} });
    expect(emptyRecord(null).worn).toBeNull();
  });
  it("markMaskBroken adds a mask once and ignores a name that is not a mask", () => {
    const r = markMaskBroken(rec(), HERO);
    expect(r.broken).toEqual([HERO]);
    expect(markMaskBroken(r, HERO).broken).toEqual([HERO]);
    expect(markMaskBroken(r, "Rope").broken).toEqual([HERO]);
    expect(markMaskBroken(r, BEAST).broken).toEqual([HERO, BEAST]);
  });
});

describe("secondActAvailable and healedHp", () => {
  const fresh = { lastAction: null, actionsRemaining: 3, maxActions: 3 };
  const actor = (value) => ({ system: { attributes: { hp: { value, max: 400 } } } });
  it("is true at 200 Hit Points, false at 201, true below", () => {
    expect(secondActAvailable(actor(200), fresh)).toBe(true);
    expect(secondActAvailable(actor(201), fresh)).toBe(false);
    expect(secondActAvailable(actor(1), fresh)).toBe(true);
  });
  it("is true only when nothing has been done yet this turn", () => {
    expect(secondActAvailable(actor(100), { ...fresh, actionsRemaining: 2 })).toBe(false);
    expect(secondActAvailable(actor(100), { ...fresh, lastAction: { kind: "strike" } })).toBe(false);
    expect(secondActAvailable(actor(100), null)).toBe(false);
  });
  it("an unreadable HP is false", () => {
    expect(secondActAvailable({ system: { attributes: { hp: { value: "x" } } } }, fresh)).toBe(false);
    expect(secondActAvailable({}, fresh)).toBe(false);
  });
  it("healedHp adds 25 and never exceeds the maximum", () => {
    expect(healedHp({ value: 100, max: 400 })).toBe(125);
    expect(healedHp({ value: 380, max: 400 })).toBe(400);
    expect(healedHp({ value: 400, max: 400 })).toBe(400);
    expect(healedHp({ value: 399, max: 400 })).toBe(400);
  });
});
