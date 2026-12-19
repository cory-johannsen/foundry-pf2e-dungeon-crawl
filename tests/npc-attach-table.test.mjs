import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import Ajv from "ajv";
import { validateAttachTable, attachEntryFor, attachRiderHandled, ATTACH_LEFT_OUT } from "../scripts/npc-attach.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { FIXTURE, attachItem } from "./helpers/attach-fixture.mjs";
import { attachPackItems } from "./helpers/attach-pack.mjs";

// #2738 Task 1: the six reviewed Attach entries, pinned per item by descriptionHash, through the real matcher, against the plain compendium
// shape (the committed fixture) AND the pinned data checkout's real items.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = load("data/npc-attach-abilities.json");
const { entries, problems } = validateAttachTable(raw);

// hash, carriers, strike slug, offGuard, escapeDc, bleedOnEnd, drain
const ROWS = [
  ["02b3c80c4c9efc", ["Bloodseeker", "Enraged Shrouded Bloodseeker", "Shrouded Bloodseeker"], "barbed-leg", "attacker", null, true, "Blood Drain"],
  ["1440eeb03caca3", ["Barbed Bloodseeker"], "barbed-leg", "attacker", null, true, "Blood Drain"],
  ["01eb1d8c8e1d6d", ["Elite Glass River Midge", "Glass River Midge"], "barbed-leg", "attacker", null, true, "Blood Drain"],
  ["0adb912b5e320f", ["Giant Tick"], "hypostome", "attacker", null, true, "Blood Drain"],
  ["177a0b2179f443", ["Hyacinth Lamprey"], "mandibles", "attacker", null, true, "Drain Water"],
  ["038fa3700e9105", ["Bee Borer"], "chelicerae", "both", 19, false, "Drain Fat"],
];

describe("the shipped attach table", () => {
  it("validates against its schema and the runtime validator, with six entries", () => {
    const schema = load("data/schema/npc-attach-abilities.schema.json");
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(entries.map((e) => e.descriptionHash).sort()).toEqual(ROWS.map((r) => r[0]).sort());
    expect(new Set(entries.map((e) => e.key)).size).toBe(entries.length);
  });
  it.each(ROWS)("%s (%j) -> its real fixture item matches exactly this entry", (hash, carriers, strike, offGuard, escapeDc, bleedOnEnd, drain) => {
    const fx = FIXTURE.attach.find((a) => a.hash === hash);
    expect(fx.carriers.map((c) => c.actor).sort()).toEqual([...carriers].sort());
    const found = attachEntryFor(attachItem(hash), entries);
    expect(found).toMatchObject({ descriptionHash: hash, strike, offGuard, escapeDc, bleedOnEnd, drain });
    // The Strike the entry names really carries the attach effect on every carrier.
    for (const c of fx.carriers) expect(c.strikes.map((s) => s.name.toLowerCase().replace(/ /g, "-")), c.actor).toContain(strike);
    expect(attachRiderHandled(attachItem(hash), entries, { slug: strike })).toBe(true);
    expect(attachRiderHandled(attachItem(hash), entries, { slug: "claws" })).toBe(false);
  });
  it("a changed text, a changed name or a missing item matches nothing", () => {
    for (const [hash] of ROWS) {
      const item = attachItem(hash);
      const text = item.system.description.value;
      expect(attachEntryFor({ ...item, system: { ...item.system, description: { value: text.replace("attach", "attaches") } } }, entries), hash).toBeNull();
      expect(attachEntryFor({ ...item, name: "Other" }, entries), hash).toBeNull();
    }
    expect(attachEntryFor(null, entries)).toBeNull();
    expect(attachEntryFor(attachItem(ROWS[0][0]), [])).toBeNull();
  });
});

describe("the validator", () => {
  const good = () => structuredClone(entries.find((e) => e.offGuard === "attacker"));
  const bee = () => structuredClone(entries.find((e) => e.offGuard === "both"));
  const bad = (e) => validateAttachTable({ entries: [e] }).problems.join("|");
  it("accepts the shipped entries and rejects a table that is not an object with entries", () => {
    expect(validateAttachTable({ entries: [good(), bee()] }).problems).toEqual([]);
    expect(validateAttachTable(null).problems.length).toBe(1);
    expect(validateAttachTable({}).problems.length).toBe(1);
  });
  it("rejects a missing strike, a wrong name, a bad hash, an unknown field and an unknown drain", () => {
    expect(bad({ ...good(), strike: undefined })).toMatch(/strike/);
    expect(bad({ ...good(), name: "Grab" })).toMatch(/name/);
    expect(bad({ ...good(), descriptionHash: "xyz" })).toMatch(/descriptionHash/);
    expect(bad({ ...good(), extra: 1 })).toMatch(/unknown field/);
    expect(bad({ ...good(), drain: "Sip" })).toMatch(/drain/);
  });
  it("rejects an Escape DC on a non-Bee entry, and a bleeding Bee Borer", () => {
    expect(bad({ ...good(), escapeDc: 19 })).toMatch(/escapeDc/);
    expect(bad({ ...bee(), bleedOnEnd: true })).toMatch(/bleed/);
    expect(bad({ ...bee(), escapeDc: null })).toMatch(/escapeDc/);
    expect(bad({ ...good(), bleedOnEnd: false })).toMatch(/bleeds the host/);
  });
  it("drops a duplicate key or pin and keeps the rest", () => {
    const r = validateAttachTable({ entries: [good(), good()] });
    expect(r.entries).toHaveLength(1);
    expect(r.problems.join()).toMatch(/duplicate/);
  });
});

describe("the left-out list and the packs", () => {
  const packs = checkPf2eDataDir().ok ? attachPackItems() : null;
  it.skipIf(!packs)("every pack item named Attach whose Strike has the attach effect is an entry or on the left-out list, and no left-out one matches an entry", () => {
    const covered = new Set([...entries.map((e) => e.descriptionHash), ...ATTACH_LEFT_OUT.map((l) => l.hash)]);
    for (const r of packs) expect(covered.has(r.hash), `${r.name} (${r.hash}) carried by ${r.actors.join(", ")}`).toBe(true);
    for (const l of ATTACH_LEFT_OUT) {
      expect(entries.some((e) => e.descriptionHash === l.hash), l.hash).toBe(false);
      expect(packs.find((r) => r.hash === l.hash)?.actors.sort(), l.hash).toEqual([...l.carriers].sort());
    }
  });
  it.skipIf(!packs)("the fixture's six Attach items and eight drains are the packs' own", () => {
    for (const a of FIXTURE.attach) expect(packs.find((r) => r.hash === a.hash)?.item.system.description.value, a.hash).toBe(a.item.system.description.value);
  });
});
