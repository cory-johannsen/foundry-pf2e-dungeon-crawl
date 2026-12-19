import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import Ajv from "ajv";
import { validateGrabSaveTable, grabSaveEntryFor, grabSaveTargets, describeGrabSaveOffer } from "../scripts/npc-grab-save.mjs";
import { lastStrikeTargetId } from "../scripts/blood-target.mjs";
import { bloodDrainPackItems } from "./helpers/blood-drain-pack.mjs";
import { FEED_ENTRY } from "./helpers/feed-on-blood-entry.mjs";

// #2368: the four last-action Blood Drain entries, pinned per item by descriptionHash against the REAL pf2e 8.7.2 items
// (read from the pinned data checkout), through the real validator, matcher and offer rule. Feed on Blood is already modeled by the
// event-history table (#1688), so it is NOT a table entry; FEED_ENTRY is the synthetic copy that exercises the same capabilities.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = load("data/npc-grab-save-abilities.json");
const schema = load("data/schema/npc-grab-save-abilities.schema.json");
const { entries, problems } = validateGrabSaveTable(raw);
const mine = entries.filter((e) => e.requires === "lastStrike" && e.ability === "bloodDrain"); // #2792, #2794, #2795 own the three lastStrikeFollowup entries (last-strike-followups-table.test.mjs)
const REAL = bloodDrainPackItems();
const real = (hash) => { const r = REAL.find((x) => x.hash === hash); if (!r) throw new Error(`the packs have no item with hash ${hash}`); return r; };

const ADVENTURER = "1ed493e2c1ce14", BUSOBORN = "0a5b5654c12098", FEED = "0a2e57272b2f16", SEEKER = "083bce9dc1bce0";
const entryOf = (hash) => (hash === FEED ? FEED_ENTRY : entries.find((e) => e.descriptionHash === hash));

describe("the three entries match their real pf2e 8.7.2 items", () => {
  it("the table validates against its schema and the runtime validator, and holds exactly the three lastStrike entries", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(mine.map((e) => e.descriptionHash).sort()).toEqual([ADVENTURER, BUSOBORN, SEEKER].sort());
    expect(validateGrabSaveTable({ version: 1, entries: [FEED_ENTRY] }).problems).toEqual([]);
    const eventHistory = load("data/npc-event-history-abilities.json").entries.map((e) => e.descriptionHash);
    for (const e of entries) expect(eventHistory, `${e.name} ${e.descriptionHash} is offered by two tables`).not.toContain(e.descriptionHash);
    expect(eventHistory).toContain(FEED);
    for (const e of mine) expect(e.fixture).toEqual({ name: e.name, descriptionHash: e.descriptionHash });
    for (const e of mine) { expect(e).not.toHaveProperty("save"); expect(e).not.toHaveProperty("dc"); }
  });
  it.each([
    [ADVENTURER, "Blood Drain", ["Void Zombie Adventurer", "Void Zombie Explorer"], "feeding-tendril"],
    [BUSOBORN, "Blood Drain", ["Busoborn Void Zombie"], "feeding-tendril"],
    [SEEKER, "Blood Drain", ["Giant Bloodseeker"], "proboscis"],
  ])("%s (%s, %j) -> its real item matches exactly this entry, limb %s", (hash, name, carriers, limb) => {
    const r = real(hash);
    expect(r.name).toBe(name);
    expect(r.actors.sort()).toEqual([...carriers].sort());
    const found = grabSaveEntryFor(r.item, entries);
    expect(found?.descriptionHash).toBe(hash);
    expect(found).toMatchObject({ ability: "bloodDrain", name, requires: "lastStrike", lastStrike: { limb } });
  });
  it("Blood Drain (Adventurer, Explorer, Busoborn): 2d4 bleed, Drained 1 until healed only if it took damage, no blood test, no self effect", () => {
    for (const hash of [ADVENTURER, BUSOBORN]) {
      const e = entryOf(hash);
      expect(e).toMatchObject({ damage: { formula: "2d4", type: "bleed" }, untilHealed: { conditionSlug: "drained", value: 1, when: "damaged" } });
      for (const k of ["bloodTarget", "tempHp", "selfHeal", "condition"]) expect(e, `${hash} ${k}`).not.toHaveProperty(k);
    }
  });
  it("Feed on Blood is NOT in the table: its real item matches no shipped entry (event-history owns it), but matches the synthetic copy", () => {
    const r = real(FEED);
    expect(grabSaveEntryFor(r.item, entries)).toBeNull();
    expect(grabSaveEntryFor(r.item, [FEED_ENTRY])?.descriptionHash).toBe(FEED);
  });
  it("the synthetic Feed on Blood copy: no damage, heals 4, Drained 1 until healed always", () => {
    const e = entryOf(FEED);
    expect(e).not.toHaveProperty("damage");
    expect(e).toMatchObject({ selfHeal: { amount: 4 }, untilHealed: { conditionSlug: "drained", value: 1, when: "always" } });
    for (const k of ["bloodTarget", "tempHp", "condition"]) expect(e).not.toHaveProperty(k);
  });
  it("Giant Bloodseeker: 2d4 untyped, temp HP equal to the damage, the PLAIN Drained 1 (no until-healed), only against a target with blood", () => {
    const e = entryOf(SEEKER);
    expect(e).toMatchObject({ damage: { formula: "2d4", type: "untyped" }, tempHp: { when: "always" }, condition: { slug: "drained", value: 1 }, bloodTarget: true });
    for (const k of ["untilHealed", "selfHeal"]) expect(e).not.toHaveProperty(k);
  });
  it("a changed damage, heal, text or name drops each entry", () => {
    const all = [...entries, FEED_ENTRY];
    for (const hash of [ADVENTURER, BUSOBORN, FEED, SEEKER]) {
      const { item } = real(hash);
      const text = item.system.description.value;
      const withText = (t) => ({ ...item, system: { ...item.system, description: { value: t } } });
      expect(grabSaveEntryFor(withText(text.replace("blood", "bloods")), all), `${hash} text`).toBeNull();
      expect(grabSaveEntryFor({ ...item, name: "Other Drain" }, all), `${hash} name`).toBeNull();
    }
    for (const hash of [ADVENTURER, BUSOBORN, SEEKER]) {
      const { item } = real(hash);
      const text = item.system.description.value.replace("[2d4[", "[2d4+1[");
      expect(grabSaveEntryFor({ ...item, system: { ...item.system, description: { value: text } } }, entries), `${hash} damage`).toBeNull();
    }
    const feed = real(FEED).item;
    const text = feed.system.description.value;
    // the heal amount is cross-checked against the item's own @Damage[4[healing]] ... and a stray damage enricher drops it
    expect(grabSaveEntryFor({ ...feed, system: { ...feed.system, description: { value: text.replace("@Damage[4[healing]]", "@Damage[5[healing]]") } } }, [FEED_ENTRY])).toBeNull();
    expect(grabSaveEntryFor({ ...feed, system: { ...feed.system, description: { value: text.replace("@Damage[4[healing]]", "@Damage[2d4[bleed]]") } } }, [FEED_ENTRY])).toBeNull();
  });
  it("Adventurer and Explorer carry the one text, so both match the one entry", () => {
    const r = real(ADVENTURER);
    expect(r.actors).toContain("Void Zombie Adventurer");
    expect(r.actors).toContain("Void Zombie Explorer");
    expect(mine.filter((e) => e.descriptionHash === ADVENTURER)).toHaveLength(1);
  });
});

describe("limitations", () => {
  it("each entry names the previous-action rule as read from the turn state; Bloodseeker also names the blood reading", () => {
    for (const e of mine) expect(e.limitations.join(" "), e.key).toMatch(/previous action|last action/i);
    expect(entryOf(SEEKER).limitations.join(" ")).toMatch(/not immune to bleed/);
    expect(entryOf(SEEKER).limitations.join(" ")).toMatch(/does not end on healing|no end|plain/i);
  });
});

describe("validation of the new fields", () => {
  const good = (hash = ADVENTURER) => structuredClone(hash === FEED ? FEED_ENTRY : raw.entries.find((e) => e.descriptionHash === hash));
  const run = (e) => validateGrabSaveTable({ version: 1, entries: [e] });
  it("accepts the shipped shapes", () => {
    for (const h of [ADVENTURER, BUSOBORN, FEED, SEEKER]) expect(run(good(h)).problems, h).toEqual([]);
  });
  it.each([
    ["lastStrike without a limb", () => { const e = good(); delete e.lastStrike; return e; }],
    ["an empty limb", () => { const e = good(); e.lastStrike = { limb: "" }; return e; }],
    ["an unknown lastStrike field", () => { const e = good(); e.lastStrike.extra = 1; return e; }],
    ["lastStrike on a held-target entry", () => { const e = structuredClone(raw.entries.find((x) => x.ability === "bloodDrain" && x.requires === "heldGrabbed")); e.lastStrike = { limb: "fangs" }; return e; }],
    ["bloodTarget on a held-target entry", () => { const e = structuredClone(raw.entries.find((x) => x.ability === "bloodDrain" && x.requires === "heldGrabbed")); e.bloodTarget = true; return e; }],
    ["bloodTarget: false", () => { const e = good(SEEKER); e.bloodTarget = false; return e; }],
    ["a bloodDrain with neither untilHealed nor condition", () => { const e = good(SEEKER); delete e.condition; return e; }],
    ["a bloodDrain with both untilHealed and condition", () => { const e = good(SEEKER); e.untilHealed = { conditionSlug: "drained", value: 1 }; return e; }],
    ["a bloodDrain with neither damage nor selfHeal", () => { const e = good(FEED); delete e.selfHeal; return e; }],
    ["no damage on a non-bloodDrain ability", () => { const e = structuredClone(raw.entries.find((x) => x.ability === "takeRoot")); delete e.damage; return e; }],
    ["an unknown untilHealed.when", () => { const e = good(); e.untilHealed.when = "sometimes"; return e; }],
    ["selfHeal of 0", () => { const e = good(FEED); e.selfHeal = { amount: 0 }; return e; }],
    ["selfHeal with an extra field", () => { const e = good(FEED); e.selfHeal.extra = 1; return e; }],
    ["a condition other than drained", () => { const e = good(SEEKER); e.condition.slug = "enfeebled"; return e; }],
    ["a condition value of 0", () => { const e = good(SEEKER); e.condition.value = 0; return e; }],
    ["selfHeal on takeRoot", () => { const e = structuredClone(raw.entries.find((x) => x.ability === "takeRoot")); e.selfHeal = { amount: 4 }; return e; }],
    ["condition on crushChitin", () => { const e = structuredClone(raw.entries.find((x) => x.ability === "crushChitin")); e.condition = { slug: "drained", value: 1 }; return e; }],
    ["lastStrike requires with a save", () => { const e = good(); e.save = "fortitude"; e.dc = 20; return e; }],
  ])("rejects %s, dropping the entry with a problem", (_n, make) => {
    const r = run(make());
    expect(r.entries).toEqual([]);
    expect(r.problems.length).toBeGreaterThan(0);
  });
  it("the JSON schema rejects the main shapes too", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    const withEntry = (e) => ({ version: 1, entries: [e] });
    const a = good(); delete a.lastStrike;
    expect(validate(withEntry(a))).toBe(false);
    const b = good(SEEKER); b.untilHealed = { conditionSlug: "drained", value: 1 };
    expect(validate(withEntry(b))).toBe(false);
    const c = good(); c.untilHealed.when = "sometimes";
    expect(validate(withEntry(c))).toBe(false);
    const d = good(FEED); delete d.selfHeal;
    expect(validate(withEntry(d))).toBe(false);
    expect(validate(withEntry(good(FEED))), JSON.stringify(validate.errors)).toBe(true);
    const e = good(SEEKER); e.bloodTarget = false;
    expect(validate(withEntry(e))).toBe(false);
  });
});

describe("the offer rule (grabSaveTargets)", () => {
  // The LIVE shape of the previous-action record (recordLastAction): the Strike action's slug is the sluggified name.
  const strike = (over = {}) => ({ limb: "feeding-tendril", targetId: "t1", hit: true, degree: "success", dealtDamage: true, damageTypes: ["piercing"], anyHit: true, allHit: true, ...over });
  const record = (over = {}, type = "npcStrike") => ({ type, index: 1, strike: strike(over) });
  const mk = (id, extra = {}) => ({ id, actor: { id }, isDefeated: false, ...extra });
  const user = { id: "u1" };
  const make = (last, { hasBlood = () => true, inReach = () => true } = {}) => ({
    heldIds: () => [], hasCondition: () => false, inReach, hasBlood,
    lastStrikeTarget: (c, entry) => lastStrikeTargetId(last, entry.lastStrike.limb),
  });
  const ids = (hash, pool, deps) => grabSaveTargets({ combatant: user, entry: entryOf(hash), pool, deps }).map((t) => t.id);
  const POOL = () => [mk("t1"), mk("t2")];

  it.each([[ADVENTURER], [BUSOBORN], [FEED]])("%s is offered only against the creature the feeding-tendril Strike hit", (hash) => {
    expect(ids(hash, POOL(), make(record()))).toEqual(["t1"]);
  });
  it("the Giant Bloodseeker is offered after a hitting proboscis Strike, against that creature only", () => {
    expect(ids(SEEKER, POOL(), make(record({ limb: "proboscis" })))).toEqual(["t1"]);
  });
  it.each([
    ["a miss", record({ hit: false, degree: "failure", dealtDamage: false })],
    ["a Strike with another limb", record({ limb: "fist" })],
    ["a Stride", { type: "stride", index: 1, strike: null }],
    ["no record", null],
    ["a record with no target", record({ targetId: null })],
    ["an earlier non-Strike (the Blood Drain itself leaves no Strike)", { type: "other", index: 2, strike: null }],
  ])("not offered after %s", (_n, last) => {
    for (const h of [ADVENTURER, BUSOBORN, FEED]) expect(ids(h, POOL(), make(last)), h).toEqual([]);
    expect(ids(SEEKER, POOL(), make(last)), "seeker").toEqual([]);
  });
  it("the proboscis does not satisfy the zombies' feeding tendril and vice versa", () => {
    expect(ids(ADVENTURER, POOL(), make(record({ limb: "proboscis" })))).toEqual([]);
    expect(ids(SEEKER, POOL(), make(record({ limb: "feeding-tendril" })))).toEqual([]);
  });
  it("a defeated, absent or out-of-reach Strike target is not offered", () => {
    expect(ids(ADVENTURER, [mk("t1", { isDefeated: true }), mk("t2")], make(record()))).toEqual([]);
    expect(ids(ADVENTURER, [mk("t2")], make(record()))).toEqual([]); // t1 is not in the pool of opponents
    expect(ids(ADVENTURER, POOL(), make(record(), { inReach: () => false }))).toEqual([]);
  });
  it("an unreadable previous action (no reader at all, or one that throws) is not offered", () => {
    const d = make(record());
    expect(ids(ADVENTURER, POOL(), { ...d, lastStrikeTarget: undefined })).toEqual([]);
    expect(ids(ADVENTURER, POOL(), { ...d, lastStrikeTarget: () => { throw new Error("x"); } })).toEqual([]);
  });
  it("the Bloodseeker needs a target with blood: a bloodless target, a missing reader and a reader that throws all refuse; the zombies ignore blood", () => {
    const last = record({ limb: "proboscis" });
    expect(ids(SEEKER, POOL(), make(last, { hasBlood: () => false }))).toEqual([]);
    expect(ids(SEEKER, POOL(), { ...make(last), hasBlood: undefined })).toEqual([]);
    expect(ids(SEEKER, POOL(), make(last, { hasBlood: () => { throw new Error("x"); } }))).toEqual([]);
    for (const h of [ADVENTURER, BUSOBORN, FEED]) expect(ids(h, POOL(), make(record(), { hasBlood: () => false })), h).toEqual(["t1"]);
  });
  it("a target already Drained until healed by this source is not offered again (Void Zombie); the Bloodseeker's plain Drained has no such check", () => {
    const d = { ...make(record()), alreadyDrained: () => true };
    expect(ids(ADVENTURER, POOL(), d)).toEqual([]);
    expect(ids(FEED, POOL(), d)).toEqual([]);
    expect(ids(SEEKER, POOL(), { ...make(record({ limb: "proboscis" })), alreadyDrained: () => true })).toEqual(["t1"]);
  });
  it("describeGrabSaveOffer names the Strike followed, the damage, the Drained and the HP gained", () => {
    const t = describeGrabSaveOffer;
    expect(t(entryOf(ADVENTURER), "Hero")).toMatch(/Hero takes 2d4 bleed damage.*feeding-tendril Strike.*if damaged it is Drained 1 until it is healed/s);
    expect(t(entryOf(FEED), "Hero")).toMatch(/feeding-tendril Strike.*Drained 1 until it is healed.*regains 4 HP/s);
    expect(t(entryOf(FEED), "Hero")).not.toMatch(/takes/);
    expect(t(entryOf(FEED), "Hero")).not.toMatch(/if damaged/);
    expect(t(entryOf(SEEKER), "Hero")).toMatch(/Hero takes 2d4 untyped damage.*proboscis Strike.*becomes Drained 1.*temporary Hit Points equal to the damage/s);
    expect(t(entryOf(SEEKER), "Hero")).not.toMatch(/until it is healed/);
  });
});
