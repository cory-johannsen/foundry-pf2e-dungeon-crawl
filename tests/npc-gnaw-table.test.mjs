import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import Ajv from "ajv";
import { validateGrabSaveTable, grabSaveEntryFor, grabSaveTargets, describeGrabSaveOffer } from "../scripts/npc-grab-save.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #2730 Task 2: the two reviewed Gnaw entries (Bergworm 1d6 cold, Bergworm Tyrant 1d8 cold), pinned by descriptionHash against the real
// pf2e 8.7.2 items (committed fixture + the pinned data checkout when present).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = load("data/npc-grab-save-abilities.json");
const schema = load("data/schema/npc-grab-save-abilities.schema.json");
const FIX = load("tests/fixtures/npc-gnaw-8.7.2.json").items;
const { entries, problems } = validateGrabSaveTable(raw);
const gnaw = entries.filter((e) => e.ability === "gnaw");
const real = (actor) => { const f = FIX.find((x) => x.actor === actor); return { type: f.type, name: f.name, system: structuredClone(f.system) }; };
const withText = (item, text) => ({ ...item, system: { ...item.system, description: { value: text } } });
const ROWS = [["Bergworm", "05887b899e2313", "1d6"], ["Bergworm Tyrant", "017c44312c358b", "1d8"]];

describe("the Gnaw entries", () => {
  it("the table validates against its schema and the runtime validator; two gnaw entries", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(gnaw.map((e) => e.descriptionHash).sort()).toEqual(ROWS.map((r) => r[1]).sort());
  });
  it.each(ROWS)("%s: its real item (plain compendium shape) matches exactly this entry", (actor, hash, cold) => {
    const item = real(actor);
    expect(descriptionHash(item.system.description.value)).toBe(hash);
    const found = grabSaveEntryFor(item, entries);
    expect(found).toMatchObject({
      ability: "gnaw", name: "Gnaw", descriptionHash: hash, requires: "heldGrabbedByLimb", limb: "jaws",
      damage: [{ formula: "1d10", type: "piercing" }, { formula: cold, type: "cold" }],
      untilHealed: { conditionSlug: "clumsy", value: 1, whenDamageType: "cold" },
    });
    expect(found).not.toHaveProperty("save");
    expect(found).not.toHaveProperty("dc");
    expect(found.fixture).toEqual({ name: "Gnaw", descriptionHash: hash });
  });
  it("a live-shaped item (a document with `_source`, a class instance with a null slug) matches too", () => {
    const item = real("Bergworm");
    const live = { ...item, id: "a1", slug: null, _source: { system: structuredClone(item.system) }, toMessage() {} };
    expect(grabSaveEntryFor(live, entries)?.descriptionHash).toBe("05887b899e2313");
  });
  it("a changed formula, a changed word or a different name drops the entry; the same name with another text (Owlbear) does not match", () => {
    const item = real("Bergworm");
    const text = item.system.description.value;
    expect(grabSaveEntryFor(withText(item, text.replace("1d6[cold]", "1d8[cold]")), entries)).toBeNull();
    expect(grabSaveEntryFor(withText(item, text.replace("gnaws", "chews")), entries)).toBeNull();
    expect(grabSaveEntryFor({ ...item, name: "Nibble" }, entries)).toBeNull();
    expect(grabSaveEntryFor(withText(item, "<p>Gnaw of another creature.</p>"), entries)).toBeNull();
  });
  it("an entry whose damage no longer equals the item's own @Damage enricher is dropped", () => {
    const item = real("Bergworm");
    const tampered = entries.map((e) => (e.descriptionHash === "05887b899e2313" ? { ...e, damage: [e.damage[0], { formula: "1d12", type: "cold" }] } : e));
    expect(grabSaveEntryFor(item, tampered)).toBeNull();
  });
  it("the validator rejects a gnaw entry with a save, an onFail, another requires, or a missing limb", () => {
    const base = structuredClone(gnaw[0]);
    const bad = (patch) => validateGrabSaveTable({ entries: [{ ...base, ...patch }] });
    for (const patch of [{ save: "fortitude", dc: 20 }, { onFail: { conditionSlug: "drained", start: 1, killAt: 4 } }, { requires: "heldGrabbed" }, { requires: "heldGrabbedOrRestrained" }, { limb: undefined }, { limb: "Jaws!" }, { untilHealed: { conditionSlug: "drained", value: 1, whenDamageType: "cold" } }, { untilHealed: { conditionSlug: "clumsy", value: 2, whenDamageType: "cold" } }, { untilHealed: { conditionSlug: "clumsy", value: 1 } }, { damage: { formula: "1d6", type: "cold" } }, { damage: [{ formula: "1d10", type: "piercing" }] }, { tempHp: { when: "always" } }]) {
      const r = bad(patch);
      expect(r.entries, JSON.stringify(patch)).toEqual([]);
      expect(r.problems.length, JSON.stringify(patch)).toBeGreaterThan(0);
    }
    expect(bad({}).problems).toEqual([]);
  });
  it("the limb, damage-list and until-healed fields and heldGrabbedByLimb are rejected on every other ability", () => {
    const takeRoot = raw.entries.find((e) => e.ability === "takeRoot");
    const blood = raw.entries.find((e) => e.ability === "bloodDrain");
    for (const e of [takeRoot, blood]) {
      expect(validateGrabSaveTable({ entries: [{ ...structuredClone(e), limb: "jaws" }] }).entries).toEqual([]);
      expect(validateGrabSaveTable({ entries: [{ ...structuredClone(e), requires: "heldGrabbedByLimb" }] }).entries).toEqual([]);
    }
    expect(validateGrabSaveTable({ entries: [{ ...structuredClone(blood), untilHealed: { conditionSlug: "clumsy", value: 1, whenDamageType: "cold" } }] }).entries).toEqual([]);
    expect(validateGrabSaveTable({ entries: [{ ...structuredClone(takeRoot), damage: [takeRoot.damage, takeRoot.damage] }] }).entries).toEqual([]);
    // the schema rejects the same shapes
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate({ ...raw, entries: [{ ...structuredClone(takeRoot), limb: "jaws" }] })).toBe(false);
    expect(validate({ ...raw, entries: [{ ...structuredClone(gnaw[0]), save: "fortitude", dc: 20 }] })).toBe(false);
  });
  it("the offer summary names the damage, the cold-only Clumsy and the until-healed end", () => {
    const text = describeGrabSaveOffer(gnaw.find((e) => e.damage[1].formula === "1d8"), "Hero");
    expect(text).toMatch(/Hero takes 1d10 piercing and 1d8 cold damage/);
    expect(text).toMatch(/if it takes cold damage it is Clumsy 1 until it receives healing/);
    expect(text).not.toMatch(/Fortitude/);
  });
});

describe("the offer rule (the pure targets): jaws only", () => {
  const entry = gnaw[0];
  const mk = (id, extra = {}) => ({ id, actor: { id: `a${id}` }, isDefeated: false, ...extra });
  const deps = (held) => ({ heldLimbs: () => held, hasCondition: (_a, s) => s === "grabbed", inReach: () => true });
  const targets = (held, pool = [mk("v1")], d = {}) => grabSaveTargets({ combatant: mk("c1"), entry, pool, deps: { ...deps(held), ...d } }).map((t) => t.id);
  it("offered for a creature this user holds by its jaws", () => expect(targets([{ id: "v1", limb: "jaws" }])).toEqual(["v1"]));
  it("not for a claws grab, a null-limb grab (Athletics Grapple), a grab by another creature, or a stale record", () => {
    expect(targets([{ id: "v1", limb: "claws" }])).toEqual([]);
    expect(targets([{ id: "v1", limb: null }])).toEqual([]);
    expect(targets([])).toEqual([]);
    expect(targets([{ id: "v2", limb: "jaws" }])).toEqual([]);
    expect(targets([{ id: "v1", limb: "jaws" }], [mk("v1")], { hasCondition: () => false })).toEqual([]);
  });
  it("not for a Restrained-only creature (the text says Grabbed), out of reach, defeated, or with no readers", () => {
    expect(targets([{ id: "v1", limb: "jaws" }], [mk("v1")], { hasCondition: (_a, s) => s === "restrained" })).toEqual([]);
    expect(targets([{ id: "v1", limb: "jaws" }], [mk("v1")], { inReach: () => false })).toEqual([]);
    expect(targets([{ id: "v1", limb: "jaws" }], [mk("v1", { isDefeated: true })])).toEqual([]);
    expect(grabSaveTargets({ combatant: mk("c1"), entry, pool: [mk("v1")], deps: { hasCondition: () => true, inReach: () => true } })).toEqual([]);
    expect(targets([{ id: "v1", limb: "jaws" }], [mk("v1")], { heldLimbs: () => { throw new Error("x"); } })).toEqual([]);
  });
  it("a second Gnaw is still offered against a creature already Clumsy from this source (the damage still lands)", () => {
    expect(targets([{ id: "v1", limb: "jaws" }], [mk("v1")], { alreadyDrained: () => true })).toEqual(["v1"]);
  });
});

const packs = checkPf2eDataDir();
function* jsonFiles(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* jsonFiles(p);
    else if (e.name.endsWith(".json")) yield p;
  }
}
describe.skipIf(!packs.ok)("against the pinned pf2e data checkout", () => {
  it("the fixture is the packs' items, and no other Gnaw in the packs matches a gnaw entry", () => {
    const hits = [];
    for (const file of jsonFiles(packs.packsDir)) {
      const text = readFileSync(file, "utf8");
      if (!text.includes('"name": "Gnaw"')) continue;
      let actor;
      try { actor = JSON.parse(text); } catch { continue; }
      for (const it of actor.items ?? []) {
        if (it.name !== "Gnaw") continue;
        const found = grabSaveEntryFor({ type: it.type, name: it.name, system: it.system }, entries);
        if (found?.ability === "gnaw") hits.push(actor.name);
      }
    }
    expect(hits.sort()).toEqual(["Bergworm", "Bergworm Tyrant"]);
    for (const f of FIX) expect(descriptionHash(f.system.description.value)).toBe(f.hash);
  });
});
