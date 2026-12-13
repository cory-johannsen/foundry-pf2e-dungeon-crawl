import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import Ajv from "ajv";
import { validateGrabSaveTable, grabSaveEntryFor } from "../scripts/npc-grab-save.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { hasBlood, lastStrikeTargetId } from "../scripts/blood-target.mjs";
import { bloodDrainPackItems } from "./helpers/blood-drain-pack.mjs";
import { FEED_ENTRY } from "./helpers/feed-on-blood-entry.mjs";

// #2368 mutation survivors: guards the earlier tests only reached through a changed descriptionHash.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = load("data/npc-grab-save-abilities.json");
const schema = load("data/schema/npc-grab-save-abilities.schema.json");
const { entries } = validateGrabSaveTable(raw);
const REAL = bloodDrainPackItems();
const real = (hash) => REAL.find((x) => x.hash === hash);
const FEED = "0a2e57272b2f16", ADVENTURER = "1ed493e2c1ce14", SEEKER = "083bce9dc1bce0";

/** An item with edited text AND an entry re-pinned to the edited text's hash, so only the enricher cross-check can drop it. */
const repinned = (hash, entry, edit) => {
  const { item } = real(hash);
  const html = edit(item.system.description.value);
  expect(html).not.toBe(item.system.description.value);
  return [{ ...item, system: { ...item.system, description: { value: html } } }, { ...entry, descriptionHash: descriptionHash(html) }];
};

describe("grabSaveEntryFor cross-checks the enrichers even when the text hash matches (#2368)", () => {
  it("a damage-free entry (Feed on Blood) is dropped when its text also carries a damage enricher", () => {
    const [item, entry] = repinned(FEED, FEED_ENTRY, (h) => h + " @Damage[2d4[bleed]]");
    expect(grabSaveEntryFor(item, [entry])).toBeNull();
  });
  it("a damage-free entry is dropped when the text has no healing enricher", () => {
    const [item, entry] = repinned(FEED, FEED_ENTRY, (h) => h.replace("@Damage[4[healing]]", "4 Hit Points"));
    expect(grabSaveEntryFor(item, [entry])).toBeNull();
  });
  it("a damage-free entry is dropped when the healing enricher's amount is not the entry's selfHeal", () => {
    const [item, entry] = repinned(FEED, FEED_ENTRY, (h) => h.replace("@Damage[4[healing]]", "@Damage[5[healing]]"));
    expect(grabSaveEntryFor(item, [entry])).toBeNull();
  });
  it("a damage entry is dropped when the damage enricher's formula or type differs from the entry's", () => {
    const e = entries.find((x) => x.descriptionHash === ADVENTURER);
    const [item, entry] = repinned(ADVENTURER, e, (h) => h.replace("[2d4[", "[2d6["));
    expect(grabSaveEntryFor(item, [entry])).toBeNull();
    const [item2, entry2] = repinned(ADVENTURER, e, (h) => h.replace("bleed]]", "fire]]"));
    expect(grabSaveEntryFor(item2, [entry2])).toBeNull();
  });
});

describe("hasBlood: the live Immunity's own test() decides, and a throwing row fails closed (#2368)", () => {
  const actor = (rows) => ({ attributes: { immunities: rows } });
  it("a row whose test() throws is unreadable, so no blood", () => {
    expect(hasBlood(actor([{ type: "poison", exceptions: [], test() { throw new Error("x"); } }]))).toBe(false);
  });
  it("test() overrides the row's type: type bleed with test false keeps the blood, an unrelated type with test true loses it", () => {
    expect(hasBlood(actor([{ type: "bleed", exceptions: [], test: () => false }]))).toBe(true);
    expect(hasBlood(actor([{ type: "poison", exceptions: [], test: () => true }]))).toBe(false);
  });
});

describe("lastStrikeTargetId with a record that has no targetId (#2368)", () => {
  it("gives null, not undefined", () => {
    const strike = { limb: "proboscis", hit: true, degree: "success", dealtDamage: true, damageTypes: [], anyHit: true, allHit: true };
    expect(lastStrikeTargetId({ type: "npcStrike", index: 1, strike }, "proboscis")).toBeNull();
  });
});

describe("the JSON schema rejects the lastStrike-only and new-field shapes itself (#2368)", () => {
  const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
  const good = (hash) => structuredClone(hash === FEED ? FEED_ENTRY : raw.entries.find((e) => e.descriptionHash === hash));
  const held = () => structuredClone(raw.entries.find((x) => x.ability === "bloodDrain" && x.requires === "heldGrabbed"));
  const ok = (e) => validate({ version: 1, entries: [e] });
  it.each([
    ["lastStrike on a held-target entry", () => { const e = held(); e.lastStrike = { limb: "fangs" }; return e; }],
    ["bloodTarget on a held-target entry", () => { const e = held(); e.bloodTarget = true; return e; }],
    ["selfHeal with an extra field", () => { const e = good(FEED); e.selfHeal.extra = 1; return e; }],
    ["selfHeal of 0", () => { const e = good(FEED); e.selfHeal.amount = 0; return e; }],
    ["a condition other than drained", () => { const e = good(SEEKER); e.condition.slug = "enfeebled"; return e; }],
    ["a condition value of 0", () => { const e = good(SEEKER); e.condition.value = 0; return e; }],
    ["a condition with an extra field", () => { const e = good(SEEKER); e.condition.extra = 1; return e; }],
    ["an empty limb", () => { const e = good(ADVENTURER); e.lastStrike.limb = ""; return e; }],
    ["an extra lastStrike field", () => { const e = good(ADVENTURER); e.lastStrike.extra = 1; return e; }],
    ["a lastStrike entry with a save", () => { const e = good(ADVENTURER); e.save = "fortitude"; e.dc = 20; return e; }],
    ["no damage on a non-bloodDrain ability", () => { const e = structuredClone(raw.entries.find((x) => x.ability === "takeRoot")); delete e.damage; return e; }],
    ["selfHeal on takeRoot", () => { const e = structuredClone(raw.entries.find((x) => x.ability === "takeRoot")); e.selfHeal = { amount: 4 }; return e; }],
    ["condition on crushChitin", () => { const e = structuredClone(raw.entries.find((x) => x.ability === "crushChitin")); e.condition = { slug: "drained", value: 1 }; return e; }],
  ])("rejects %s", (_n, make) => {
    expect(ok(make())).toBe(false);
  });
});
