import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import Ajv from "ajv";
import { validateGrabSaveTable, grabSaveEntryFor, grabSaveTargets, describeGrabSaveOffer, BLOOD_DRAIN_LEFT_OUT } from "../scripts/npc-grab-save.mjs";
import { bloodDrainPackItems } from "./helpers/blood-drain-pack.mjs";

// #2367 Task 2: the eleven Blood Drain entries, pinned per item by descriptionHash, against the real pf2e 8.7.2 items
// read from the pinned data checkout (no hand-built candidates), and the reviewed left-out list.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = load("data/npc-grab-save-abilities.json");
const schema = load("data/schema/npc-grab-save-abilities.schema.json");
const { entries, problems } = validateGrabSaveTable(raw);
const bloodEntries = entries.filter((e) => e.ability === "bloodDrain" && e.requires !== "lastStrike" && e.requires !== "attachedTo" && !e.quickenedMinute); // #2739 owns the two quickenedMinute ones (tests/npc-chupacabra-table.test.mjs); #2368 owns the lastStrike ones (tests/npc-last-strike-blood-drain-table.test.mjs), #2738 the attachedTo ones (tests/npc-attached-drain-table.test.mjs)
const REAL = bloodDrainPackItems();
const real = (hash) => { const r = REAL.find((x) => x.hash === hash); if (!r) throw new Error(`the packs have no item with hash ${hash}`); return r; };

const DEMON_FEY_SORCERER = { when: "targetTraits", traits: ["demon", "fey", "sorcerer"] };
const D1 = { conditionSlug: "drained", value: 1 };
// hash, carried by, ability name, damage, save dc (0 = none), requires, tempHp (undefined = none), drained value, livingTarget
const ROWS = [
  ["1dd623ddc2fec2", ["Giant Leech"], "Blood Drain", "2d4", "piercing", 18, "heldGrabbedOrRestrained", undefined, 1, true],
  ["0c7412e02151e8", ["Alchemy-Gorged Giant Leech", "Giant Leech"], "Blood Drain", "2d4", "untyped", 0, "heldGrabbedOrRestrained", undefined, 1, false],
  ["1877bc6ece5cc3", ["Mandragora"], "Blood Drain", "2d6", "piercing", 21, "heldGrabbedOrRestrained", DEMON_FEY_SORCERER, 1, false],
  ["0bc685dbba5c54", ["Giant Mosquito"], "Blood Drain", "3d6", "piercing", 24, "heldGrabbedOrRestrained", { when: "always" }, 1, false],
  ["05e2c30562b895", ["Bruorsivi Mandragora"], "Blood Drain", "2d6", "untyped", 0, "heldGrabbed", DEMON_FEY_SORCERER, 1, false],
  ["1b5f717ba5ee71", ["Lesser Bruorsivi Mandragora"], "Blood Drain", "1d6", "untyped", 0, "heldGrabbed", DEMON_FEY_SORCERER, 1, false],
  ["14fe03a5c84e45", ["Germinated Mandragora"], "Blood Drain", "1d6", "untyped", 0, "heldGrabbed", DEMON_FEY_SORCERER, 1, false],
  ["0299c683e19fa6", ["Immense Mandragora"], "Blood Drain", "12d6", "untyped", 0, "heldGrabbed", DEMON_FEY_SORCERER, 2, false],
  ["091fb38bad88fd", ["Manananggal"], "Blood Drain", "4d6", "untyped", 0, "heldGrabbed", { when: "always" }, 1, false],
  ["120886e229f00b", ["Bloodsiphon"], "Blood Drain", "4d4", "untyped", 0, "heldGrabbedOrRestrained", { when: "healExcess", heal: 8 }, 1, false],
  ["0bdff90c779d95", ["Mandragora Swarm"], "Blood Drain", "9d6", "untyped", 0, "swarmingBites", DEMON_FEY_SORCERER, 2, false], // #2799: fired by the swarm's own Swarming Bites (tests/mandragora-blood-drain.test.mjs)
  ["0568a3885374a9", ["Wraithvine Offshoot"], "Vitality Drain", "2d6", "untyped", 0, "heldGrabbed", { when: "targetTraits", traits: ["plant"] }, 1, false],
];

describe("the shipped Blood Drain entries match their real pf2e 8.7.2 items through the real matcher", () => {
  it("the table validates against its schema and the runtime validator, and holds twelve bloodDrain entries", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(bloodEntries).toHaveLength(12); // #2799: +1 the Mandragora Swarm's
    expect(bloodEntries.map((e) => e.descriptionHash).sort()).toEqual(ROWS.map((r) => r[0]).sort());
    expect(new Set(entries.map((e) => e.key)).size).toBe(entries.length);
    for (const e of bloodEntries) expect(e.fixture).toEqual({ name: e.name, descriptionHash: e.descriptionHash });
  });
  it.each(ROWS)("%s (%j) -> its real item matches exactly this entry", (hash, carriers, name, formula, type, dc, requires, tempHp, drained, living) => {
    const r = real(hash);
    expect(r.name).toBe(name);
    expect(r.actors.sort()).toEqual([...carriers].sort());
    const found = grabSaveEntryFor(r.item, entries);
    expect(found?.descriptionHash).toBe(hash);
    expect(found).toMatchObject({ ability: "bloodDrain", name, requires, damage: { formula, type }, untilHealed: { conditionSlug: "drained", value: drained } });
    if (dc) expect(found).toMatchObject({ save: "fortitude", dc });
    else { expect(found).not.toHaveProperty("save"); expect(found).not.toHaveProperty("dc"); }
    if (tempHp) expect(found.tempHp).toEqual(tempHp); else expect(found).not.toHaveProperty("tempHp");
    if (living) expect(found.livingTarget).toBe(true); else expect(found).not.toHaveProperty("livingTarget");
  });
  it("a changed damage formula, DC or one word of the text drops every entry", () => {
    for (const [hash, , , formula, , dc] of ROWS) {
      const { item } = real(hash);
      const text = item.system.description.value;
      const withText = (t) => ({ ...item, system: { ...item.system, description: { value: t } } });
      expect(grabSaveEntryFor(withText(text.replace(`[${formula}[`, `[${formula}+1[`).replace(`(${formula}[`, `(${formula}+1[`)), entries), `${hash} damage`).toBeNull();
      if (dc) expect(grabSaveEntryFor(withText(text.replace(`dc:${dc}`, `dc:${dc + 1}`)), entries), `${hash} dc`).toBeNull();
      expect(grabSaveEntryFor(withText(text.replace("blood", "bloods")), entries), `${hash} text`).toBeNull();
      expect(grabSaveEntryFor({ ...item, name: "Other Drain" }, entries), `${hash} name`).toBeNull();
    }
  });
});

describe("limitations", () => {
  it("every entry says Drained is read as any HP rise and that temp HP do not end it; the timed temp-HP texts say the minute is not tracked", () => {
    for (const e of bloodEntries) {
      expect(e.limitations.join(" "), e.key).toMatch(/any amount.*temporary Hit Points are not healing/);
      const text = real(e.descriptionHash).item.system.description.value;
      if (e.tempHp && /for 1 minute|last for 1 minute|that last 1 minute/.test(text)) expect(e.limitations.join(" "), e.key).toMatch(/1-minute duration is not tracked/);
    }
    expect(bloodEntries.filter((e) => /1-minute duration is not tracked/.test((e.limitations ?? []).join(" "))).map((e) => e.descriptionHash).sort()).toEqual(["0bc685dbba5c54", "0bdff90c779d95", "120886e229f00b", "1877bc6ece5cc3"]);
  });
});

describe("the left-out list", () => {
  const leftHashes = BLOOD_DRAIN_LEFT_OUT.map((x) => x.hash);
  it("every left-out item has a hash, a carrier list and a reason, no duplicates", () => {
    expect(BLOOD_DRAIN_LEFT_OUT).toHaveLength(4); // #2799 moved the Mandragora Swarm's into the table; #2370 moved the Middenworm into the table; #2738 moved the eight attached drains into it; #2739 moved Suck Blood and Chupar
    for (const x of BLOOD_DRAIN_LEFT_OUT) {
      expect(x.hash, JSON.stringify(x)).toMatch(/^[0-9a-f]{14}$/);
      expect(x.name.length).toBeGreaterThan(0);
      expect(x.carriers.length).toBeGreaterThan(0);
      expect(x.reason.length).toBeGreaterThan(20);
    }
    expect(new Set(leftHashes).size).toBe(leftHashes.length);
  });
  it("no left-out hash is an entry, and no left-out real item matches any entry (trips if one ever starts to)", () => {
    for (const x of BLOOD_DRAIN_LEFT_OUT) {
      expect(entries.some((e) => e.descriptionHash === x.hash), `${x.name} ${x.hash} is both an entry and left out`).toBe(false);
      const r = real(x.hash);
      expect(r.name).toBe(x.name);
      expect(r.actors.sort(), x.hash).toEqual([...x.carriers].sort());
      expect(grabSaveEntryFor(r.item, entries), `${x.name} (${r.actors}) matched an entry`).toBeNull();
    }
  });
  it("every Blood Drain, Vitality Drain and Blood Draining Bites in the packs is an entry or is left out, with its reason", () => {
    const family = REAL.filter((r) => /^(Blood Drain|Vitality Drain|Blood Draining Bites)$/.test(r.name));
    expect(family.length).toBeGreaterThanOrEqual(25);
    for (const r of family) {
      const entry = entries.some((e) => e.descriptionHash === r.hash && e.name === r.name);
      const left = leftHashes.includes(r.hash);
      expect(entry !== left, `${r.name} (${r.actors}) ${r.hash}: ${entry ? "is both an entry and left out" : "is neither an entry nor left out"}`).toBe(true);
    }
  });
  it("the named groups carry their own reasons", () => {
    const by = (hash) => BLOOD_DRAIN_LEFT_OUT.find((x) => x.hash === hash);
    // #2368 moved the Giant Bloodseeker and the two Void Zombie Blood Drain texts into the table (tests/npc-last-strike-blood-drain-table.test.mjs)
    for (const h of ["083bce9dc1bce0", "0a5b5654c12098", "1ed493e2c1ce14"]) expect(by(h), h).toBeUndefined();
    expect(by("0a2e57272b2f16").reason).toMatch(/event-history.*#1688/); // Feed on Blood: already modeled, so not a second entry here
    expect(by("1dee101cbaa912").reason).toMatch(/Doomed/); // Skulltaker Vitality Drain
    expect(by("15ff33790249f8").reason).toMatch(/area/i); // Brood Leech Swarm
    expect(by("18c0590255cac0").reason).toMatch(/area/i); // Bloodseeker Swarm
    expect(by("19783141553804"), "Middenworm").toBeUndefined(); // #2370 moved it into the table (tests/npc-middenworm-drain-table.test.mjs)
    expect(by("0bdff90c779d95"), "Mandragora Swarm").toBeUndefined(); // #2799 moved it into the table (tests/mandragora-blood-drain.test.mjs)
    // #2738 moved the eight attached drains (Blood Drain x6, Drain Water, Drain Fat) into the table (tests/npc-attached-drain-table.test.mjs)
    for (const h of ["0d578a2937b1f2", "1f1f468603ed4a", "08eaf390997c12", "178e46afc24d21", "1a12f945ddfa27", "0c677fc206e35b", "1b9df8b0401331", "1b9aa846b16296"]) expect(by(h), h).toBeUndefined();
    // #2739 moved Suck Blood and Chupar into the table (tests/npc-chupacabra-table.test.mjs)
    for (const h of ["1213d56b4d56cd", "068bdbfa36fbbb"]) expect(by(h), h).toBeUndefined();
  });
});

describe("validation of the new fields", () => {
  const good = () => structuredClone(raw.entries.find((e) => e.ability === "bloodDrain" && e.save));
  const goodNoSave = () => structuredClone(raw.entries.find((e) => e.ability === "bloodDrain" && !e.save && e.tempHp));
  const run = (e) => validateGrabSaveTable({ version: 1, entries: [e] });
  it("accepts the shipped shapes", () => {
    expect(run(good()).problems).toEqual([]);
    expect(run(goodNoSave()).problems).toEqual([]);
  });
  it.each([
    ["a save without a dc", () => { const e = good(); delete e.dc; return e; }],
    ["a dc without a save", () => { const e = goodNoSave(); e.dc = 20; return e; }],
    ["an unknown tempHp.when", () => { const e = goodNoSave(); e.tempHp = { when: "sometimes" }; return e; }],
    ["targetTraits without traits", () => { const e = goodNoSave(); e.tempHp = { when: "targetTraits", traits: [] }; return e; }],
    ["healExcess without heal", () => { const e = goodNoSave(); e.tempHp = { when: "healExcess" }; return e; }],
    ["an unknown field in tempHp", () => { const e = goodNoSave(); e.tempHp = { when: "always", extra: 1 }; return e; }],
    ["a bloodDrain without untilHealed", () => { const e = good(); delete e.untilHealed; return e; }],
    ["an untilHealed condition other than drained", () => { const e = good(); e.untilHealed.conditionSlug = "enfeebled"; return e; }],
    ["an untilHealed value of 3", () => { const e = good(); e.untilHealed.value = 3; return e; }],
    ["a bloodDrain with the takeRoot riders", () => { const e = good(); e.onFail = { conditionSlug: "drained", start: 1, killAt: 5 }; return e; }],
    ["a bloodDrain with the wide requirement", () => { const e = good(); e.requires = "grabbedParalyzedRestrainedUnconsciousOrWilling"; return e; }],
    ["untilHealed on takeRoot", () => { const e = structuredClone(raw.entries.find((x) => x.ability === "takeRoot")); e.untilHealed = { conditionSlug: "drained", value: 1 }; return e; }],
    ["tempHp on crushChitin", () => { const e = structuredClone(raw.entries.find((x) => x.ability === "crushChitin")); e.tempHp = { when: "always" }; return e; }],
    ["a takeRoot with heldGrabbed", () => { const e = structuredClone(raw.entries.find((x) => x.ability === "takeRoot")); e.requires = "heldGrabbed"; return e; }],
    ["a non-boolean livingTarget", () => { const e = good(); e.livingTarget = "yes"; return e; }],
  ])("rejects %s, dropping the entry with a problem", (_n, make) => {
    const r = run(make());
    expect(r.entries).toEqual([]);
    expect(r.problems.length).toBeGreaterThan(0);
  });
  it("the JSON schema rejects the same shapes", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    const withEntry = (e) => ({ version: 1, entries: [e] });
    const e1 = good(); delete e1.dc;
    expect(validate(withEntry(e1))).toBe(false);
    const e2 = goodNoSave(); e2.tempHp = { when: "sometimes" };
    expect(validate(withEntry(e2))).toBe(false);
    const e3 = good(); e3.untilHealed.value = 3;
    expect(validate(withEntry(e3))).toBe(false);
  });
});

describe("the offer rule for the new requirements", () => {
  const entryOf = (hash) => entries.find((e) => e.descriptionHash === hash);
  const actor = (...slugs) => ({ slugs, traits: new Set(), system: { traits: { value: [] } } });
  const target = (id, ...slugs) => ({ id, actor: actor(...slugs), isDefeated: false });
  const user = { id: "u1" };
  const deps = (held, extra = {}) => ({ heldIds: () => held, hasCondition: (a, slug) => a.slugs.includes(slug), inReach: () => true, isLiving: () => true, ...extra });
  const ids = (e, pool, d) => grabSaveTargets({ combatant: user, entry: e, pool, deps: d }).map((t) => t.id);

  it("heldGrabbed offers only a creature the user holds that carries Grabbed: Restrained alone is excluded", () => {
    const e = entryOf("0299c683e19fa6"); // Immense Mandragora
    const pool = [target("g", "grabbed"), target("r", "restrained"), target("both", "grabbed", "restrained")];
    expect(ids(e, pool, deps(["g", "r", "both"]))).toEqual(["g", "both"]);
  });
  it("heldGrabbedOrRestrained offers a held Grabbed or Restrained creature", () => {
    const e = entryOf("0bc685dbba5c54"); // Giant Mosquito
    const pool = [target("g", "grabbed"), target("r", "restrained"), target("none")];
    expect(ids(e, pool, deps(["g", "r", "none"]))).toEqual(["g", "r"]);
  });
  it("a creature grabbed by someone else, or whose holder is unreadable, is never offered", () => {
    const e = entryOf("0bc685dbba5c54");
    const pool = [target("g", "grabbed")];
    expect(ids(e, pool, deps([]))).toEqual([]);
    expect(ids(e, pool, { ...deps([]), heldIds: undefined })).toEqual([]); // unreadable holder: fails closed
  });
  it("SEVERAL CAPTIVES: with two held creatures, the drain is offered against either, never against 'the' captive", () => {
    const e = entryOf("0bc685dbba5c54");
    const pool = [target("a", "grabbed"), target("b", "restrained"), target("c", "grabbed")];
    expect(ids(e, pool, deps(["a", "b"]))).toEqual(["a", "b"]); // c is held by someone else
    expect(ids(e, pool, deps(["b", "c"]))).toEqual(["b", "c"]);
  });
  it("the Giant Leech (Monster Core 2) needs a living target: an undead or construct is excluded, an unreadable one fails closed", () => {
    const e = entryOf("1dd623ddc2fec2");
    expect(e.livingTarget).toBe(true);
    const pool = [target("alive", "grabbed"), target("dead", "grabbed")];
    const isLiving = (a) => a !== pool[1].actor;
    expect(ids(e, pool, deps(["alive", "dead"], { isLiving }))).toEqual(["alive"]);
    expect(ids(e, pool, deps(["alive", "dead"], { isLiving: undefined }))).toEqual([]);
    // another entry never asks
    expect(ids(entryOf("0bc685dbba5c54"), pool, deps(["alive", "dead"], { isLiving: undefined }))).toEqual(["alive", "dead"]);
  });
  it("a target already carrying this source's Drained until healed is not offered; a different target still is", () => {
    const e = entryOf("0bc685dbba5c54");
    const pool = [target("a", "grabbed"), target("b", "grabbed")];
    expect(ids(e, pool, deps(["a", "b"], { alreadyDrained: (_u, t) => t.id === "a" }))).toEqual(["b"]);
  });
  it("describeGrabSaveOffer reads for a save entry and a no-save entry", () => {
    expect(describeGrabSaveOffer(entryOf("0bc685dbba5c54"), "Hero")).toMatch(/Hero takes 3d6 piercing damage \(basic Fortitude DC 24\).*Drained 1 until it is healed.*temporary Hit Points equal to the damage/s);
    const flat = describeGrabSaveOffer(entryOf("0299c683e19fa6"), "Hero");
    expect(flat).toMatch(/Hero takes 12d6 untyped damage/);
    expect(flat).not.toMatch(/Fortitude/);
    expect(flat).toMatch(/Drained 2 until it is healed/);
    expect(flat).toMatch(/demon, fey, sorcerer/);
    expect(describeGrabSaveOffer(entryOf("120886e229f00b"), "Hero")).toMatch(/regains 8 HP.*excess.*temporary/s);
    expect(describeGrabSaveOffer(entryOf("1dd623ddc2fec2"), "Hero")).not.toMatch(/temporary/);
  });
});
