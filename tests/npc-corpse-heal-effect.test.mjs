import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import Ajv from "ajv";
import { validateCorpseTable, descriptorFromCorpseEntry, corpseEntryFor } from "../scripts/npc-corpse-table.mjs";
import { CORPSE_HEAL_EFFECT_FAMILY, applyCorpseHealEffect } from "../scripts/npc-corpse-heal-effect.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { parseSelfAbility, describeNpcSelfAbility } from "../scripts/npc-self-parse.mjs";
import { setCorpseTable } from "../scripts/npc-corpse-table.mjs";

// #3041 Task 2: the four Consume Flesh texts of the reviewed corpse table and the healAndEffect kind (Yurgak's heal plus the linked
// bestiary-effects item "Effect: Consume Flesh": +1 status bonus to skill checks for 1 minute).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = load("data/npc-corpse-abilities.json");
const slice = load("tests/fixtures/npc-corpse-exceptions-slice.json");
const { entries, problems } = validateCorpseTable(raw);
const sliceItem = (actor) => slice.entries.find((e) => e.actors.includes(actor));
const asItem = (f, desc = f.item.system.description.value) => ({ type: "action", name: f.name, system: { ...f.item.system, description: { value: desc } } });
const byKey = (k) => entries.find((e) => e.key === k);
const EFFECT = slice.effects[0];
const ROWS = [
  ["Skaveling", "skaveling-consume-flesh", "074fe3b4100637", "3d6"],
  ["Kanker", "kanker-consume-flesh", "0d02f444ac0f14", "7d6"],
  ["Ghast Cultist", "ghast-cultist-consume-flesh", "0e8bbffdacc871", "5d6"],
  ["Yurgak", "yurgak-consume-flesh", "0ee31894bf3e53", "7d6"],
];

describe("the four Consume Flesh entries", () => {
  it("the table validates against its schema and the runtime validator", () => {
    const validate = new Ajv({ allErrors: true }).compile(load("data/schema/npc-corpse-abilities.schema.json"));
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
  });
  it.each(ROWS)("%s matches its real item by name and hash and heals its own dice, once per corpse within the hour, any creature", (actor, key, hash, dice) => {
    const f = sliceItem(actor);
    expect(descriptionHash(f.item.system.description.value)).toBe(hash);
    const e = corpseEntryFor(asItem(f), entries);
    expect(e?.key).toBe(key);
    expect(e).toMatchObject({ name: "Consume Flesh", descriptionHash: hash, cost: 1, destroysCorpse: false, corpse: { maxAgeSeconds: 3600, oncePerCorpse: true } });
    expect(e.corpse).not.toHaveProperty("requireTraits");
    expect(e.reviewer.length).toBeGreaterThan(30);
    expect(e.effect.formula).toBe(dice);
    // a live-shaped item (a document with `_source`, a null slug) matches too; a one-word change or another name does not
    expect(corpseEntryFor({ ...asItem(f), id: "a1", slug: null, _source: { system: structuredClone(f.item.system) } }, entries)?.key).toBe(key);
    expect(corpseEntryFor(asItem(f, f.item.system.description.value.replace("corpse", "corpse remains")), entries)).toBeNull();
    expect(corpseEntryFor({ ...asItem(f), name: "Devour" }, entries)).toBeNull();
  });
  it("Skaveling's 3d6 is 1 + floor(level / 2) d6 at its level 5, and every other heal is the item's own enricher", () => {
    expect(1 + Math.floor(5 / 2)).toBe(3);
    for (const [actor, key] of ROWS.filter((r) => r[0] !== "Skaveling")) expect(/@Damage\[(\w+)\[healing\]\]/.exec(sliceItem(actor).item.system.description.value)[1]).toBe(byKey(key).effect.formula);
  });
  it("only Yurgak's entry carries the effect: a healAndEffect of the real pack effect, with the memory sentence as its card note", () => {
    const y = byKey("yurgak-consume-flesh");
    expect(y.effect).toMatchObject({ kind: "healAndEffect", formula: "7d6", effectUuid: EFFECT.uuid });
    expect(y.effect.cardNote).toMatch(/memories/);
    for (const k of ["skaveling-consume-flesh", "kanker-consume-flesh", "ghast-cultist-consume-flesh"]) expect(byKey(k).effect.kind).toBe("heal");
  });
  it("the linked effect really is +1 status to skill checks for 1 minute (world time)", () => {
    expect(EFFECT.uuid).toMatch(/^Compendium\.pf2e\.bestiary-effects\.Item\.[A-Za-z0-9]{16}$/);
    expect(EFFECT.effect.system.rules).toEqual([{ key: "FlatModifier", selector: "skill-check", type: "status", value: 1 }]);
    expect(EFFECT.effect.system.duration).toMatchObject({ value: 1, unit: "minutes" });
    expect(sliceItem("Yurgak").item.system.description.value).toMatch(/\+1 status bonus to all skill checks for 1 minute/);
  });
  it("Canker Cultist and Leng Ghoul still have no entry", () => {
    for (const actor of ["Canker Cultist", "Leng Ghoul"]) expect(corpseEntryFor(asItem(sliceItem(actor)), entries), actor).toBeNull();
  });
});

describe("the healAndEffect kind", () => {
  const good = byKey("yurgak-consume-flesh");
  const check = (patch) => validateCorpseTable({ version: 1, entries: [{ ...good, effect: { ...good.effect, ...patch } }] });
  it("validates and maps to the corpseHealEffect descriptor family with the heal, the effect and the note", () => {
    const d = descriptorFromCorpseEntry(good);
    expect(d.family).toBe(CORPSE_HEAL_EFFECT_FAMILY);
    expect(d.family).toBe("corpseHealEffect");
    expect(d.params).toEqual({ formula: "7d6", effectUuid: EFFECT.uuid, cardNote: good.effect.cardNote });
    expect(d).toMatchObject({ cost: 1, corpse: { maxAgeSeconds: 3600, oncePerCorpse: true }, corpseEntryKey: "yurgak-consume-flesh" });
  });
  it("rejects a missing effect, a non-bestiary-effects uuid, a non-dice formula and a non-string note", () => {
    for (const patch of [{ effectUuid: undefined }, { effectUuid: "Compendium.pf2e.equipment.Item.abcdefghijklmnop" }, { effectUuid: "nope" }, { formula: "lots" }, { formula: "7" }, { formula: undefined }, { cardNote: 5 }]) {
      const r = check(patch);
      expect(r.entries, JSON.stringify(patch)).toEqual([]);
      expect(r.problems.length, JSON.stringify(patch)).toBeGreaterThan(0);
    }
    expect(check({}).problems).toEqual([]);
    expect(check({ cardNote: undefined }).problems).toEqual([]);
  });
  it("the parser reads each of the four real items into a descriptor through the table, and describes the heal", () => {
    setCorpseTable(entries);
    try {
      for (const [actor, , , dice] of ROWS) {
        const d = parseSelfAbility(sliceItem(actor).item);
        expect(d, actor).toBeTruthy();
        expect(d.params.formula, actor).toBe(dice);
      }
      const y = parseSelfAbility(sliceItem("Yurgak").item);
      expect(describeNpcSelfAbility(y, { corpse: { name: "Goblin", ageLabel: "2 minutes ago" }, effectSummary: "+1 status to skill checks" })).toMatch(/7d6/);
      expect(describeNpcSelfAbility(y, { corpse: { name: "Goblin", ageLabel: "2 minutes ago" }, effectSummary: "+1 status to skill checks" })).toMatch(/skill checks/);
    } finally { setCorpseTable(null); }
  });
});

describe("applyCorpseHealEffect (the pure executor)", () => {
  const d = () => ({ params: { formula: "7d6", effectUuid: EFFECT.uuid, cardNote: "She absorbs a portion of the memories (what they reveal is the GM's call)." } });
  const run = (deps) => applyCorpseHealEffect({ combatant: { name: "Yurgak" }, item: { name: "Consume Flesh" }, descriptor: d() }, deps);
  it("heals first, then applies the effect, and reports both with the note", async () => {
    const order = [];
    const deps = { heal: vi.fn(async () => { order.push("heal"); return { performed: true, healed: 24, text: "heals 24 HP", tone: "success" }; }), applyEffect: vi.fn(async () => { order.push("effect"); return { performed: true, text: "gains Effect: Consume Flesh" }; }) };
    const r = await run(deps);
    expect(order).toEqual(["heal", "effect"]);
    expect(r).toMatchObject({ performed: true, healed: 24, tone: "success" });
    expect(r.text).toMatch(/heals 24 HP/);
    expect(r.text).toMatch(/Effect: Consume Flesh/);
    expect(r.text).toMatch(/memories/);
    expect(r.gmNote).toMatch(/memories/);
  });
  it("a heal that could not be applied spends nothing and does not apply the effect", async () => {
    const deps = { heal: vi.fn(async () => ({ performed: false })), applyEffect: vi.fn(async () => ({ performed: true })) };
    expect(await run(deps)).toEqual({ performed: false });
    expect(deps.applyEffect).not.toHaveBeenCalled();
  });
  it("a failed effect keeps the heal and tells the GM to add the +1 skill bonus by hand", async () => {
    const r = await run({ heal: async () => ({ performed: true, healed: 20, text: "heals 20 HP", tone: "success" }), applyEffect: async () => ({ performed: false }) });
    expect(r.performed).toBe(true);
    expect(r.gmNote).toMatch(/by hand/);
    const thrown = await run({ heal: async () => ({ performed: true, healed: 20, text: "heals 20 HP", tone: "success" }), applyEffect: async () => { throw new Error("no"); } });
    expect(thrown.performed).toBe(true);
    expect(thrown.gmNote).toMatch(/by hand/);
  });
  it("never throws when the heal throws", async () => {
    expect(await run({ heal: async () => { throw new Error("boom"); }, applyEffect: async () => ({ performed: true }) })).toEqual({ performed: false });
  });
});
