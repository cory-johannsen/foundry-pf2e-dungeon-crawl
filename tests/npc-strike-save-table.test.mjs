import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { loadStrikeSaveTable, getStrikeSaveTable, setStrikeSaveTable, validateStrikeSaveTable, strikeSaveEntryFor, describeStrikeSave, earlierHitOk } from "../scripts/npc-strike-save.mjs";

// #2379: the reviewed table of Strike-with-a-save abilities, pinned per item by descriptionHash, checked against the REAL pf2e
// 8.7.2 items (tests/fixtures/npc-strike-save-slice.json: every carrier of the twelve abilities). A row that disagrees with its
// item's own text (DC, save, outcome values, trigger wording, holders) fails here.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-strike-save-slice.json").entries;
const raw = load("data/npc-strike-save-abilities.json");
const schema = load("data/schema/npc-strike-save-abilities.schema.json");
const { entries, problems } = validateStrikeSaveTable(raw);

const plain = (html) => String(html).replace(/@UUID\[[^\]]*\]\{([^}]*)\}/g, "$1").replace(/@UUID\[[^\]]*Item\.([A-Za-z]+)\]/g, "$1").replace(/@Check\[([a-z]+)\|dc:(\d+)[^\]]*\]/g, "$1 DC $2").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const carriers = (hash) => slice.filter((f) => f.descriptionHash === hash);
const itemOf = (f, desc = f.item.system.description.value) => ({ name: f.name, system: { description: { value: desc } } });

// hash -> { key, carriers, text that must occur in every carrier's real text, and what the row must say }
const EXPECT = {
  "1b77a1eba70b48": { holders: ["Gurgist Mauler"], family: "strike", limb: null, save: ["fortitude", 23], text: ["makes a melee Strike", "additional 1d8 precision damage", "fortitude DC 23", "Clumsy 2 for 1 minute"] },
  "1e61147a6dbddd": { holders: ["Harmona"], family: "strike", limb: "beak", save: ["fortitude", 30], text: ["makes a beak Strike", "On a hit", "fortitude DC 30", "Stunned 1", "Stunned 2 on a critical failure", "Fly up to half their fly Speed"] },
  "0009b6516362b5": { holders: ["Fetch Behemoth"], family: "strike", limb: "rock", save: ["reflex", 26], text: ["rock Strike", "A creature hit by the Strike", "reflex DC 26", "Prone"] },
  "045125379d61d1": { holders: ["Stone Giant"], family: "strike", limb: "rock", save: ["reflex", 26], text: ["rock Strike", "A creature hit by the Strike", "reflex DC 26", "Prone"] },
  "0a2420eaf39194": { holders: ["Caligni Vanguard"], family: "strike", limb: null, save: ["fortitude", 19], text: ["makes a melee Strike", "If the Strike hits", "fortitude DC 19", "Blinded until the end of its next turn"] },
  "1f3bc2144b09dd": { holders: ["Operatic Emissary", "Tabellia"], family: "strike", limb: null, save: ["fortitude", 34], text: ["hit a foe earlier this turn with a weapon Strike", "makes a weapon Strike against the foe", "fortitude DC 34", "Stunned 1", "Stunned 2 on a critical failure"] },
  "1f897e71e0ec6c": { holders: ["Ulressia The Blessed"], family: "strike", limb: null, save: ["fortitude", 41], text: ["hit a foe earlier this turn with a weapon Strike", "makes a weapon Strike against the foe", "fortitude DC 41", "Stunned 1", "Stunned 2 instead"] },
  "1beb07f569a2f1": { holders: ["Hamatula"], family: "trigger", limb: "barb", save: ["will", 27], text: ["hits a creature with a barb Strike", "will DC 27", "Frightened 2", "Frightened 3 on a critical failure", "temporarily immune to Frightful Strike for 24 hours"] },
  "0d64d0aa03b62d": { holders: ["Eremite"], family: "trigger", limb: null, save: ["fortitude", 40], text: ["hit by an eremite's melee Strikes", "fortitude DC 40", "Stunned 2", "Stunned 4 on a critical failure", "critically succeeds is temporarily immune for 24 hours"] },
};

describe("the slice of real pf2e 8.7.2 items", () => {
  it("holds every carrier (27 items, 25 distinct texts) and each fixture hash is the hash of its text", () => {
    expect(slice).toHaveLength(27);
    expect(new Set(slice.map((f) => f.descriptionHash)).size).toBe(25);
    for (const f of slice) expect(descriptionHash(f.item.system.description.value), `${f.actor} ${f.name}`).toBe(f.descriptionHash);
  });
});

describe("the shipped table", () => {
  it("validates against its JSON schema and the runtime validator, and holds the fifteen entries", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(15);
    expect(new Set(entries.map((e) => e.key)).size).toBe(15);
    // #2758: Isolating Lash's carriers are not in this slice; tests/npc-isolating-lash.test.mjs pins it against its own real item text.
    // #2965: Spectral Corruption's two texts are pinned by tests/spectral-corruption.test.mjs against tests/fixtures/spectral-corruption-items.json.
    // #3290: Censorious Lash is pinned by tests/controlled-censorious-lash.test.mjs against the real Exscinder item.
    const ELSEWHERE = ["09fc30201c5eb7", "01b7d160c39afe", "1e3e6fd7406f55", "1fedff20ba46fc", "19d06be9c12da3", "13e977a221f759"];
    expect(entries.map((e) => e.descriptionHash).filter((h) => !ELSEWHERE.includes(h)).sort()).toEqual(Object.keys(EXPECT).sort());
    for (const e of entries) expect(e.fixture).toEqual({ name: e.name, cost: expect.any(Number), descriptionHash: e.descriptionHash });
  });

  it.each(Object.entries(EXPECT))("%s: the row agrees with every carrier's real text", (hash, want) => {
    const entry = entries.find((e) => e.descriptionHash === hash);
    expect(entry, hash).toBeTruthy();
    expect(carriers(hash).map((f) => f.actor).sort()).toEqual(want.holders.sort());
    expect(entry.family).toBe(want.family);
    expect(entry.limb ?? null).toBe(want.limb);
    expect([entry.save.type, entry.save.dc]).toEqual(want.save);
    for (const f of carriers(hash)) {
      const text = plain(f.item.system.description.value);
      for (const phrase of want.text) expect(text, `${f.actor}: ${phrase}`).toContain(phrase);
      expect(strikeSaveEntryFor(itemOf(f), entries), `${f.actor} ${f.name}`).toBe(entry);
      expect(entry.name).toBe(f.name);
    }
  });

  it("each row's outcome values are the ones the text gives", () => {
    const by = (h) => entries.find((e) => e.descriptionHash === h).degrees;
    const cond = (d) => (d.conditions ?? []).map((c) => [c.slug, c.value ?? null, c.durationSeconds ?? null]);
    expect(cond(by("1b77a1eba70b48").failure)).toEqual([["clumsy", 2, 60]]);
    expect(cond(by("1b77a1eba70b48").criticalFailure)).toEqual([["clumsy", 2, 60]]);
    expect(by("1b77a1eba70b48").success.none).toBe(true);
    expect(cond(by("1e61147a6dbddd").failure)).toEqual([["stunned", 1, null]]);
    expect(cond(by("1e61147a6dbddd").criticalFailure)).toEqual([["stunned", 2, null]]);
    for (const h of ["0009b6516362b5", "045125379d61d1"]) {
      expect(cond(by(h).failure)).toEqual([["prone", null, null]]);
      expect(cond(by(h).criticalFailure)).toEqual([["prone", null, null]]);
    }
    expect(cond(by("0a2420eaf39194").failure)).toEqual([["blinded", null, "untilNextTurn"]]);
    expect(cond(by("0a2420eaf39194").criticalFailure)).toEqual([["blinded", null, "untilNextTurn"]]);
    for (const h of ["1f3bc2144b09dd", "1f897e71e0ec6c"]) {
      expect(cond(by(h).failure)).toEqual([["stunned", 1, null]]);
      expect(cond(by(h).criticalFailure)).toEqual([["stunned", 2, null]]);
    }
    expect(cond(by("1beb07f569a2f1").failure)).toEqual([["frightened", 2, null]]);
    expect(cond(by("1beb07f569a2f1").criticalFailure)).toEqual([["frightened", 3, null]]);
    for (const d of ["criticalSuccess", "success", "failure", "criticalFailure"]) expect(by("1beb07f569a2f1")[d].immuneSeconds).toBe(86400); // regardless of the result
    expect(cond(by("0d64d0aa03b62d").failure)).toEqual([["stunned", 2, null]]);
    expect(cond(by("0d64d0aa03b62d").criticalFailure)).toEqual([["stunned", 4, null]]);
    expect(by("0d64d0aa03b62d").criticalSuccess.immuneSeconds).toBe(86400);
    for (const d of ["success", "failure", "criticalFailure"]) expect(by("0d64d0aa03b62d")[d].immuneSeconds).toBeUndefined(); // only on a critical success
  });

  it("the riders: Calculated Blow's precision die, Concussive Blow's Fly, Stunning Strike's earlier hit", () => {
    const e = (h) => entries.find((x) => x.descriptionHash === h);
    expect(e("1b77a1eba70b48").bonusDamage).toEqual({ formula: "1d8", type: "precision" });
    expect(e("1e61147a6dbddd").trailingFly).toEqual({ fraction: 0.5 });
    for (const h of ["1f3bc2144b09dd", "1f897e71e0ec6c"]) expect(e(h).requiresEarlierHit).toBe(true);
    expect(entries.filter((x) => x.requiresEarlierHit).length).toBe(2);
  });

  it("a changed text, DC or name drops the entry", () => {
    const f = carriers("1b77a1eba70b48")[0];
    const html = f.item.system.description.value;
    expect(strikeSaveEntryFor(itemOf(f, html.replace("1d8", "2d8")), entries)).toBeNull();
    expect(strikeSaveEntryFor(itemOf(f, html.replace("dc:23", "dc:24")), entries)).toBeNull();
    expect(strikeSaveEntryFor({ ...itemOf(f), name: "Calculated Blows" }, entries)).toBeNull();
    expect(strikeSaveEntryFor(null, entries)).toBeNull();
    // a row whose own DC or save type disagrees with its item's text (the hash still matches) is not used
    const row = entries.find((e) => e.descriptionHash === "1b77a1eba70b48");
    expect(strikeSaveEntryFor(itemOf(f), [row])).toBe(row);
    expect(strikeSaveEntryFor(itemOf(f), [{ ...row, save: { ...row.save, dc: 24 } }])).toBeNull();
    expect(strikeSaveEntryFor(itemOf(f), [{ ...row, save: { ...row.save, type: "reflex" } }])).toBeNull();
    expect(strikeSaveEntryFor(itemOf(f), [])).toBeNull();
  });
});

describe("validateStrikeSaveTable", () => {
  const good = () => structuredClone(raw.entries[0]);
  const run = (mut) => { const e = good(); mut(e); return validateStrikeSaveTable({ version: 1, entries: [e, structuredClone(raw.entries[1])] }); };
  it("rejects an unknown field, a missing save, degrees without a failure, and requiresEarlierHit on a trigger; the rest still load", () => {
    for (const mut of [(e) => { e.surprise = 1; }, (e) => { delete e.save; }, (e) => { delete e.degrees.failure; }, (e) => { e.family = "trigger"; e.trigger = "ownStrikeHit"; e.requiresEarlierHit = true; }]) {
      const r = run(mut);
      expect(r.problems.length).toBeGreaterThan(0);
      expect(r.entries).toHaveLength(1);
    }
  });
  it("each rule fires on its own: a trigger needs `trigger`, requiresEarlierHit is for a strike, a strike carries no `trigger`", () => {
    const stunning = () => structuredClone(raw.entries.find((e) => e.requiresEarlierHit));
    const frightful = () => structuredClone(raw.entries.find((e) => e.family === "trigger"));
    const one = (e) => validateStrikeSaveTable({ version: 1, entries: [e] });
    const noTrigger = frightful(); delete noTrigger.trigger;
    expect(one(noTrigger).problems.join()).toMatch(/trigger entry needs trigger/);
    const triggerEarlier = frightful(); triggerEarlier.requiresEarlierHit = true;
    expect(one(triggerEarlier).problems.join()).toMatch(/requiresEarlierHit is only for a strike/);
    const strikeTrigger = stunning(); strikeTrigger.trigger = "ownStrikeHit";
    expect(one(strikeTrigger).problems.join()).toMatch(/trigger is only for a trigger/);
    expect(one(stunning()).problems).toEqual([]);
  });
  it("rejects a bad hash, a bad key, a duplicate name and hash, and a non-object table", () => {
    expect(run((e) => { e.descriptionHash = "xyz"; }).problems.join()).toMatch(/descriptionHash/);
    expect(run((e) => { e.key = "nope"; }).problems.join()).toMatch(/key/);
    const dup = validateStrikeSaveTable({ version: 1, entries: [raw.entries[0], raw.entries[0]] });
    expect(dup.entries).toHaveLength(1);
    expect(dup.problems.join()).toMatch(/duplicate/);
    expect(validateStrikeSaveTable(null).entries).toEqual([]);
  });
});

describe("earlierHitOk and the description", () => {
  const log = (events) => ({ current: events });
  it("is true only for a strike event with a hit outcome on that target", () => {
    expect(earlierHitOk(log([{ kind: "strike", outcome: "success", targetIds: ["t1"] }]), "t1")).toBe(true);
    expect(earlierHitOk(log([{ kind: "strike", outcome: "criticalSuccess", targetIds: ["t1"] }]), "t1")).toBe(true);
    expect(earlierHitOk(log([{ kind: "strike", outcome: "failure", targetIds: ["t1"] }]), "t1")).toBe(false);
    expect(earlierHitOk(log([{ kind: "ability", outcome: "success", targetIds: ["t1"] }]), "t1")).toBe(false);
    expect(earlierHitOk(log([{ kind: "strike", outcome: "success", targetIds: ["t2"] }]), "t1")).toBe(false);
    expect(earlierHitOk(null, "t1")).toBe(false);
  });
  it("describes each row with its save, outcome and rider", () => {
    for (const e of entries) {
      const text = describeStrikeSave(e, "the ogre");
      expect(text).toContain("the ogre");
      expect(text).toContain(`DC ${e.save.dc}`);
    }
    expect(describeStrikeSave(entries.find((e) => e.descriptionHash === "1b77a1eba70b48"), "x")).toMatch(/1d8 precision/);
  });
});

describe("loadStrikeSaveTable", () => {
  afterEach(() => { setStrikeSaveTable(null); vi.restoreAllMocks(); delete globalThis.fetch; });
  it("fetches the shipped file once, validates it and caches the entries", async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => raw }));
    expect(getStrikeSaveTable()).toEqual([]);
    expect(await loadStrikeSaveTable()).toHaveLength(15);
    expect(await loadStrikeSaveTable()).toHaveLength(15);
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(globalThis.fetch.mock.calls[0][0]).toBe("modules/pf2e-dungeon-crawl/data/npc-strike-save-abilities.json");
    expect(getStrikeSaveTable()).toHaveLength(15);
  });
  it("a failed fetch logs, yields no entries and is not cached", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    globalThis.fetch = vi.fn(async () => ({ ok: false, status: 404 }));
    expect(await loadStrikeSaveTable()).toEqual([]);
    globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => raw }));
    expect(await loadStrikeSaveTable()).toHaveLength(15);
  });
});
