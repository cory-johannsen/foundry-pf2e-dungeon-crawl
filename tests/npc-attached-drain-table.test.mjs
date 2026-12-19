import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import Ajv from "ajv";
import { validateGrabSaveTable, grabSaveEntryFor, grabSaveTargets, describeGrabSaveOffer, BLOOD_DRAIN_LEFT_OUT } from "../scripts/npc-grab-save.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { FIXTURE, drainItem } from "./helpers/attach-fixture.mjs";
import { bloodDrainPackItems } from "./helpers/blood-drain-pack.mjs";

// #2738 Task 3: the eight attached drain abilities (Blood Drain x6, Drain Water, Drain Fat), pinned per item by descriptionHash through the
// real matcher, in the plain compendium shape (the committed fixture) and against the pinned data checkout's real items.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = load("data/npc-grab-save-abilities.json");
const { entries, problems } = validateGrabSaveTable(raw);
const attached = entries.filter((e) => e.requires === "attachedTo");

// hash, carriers, name, formula, tempHp, living
const ROWS = [
  ["0d578a2937b1f2", ["Bloodseeker"], "Blood Drain", "1d4", true, false],
  ["1f1f468603ed4a", ["Barbed Bloodseeker"], "Blood Drain", "1d6", true, false],
  ["08eaf390997c12", ["Enraged Shrouded Bloodseeker", "Shrouded Bloodseeker"], "Blood Drain", "1d8", true, false],
  ["178e46afc24d21", ["Giant Tick"], "Blood Drain", "1d4", true, false],
  ["0c677fc206e35b", ["Glass River Midge"], "Blood Drain", "1d4", true, false],
  ["1a12f945ddfa27", ["Elite Glass River Midge"], "Blood Drain", "1d4+2", true, false],
  ["1b9df8b0401331", ["Hyacinth Lamprey"], "Drain Water", "1d4", true, false],
  ["1b9aa846b16296", ["Bee Borer"], "Drain Fat", "1d8+4", false, true],
];

describe("the eight attached drain entries", () => {
  it("the table validates against its schema and the runtime validator, and holds eight attachedTo entries", () => {
    const schema = load("data/schema/npc-grab-save-abilities.schema.json");
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(attached.map((e) => e.descriptionHash).sort()).toEqual(ROWS.map((r) => r[0]).sort());
    for (const e of attached) expect(e.fixture).toEqual({ name: e.name, descriptionHash: e.descriptionHash });
  });
  it.each(ROWS)("%s (%j) -> its real item matches exactly this entry", (hash, carriers, name, formula, tempHp, living) => {
    const fx = FIXTURE.drains.find((d) => d.hash === hash);
    expect(fx.carriers.map((c) => c.actor).sort()).toEqual([...carriers].sort());
    const found = grabSaveEntryFor(drainItem(hash), entries);
    expect(found).toMatchObject({ ability: "bloodDrain", name, requires: "attachedTo", damage: { formula, type: "untyped" }, untilHealed: { conditionSlug: "drained", value: 1 } });
    expect(found).not.toHaveProperty("save");
    if (tempHp) expect(found.tempHp).toEqual({ when: "always" }); else expect(found).not.toHaveProperty("tempHp");
    if (living) expect(found.livingTarget).toBe(true); else expect(found).not.toHaveProperty("livingTarget");
  });
  it("a changed damage formula, one changed word or another name drops every entry", () => {
    for (const [hash, , , formula] of ROWS) {
      const item = drainItem(hash);
      const text = item.system.description.value;
      const withText = (t) => ({ ...item, system: { ...item.system, description: { value: t } } });
      expect(grabSaveEntryFor(withText(text.replace(/@Damage\[\(?(\d+)d(\d+)/, "@Damage[($1d$20")), entries), `${hash} damage`).toBeNull();
      expect(grabSaveEntryFor(withText(text.replace("[untyped]", "[fire]")), entries), `${hash} type`).toBeNull();
      expect(grabSaveEntryFor(withText(text.replace("attached to", "adjacent to")), entries), `${hash} requirement`).toBeNull();
      expect(grabSaveEntryFor({ ...item, name: "Other Drain" }, entries), `${hash} name`).toBeNull();
    }
  });
  it("attachedTo is for bloodDrain only, and a save beside it is rejected", () => {
    const e = structuredClone(attached[0]);
    const run = (x) => validateGrabSaveTable({ version: 1, entries: [x] }).problems.join("|");
    expect(run(e)).toBe("");
    expect(run({ ...e, ability: "takeRoot" })).toMatch(/attachedTo|takeRoot/);
    expect(run({ ...e, save: "fortitude", dc: 15 })).toMatch(/no save/);
  });
  it("every entry says what attached means, and the offer line names the temporary Hit Points", () => {
    for (const e of attached) {
      expect(e.limitations.join(" "), e.key).toMatch(/attach record/);
      expect(describeGrabSaveOffer(e, "Hero"), e.key).toMatch(/Drained 1 until it is healed/);
    }
  });
});

describe("the offer: only against the creature this one is attached to", () => {
  const entry = attached.find((e) => e.descriptionHash === "0d578a2937b1f2");
  const bee = attached.find((e) => e.descriptionHash === "1b9aa846b16296");
  const mk = (id, over = {}) => ({ id, actor: { name: id, ...over }, isDefeated: false });
  const combatant = { id: "bug", actor: {} };
  const deps = (hostId, extra = {}) => ({ attachedHostId: () => hostId, inReach: () => true, hasCondition: () => false, isLiving: () => true, ...extra });
  it("offers the host and not another creature in reach", () => {
    const pool = [mk("pc"), mk("pc2")];
    expect(grabSaveTargets({ combatant, entry, pool, deps: deps("pc") }).map((t) => t.id)).toEqual(["pc"]);
  });
  it("offers nothing when unattached, when the record is stale (null), when the reader is missing or throws, or when the host is out of the pool, defeated or out of reach", () => {
    const pool = [mk("pc"), mk("pc2")];
    expect(grabSaveTargets({ combatant, entry, pool, deps: deps(null) })).toEqual([]);
    expect(grabSaveTargets({ combatant, entry, pool, deps: { inReach: () => true } })).toEqual([]);
    expect(grabSaveTargets({ combatant, entry, pool, deps: deps(null, { attachedHostId: () => { throw new Error("x"); } }) })).toEqual([]);
    expect(grabSaveTargets({ combatant, entry, pool: [mk("pc2")], deps: deps("pc") })).toEqual([]);
    expect(grabSaveTargets({ combatant, entry, pool: [{ ...mk("pc"), isDefeated: true }], deps: deps("pc") })).toEqual([]);
    expect(grabSaveTargets({ combatant, entry, pool, deps: deps("pc", { inReach: () => false }) })).toEqual([]);
  });
  it("is not offered against a creature that already carries this source's Drained", () => {
    expect(grabSaveTargets({ combatant, entry, pool: [mk("pc")], deps: deps("pc", { alreadyDrained: () => true }) })).toEqual([]);
  });
  it("Drain Fat needs a living host: an undead or construct host is not offered, an unreadable one fails closed", () => {
    const pool = [mk("pc")];
    expect(grabSaveTargets({ combatant, entry: bee, pool, deps: deps("pc") }).map((t) => t.id)).toEqual(["pc"]);
    expect(grabSaveTargets({ combatant, entry: bee, pool, deps: deps("pc", { isLiving: () => false }) })).toEqual([]);
    expect(grabSaveTargets({ combatant, entry: bee, pool, deps: { attachedHostId: () => "pc", inReach: () => true } })).toEqual([]);
  });
  it("does not offer a held creature: the held readers are not consulted for attachedTo", () => {
    const pool = [mk("pc")];
    expect(grabSaveTargets({ combatant, entry, pool, deps: { heldIds: () => ["pc"], hasCondition: () => true, inReach: () => true } })).toEqual([]);
  });
});

describe("the left-out list and the packs", () => {
  it("the eight attached drains left BLOOD_DRAIN_LEFT_OUT for the table", () => {
    const left = new Set(BLOOD_DRAIN_LEFT_OUT.map((x) => x.hash));
    for (const [hash] of ROWS) expect(left.has(hash), hash).toBe(false);
  });
  it.skipIf(!checkPf2eDataDir().ok)("the fixture's eight drains are the packs' own texts, and every pack drain carried by an attacher is an entry", () => {
    const real = bloodDrainPackItems();
    for (const d of FIXTURE.drains) expect(real.find((r) => r.hash === d.hash)?.item.system.description.value, d.hash).toBe(d.item.system.description.value);
    const attachedTexts = real.filter((r) => /Requirements<\/strong> The [^<]*is attached to a/.test(r.item.system.description.value));
    expect(attachedTexts.map((r) => r.hash).sort()).toEqual(ROWS.map((r) => r[0]).sort());
  });
});
