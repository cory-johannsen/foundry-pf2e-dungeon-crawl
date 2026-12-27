import { describe, it, expect, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { TOGGLE_OPTIONS } from "../scripts/first-attack-toggle.mjs";
import { validateMarkedTable, markedEntryFor, setMarkedTable, LEFT_OUT } from "../scripts/npc-marked-target.mjs";

// #1760 Task 1: the reviewed marked-target table, pinned per item by descriptionHash, against the real pf2e
// 8.7.2 items (tests/fixtures/npc-marked-target-slice.json). The completeness and left-out assertions live here
// (the shared audit, tools/npc-self-audit.mjs, is Task 4's).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-marked-target-slice.json");
const raw = load("data/npc-marked-target-abilities.json");
const schema = load("data/schema/npc-marked-target-abilities.schema.json");
const firstAttackTable = load("data/npc-first-attack-toggles.json");

const textOf = (f) => f.item.system.description.value;
const withText = (f, desc) => ({ ...f.item, system: { ...f.item.system, description: { value: desc } } });
const plain = (f) => textOf(f).replace(/<[^>]+>/g, " ").replace(/@UUID\[[^\]]*?([^.\]]*)\](?:\{([^}]*)\})?/g, (_m, name, label) => label ?? name).replace(/\s+/g, " ");
const idOf = (uuid) => uuid.split(".").at(-1);
const packOf = (uuid) => /^Compendium\.pf2e\.([a-z-]+-effects)\./.exec(uuid)?.[1];
const uuidOf = (pack, id) => `Compendium.pf2e.${pack}.Item.${id}`;
const effectRules = (uuid) => slice.effects[idOf(uuid)]?.rules ?? null;
const { entries, problems } = validateMarkedTable(raw, { effectRules });
const entryOfHash = (hash) => entries.find((e) => e.descriptionHash === hash);
const fixtureOf = (hash) => slice.entries.find((f) => f.descriptionHash === hash);
const effectOf = (e) => slice.effects[idOf(e.casterEffectUuid)];
const isToggle = (r) => r?.key === "RollOption" && r.toggleable === true;
const itemRules = (f) => f.item.system.rules ?? [];
const marks = (rules) => rules.filter((r) => r?.key === "TokenMark");

afterEach(() => setMarkedTable(null));

describe("the slice of real pf2e items", () => {
  it("holds the 57 built texts and the 12 left-out texts, each hashing to its recorded hash", () => {
    expect(slice.entries).toHaveLength(57);
    expect(slice.leftOut).toHaveLength(12);
    const counts = {};
    for (const f of slice.entries) counts[f.name] = (counts[f.name] ?? 0) + f.actors.length;
    expect(counts).toEqual({ "Challenge Foe": 3, "Davai!": 2, Denounce: 1, "Guiding Words": 4, "Hunt Prey": 44, "Hunt Will": 1, "Magnificent…!": 1, "Mark for Death": 6, "On the Hunt": 3 });
    for (const f of [...slice.entries, ...slice.leftOut]) expect(descriptionHash(textOf(f)), f.actors.join()).toBe(f.descriptionHash);
    expect(new Set([...slice.entries, ...slice.leftOut].map((f) => `${f.name}|${f.descriptionHash}`)).size).toBe(69);
  });
  it("every real name and effect link resolves: each name-form link in a text is an effect of the slice", () => {
    for (const f of [...slice.entries, ...slice.leftOut]) {
      const links = [...textOf(f).matchAll(/@UUID\[Compendium\.pf2e\.([a-z-]+-effects)\.Item\.([^\]]+)\]/g)].map((m) => `${m[1]}|${m[2]}`);
      if (f.item.system.selfEffect?.uuid) links.push(f.item.system.selfEffect.uuid.replace(/^Compendium\.pf2e\.([a-z-]+-effects)\.Item\./, "$1|"));
      for (const link of links) expect(slice.effectsByName[link], `${f.name}: ${link}`).toBeTruthy();
    }
  });
});

describe("the shipped table", () => {
  it("validates against its JSON schema and the runtime validator, effect rules included", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(raw.entries.length);
  });
  it("has unique marked-target|<slug> keys, a reviewer and a matching fixture on each", () => {
    expect(new Set(entries.map((e) => e.key)).size).toBe(entries.length);
    for (const e of entries) {
      expect(e.key).toMatch(/^marked-target\|[a-z0-9-]+$/);
      expect(e.reviewer.length).toBeGreaterThan(10);
      expect(e.fixture).toEqual({ name: e.name, cost: e.cost, descriptionHash: e.descriptionHash });
    }
  });
  it("every real text matches exactly its own entry; a one-word change or another name matches none", () => {
    expect(entries).toHaveLength(slice.entries.length);
    setMarkedTable(entries);
    for (const f of slice.entries) {
      const hits = entries.filter((e) => e.name === f.name && e.descriptionHash === descriptionHash(textOf(f)));
      expect(hits, f.actors.join()).toHaveLength(1);
      expect(markedEntryFor(f.item), f.actors.join()).toBe(hits[0]);
      expect(hits[0].cost, f.actors.join()).toBe(f.item.system.actions.value);
      const changed = textOf(f).replace(/\b(gains?|bonus|within|until|for|allies|designates?|challenges?|points?|creature|deals?|extra|condemns|singles|marks|can)\b/, "XXX");
      expect(changed, f.actors.join()).not.toBe(textOf(f));
      expect(markedEntryFor(withText(f, changed)), f.actors.join()).toBeNull();
      expect(markedEntryFor({ ...f.item, name: `${f.name}?` }), f.actors.join()).toBeNull();
    }
  });
  it("the ability's name alone never matches: markup-only edits keep the entry, a rewording drops it", () => {
    setMarkedTable(entries);
    const f = slice.entries[0];
    expect(markedEntryFor(withText(f, textOf(f).replace(/<p>/g, "<p class='x'>")))).toBe(markedEntryFor(f.item));
    expect(markedEntryFor(withText(f, `${textOf(f)}<p>It also does more.</p>`))).toBeNull();
  });
});

describe("each entry states the constraint, effects and audience its own text names", () => {
  const G = "bestiary-effects";
  const want = {
    "09bf28c9ff319b": { name: "Hunt Prey", slug: "hunt-prey", mark: "hunted-prey", target: { requires: "seeOrHear" }, effect: ["feat-effects", "MeXyXqWY9qN42bSQ"] },
    "0823660797c04e": { name: "Challenge Foe", slug: "challenge-foe", mark: "challenge-foe", target: { requires: "see" }, effect: [G, "KuCh1JGrAidkKBav"], riders: ["demoralize"] },
    "19cf7df128455f": { name: "Challenge Foe", slug: "challenge-foe", mark: "challenge-foe", target: { requires: "see" }, effect: [G, "KuCh1JGrAidkKBav"], riders: ["demoralize"] },
    "192f56f7b6f644": { name: "Challenge Foe", slug: "challenge-foe", mark: "challenge-foe", target: { requires: "see" }, effect: [G, "KuCh1JGrAidkKBav"], riders: ["demoralize"] },
    "05ac2353834253": { name: "Denounce", slug: "denounce", mark: "denounce", target: { requires: "any", rangeFeet: 30 }, effect: [G, "izuJvgHjqI6kQNbK"], ally: { uuid: [G, "izuJvgHjqI6kQNbK"], audience: "hear", understand: false } },
    "088c3bd47c1f05": { name: "Guiding Words", slug: "guiding-words", mark: "guiding-words", target: { requires: "any", rangeFeet: 30 }, effect: [G, "wxu8CmL75ZxhCJmG"], ally: { uuid: [G, "wxu8CmL75ZxhCJmG"], audience: "hear", understand: false } },
    "052584fe1a4afc": { name: "Guiding Words", slug: "guiding-words", mark: "guiding-words", target: { requires: "any", rangeFeet: 30 }, effect: [G, "uqjx1bwYduHwwC7d"], ally: { uuid: [G, "uqjx1bwYduHwwC7d"], audience: "hearOrSee", understand: false } },
    "094ade6cd1a58d": { name: "Guiding Words", slug: "guiding-words", mark: "guiding-words", target: { requires: "any", rangeFeet: 30 }, effect: [G, "uqjx1bwYduHwwC7d"], ally: { uuid: [G, "uqjx1bwYduHwwC7d"], audience: "hearOrSee", understand: false } },
    "066e75ac5827c5": { name: "Guiding Words", slug: "guiding-words", mark: "guiding-words", target: { requires: "any", rangeFeet: 30 }, effect: [G, "uqjx1bwYduHwwC7d"], ally: { uuid: [G, "uqjx1bwYduHwwC7d"], audience: "hearOrSee", understand: false } },
    "1e88226f5a4899": { name: "Davai!", slug: "davai", mark: "guiding-words", target: { requires: "see" }, effect: [G, "uqjx1bwYduHwwC7d"], selfGains: false, ally: { uuid: [G, "uqjx1bwYduHwwC7d"], audience: "hearOrSee", understand: false } },
    "1dd240d4260a09": { name: "Magnificent…!", slug: "magnificent", mark: "magnificent", target: { requires: "any", rangeFeet: 30 }, effect: [G, "OBzvZ9LoZLiPyHEW"], ally: { uuid: [G, "OBzvZ9LoZLiPyHEW"], audience: "hearOrSee", understand: true } },
    // #3233: Mark for Death (Paskis' text says "observe", read as the stricter see; Gray Gardener and Zintaya share one text)
    "10dd8f5e22cf19": { name: "Mark for Death", slug: "mark-for-death", mark: "mark-for-death", target: { requires: "see" }, effect: [G, "fmV1sTpTeceqsX7j"], cost: 3 },
    "0a9500dfaa3367": { name: "Mark for Death", slug: "mark-for-death", mark: "mark-for-death", target: { requires: "seeAndHear" }, effect: [G, "fmV1sTpTeceqsX7j"], cost: 3 },
    "1b5d7fda322966": { name: "Mark for Death", slug: "mark-for-death", mark: "mark-for-death", target: { requires: "see" }, effect: [G, "fmV1sTpTeceqsX7j"], cost: 2 },
  };
  // #3352: the Hunt Prey / On the Hunt / Hunt Will / Mark for Death texts the first-attack driver now carries. Each is pinned to the
  // shared effect, cost and mark of its family; the target is derived from the designating sentence of its own real text.
  const FAMILY = {
    "Hunt Prey": { slug: "hunt-prey", mark: "hunted-prey", effect: ["feat-effects", "MeXyXqWY9qN42bSQ"] },
    "On the Hunt": { slug: "on-the-hunt", mark: "hunted-prey", effect: ["feat-effects", "MeXyXqWY9qN42bSQ"] },
    "Hunt Will": { slug: "hunt-will", mark: "hunt-will", effect: [G, "9Uwt9cfXOKAl8cD5"] },
    "Mark for Death": { slug: "mark-for-death", mark: "mark-for-death", effect: [G, "fmV1sTpTeceqsX7j"] },
  };
  const driven = (e) => !want[e.descriptionHash] && FAMILY[e.name];
  const requiresOf = (t) => /see and hear/i.test(t) ? "seeAndHear" : /see or hear|see, hear, or otherwise detect/i.test(t) ? "seeOrHear" : /observing/i.test(t) ? "see" : /highest Will modifier/.test(t) ? "any" : /a single creature they can see/.test(t) ? "see" : "?";
  it("covers exactly the built texts: the reviewed table above plus the driven family", () => {
    expect([...Object.keys(want), ...entries.filter(driven).map((e) => e.descriptionHash)].sort()).toEqual(entries.map((e) => e.descriptionHash).sort());
    expect(entries.filter(driven)).toHaveLength(43);
  });
  it("each driven entry carries its family's effect, mark and ability slug, costs what its text costs, and states the constraint its text names", () => {
    for (const e of entries.filter(driven)) {
      const fam = FAMILY[e.name];
      const f = fixtureOf(e.descriptionHash);
      expect(e.abilitySlug, e.key).toBe(fam.slug);
      expect(e.markSlug, e.key).toBe(fam.mark);
      expect(e.casterEffectUuid, e.key).toBe(uuidOf(...fam.effect));
      expect(e.cost, e.key).toBe(f.item.system.actions.value);
      expect(e.target.requires, e.key).toBe(requiresOf(plain(f)));
      expect(e.allyEffect, e.key).toBeUndefined();
      expect(e.target.rangeFeet, e.key).toBe(e.name === "Hunt Will" ? 120 : undefined);
      expect(e.target.pick, e.key).toBe(e.name === "Hunt Will" ? "highestWill" : undefined);
    }
  });
  it("name, ability slug, mark slug, constraint, caster effect, ally effect, riders and self-gain equal what was reviewed", () => {
    for (const [hash, w] of Object.entries(want)) {
      const e = entryOfHash(hash);
      expect(e, hash).toBeTruthy();
      expect(e.name, hash).toBe(w.name);
      expect(e.abilitySlug, hash).toBe(w.slug);
      expect(e.markSlug, hash).toBe(w.mark);
      expect(e.target, hash).toEqual(w.target);
      expect(e.casterEffectUuid, hash).toBe(uuidOf(...w.effect));
      expect(e.allyEffect, hash).toEqual(w.ally ? { ...w.ally, uuid: uuidOf(...w.ally.uuid) } : undefined);
      expect(e.riders, hash).toEqual(w.riders);
      expect(e.selfGains, hash).toBe(w.selfGains);
      expect(e.cost, hash).toBe(w.cost ?? 1);
    }
  });
  it("the effect each text links (by name, in the pack it names) is the effect the entry stores by id", () => {
    for (const e of entries.filter((x) => want[x.descriptionHash])) {
      const f = fixtureOf(e.descriptionHash);
      const links = [...textOf(f).matchAll(/@UUID\[Compendium\.pf2e\.([a-z-]+-effects)\.Item\.([^\]]+)\]/g)].map((m) => `${m[1]}|${m[2]}`);
      if (f.item.system.selfEffect?.uuid) links.push(f.item.system.selfEffect.uuid.replace(/^Compendium\.pf2e\.([a-z-]+-effects)\.Item\./, "$1|"));
      const ids = new Set(links.map((l) => slice.effectsByName[l]).filter(Boolean));
      expect(ids.has(idOf(e.casterEffectUuid)), e.key).toBe(true);
      expect(packOf(e.casterEffectUuid), e.key).toBe(slice.effects[idOf(e.casterEffectUuid)].pack);
    }
  });
  it("heldBy lists the real actors that carry the text", () => {
    for (const e of entries) expect(e.heldBy, e.key).toEqual(fixtureOf(e.descriptionHash).actors);
  });
  it("the range is the 'within N feet' of the text; an entry without one names none, and 'can see' is exactly the sight constraint", () => {
    for (const e of entries.filter((x) => want[x.descriptionHash])) {
      const t = plain(fixtureOf(e.descriptionHash));
      const feet = /within (\d+) feet/.exec(t);
      expect(e.target.rangeFeet, e.key).toBe(feet ? Number(feet[1]) : undefined);
      const sees = /\b(?:they|he|she|it) can see\b|\bcan see\b(?! and hear)|able to see or hear/.test(t);
      // #3233: Paskis' text says "can observe", a verb the pack never defines; the stricter `see` is the reviewer's flagged call
      const observes = /\bcan observe\b/.test(t);
      expect(["see", "seeOrHear", "seeAndHear"].includes(e.target.requires), e.key).toBe(sees || observes);
      expect(e.target.requires === "seeAndHear", e.key).toBe(/\bcan see and hear\b/.test(t));
    }
  });
  it("the ally audience follows the text: 'can hear or see' is hearOrSee, 'can hear the guiding words' is hear, and Denounce (auditory, no stated audience) needs hearing", () => {
    for (const e of entries) {
      const f = fixtureOf(e.descriptionHash);
      const t = plain(f);
      const traits = f.item.system.traits.value;
      if (!e.allyEffect) { expect(t, e.key).not.toMatch(/\ballies\b/); continue; }
      if (/can hear or see/.test(t)) expect(e.allyEffect.audience, e.key).toBe("hearOrSee");
      else if (/can hear the guiding words/.test(t)) expect(e.allyEffect.audience, e.key).toBe("hear");
      else {
        expect(e.name, e.key).toBe("Denounce");
        expect(traits).toContain("auditory");
        expect(e.allyEffect.audience, e.key).toBe("hear");
      }
      expect(e.allyEffect.understand, e.key).toBe(traits.includes("linguistic"));
    }
  });
  it("audienceRangeFeet (#1760 Task 2, the worker's call: the texts give no hearing radius): 30 where the target range is 30, 60 for Davai!, none without an ally effect", () => {
    for (const e of entries) {
      if (!e.allyEffect) { expect(e.audienceRangeFeet, e.key).toBeUndefined(); continue; }
      expect(e.audienceRangeFeet, e.key).toBe(e.target.rangeFeet === 30 ? 30 : 60);
    }
    expect(entries.filter((e) => e.audienceRangeFeet === 60).map((e) => e.name)).toEqual(["Davai!"]);
  });
  it("a non-positive or fractional audienceRangeFeet is a problem, and so is one on an entry without an ally effect", () => {
    const e = raw.entries.find((x) => x.allyEffect);
    for (const bad of [0, -5, 7.5, "30"]) expect(validateMarkedTable({ entries: [{ ...e, audienceRangeFeet: bad }] }).entries).toEqual([]);
    const plain = raw.entries.find((x) => !x.allyEffect);
    expect(validateMarkedTable({ entries: [{ ...plain, audienceRangeFeet: 30 }] }).entries).toEqual([]);
  });
  it("selfGains is false only where the text gives the bonus to 'all allies' without naming the caster (Davai!)", () => {
    for (const e of entries) {
      const t = plain(fixtureOf(e.descriptionHash));
      const namesSelf = /\b(?:and all allies|and all allies that|and his troops)\b/.test(t) || !e.allyEffect || /Strikes she or her allies/.test(t);
      expect(e.selfGains === false, e.key).toBe(!namesSelf);
    }
  });
});

describe("the linked effects and the items' own rules carry every benefit the text names (the completeness rule)", () => {
  const mod = (rules, over) => rules.find((r) => r.key === "FlatModifier" && Object.entries(over).every(([k, v]) => JSON.stringify(r[k]) === JSON.stringify(v)));
  const dice = (rules, over) => rules.find((r) => r.key === "DamageDice" && Object.entries(over).every(([k, v]) => JSON.stringify(r[k]) === JSON.stringify(v)));
  const duration = (e) => effectOf(e).duration;

  it("every effect has exactly one TokenMark with the entry's slug, and neither it nor the item has a toggle nothing flips (#3352: the first-attack table's rows are the toggles that are driven)", () => {
    const pinned = new Set(firstAttackTable.entries.map((r) => `${r.name}|${r.descriptionHash}`));
    const driverOptions = new Set(TOGGLE_OPTIONS);
    for (const e of entries) {
      const f = fixtureOf(e.descriptionHash);
      for (const uuid of [e.casterEffectUuid, e.allyEffect?.uuid].filter(Boolean)) {
        const rules = effectRules(uuid);
        expect(marks(rules), e.key).toHaveLength(1);
        expect(marks(rules)[0].slug, e.key).toBe(e.markSlug);
        const effectDriven = [...pinned].some((k) => k.startsWith(`${slice.effects[idOf(uuid)].name}|`));
        expect(rules.filter(isToggle).filter((r) => !(effectDriven && driverOptions.has(r.option))), `${e.key} effect toggles`).toEqual([]);
      }
      expect(itemRules(f).filter(isToggle).filter((r) => !(pinned.has(`${e.name}|${e.descriptionHash}`) && driverOptions.has(r.option))), `${e.key} item toggles`).toEqual([]);
      expect(marks(itemRules(f)), `${e.key} item carries no mark of its own`).toEqual([]);
    }
  });
  const pinnedItem = (e) => firstAttackTable.entries.some((r) => r.name === e.name && r.descriptionHash === e.descriptionHash);
  it("every mark-dependent bonus is predicated on the entry's own mark (so it applies to the marked foe only)", () => {
    for (const e of entries) {
      const f = fixtureOf(e.descriptionHash);
      for (const r of [...effectRules(e.casterEffectUuid), ...itemRules(f)]) {
        if (!["FlatModifier", "DamageDice", "RollOption"].includes(r.key) || r.key === "TokenMark") continue;
        if (r.key === "RollOption" && r.toggleable && TOGGLE_OPTIONS.includes(r.option)) continue; // #3352: a driven toggle, set only against the marked foe
        const p = JSON.stringify(r.predicate ?? []);
        // #3352: a rule predicated on a driven toggle (hunted-prey, first-attack, precision-edge) applies only while the driver has set it against the mark
        const onDriven = (pinnedItem(e) || firstAttackTable.entries.some((r) => r.carrier === "effect" && r.name === `Effect: ${e.name}`)) && TOGGLE_OPTIONS.some((o) => (r.predicate ?? []).includes(o));
        expect(onDriven || p.includes(`target:mark:${e.markSlug}`) || (r.key === "FlatModifier" && /challenge-foe-penalty/.test(r.slug ?? "")), `${e.key}: ${JSON.stringify(r)}`).toBe(true);
      }
    }
  });
  it("Hunt Prey (Ochiastis, The Stag Lord): +2 circumstance to Seek and Track the marked prey, ignore the second-increment penalty, mark until replaced", () => {
    const e = entryOfHash("09bf28c9ff319b");
    const f = fixtureOf(e.descriptionHash);
    expect(f.actors).toEqual(["Ochiastis", "The Stag Lord"]);
    const t = plain(f);
    expect(t).toMatch(/\+2 circumstance bonus to Perception checks when you Seek your prey and a \+2 circumstance bonus to Survival checks when you Track your prey/);
    expect(t).toMatch(/ignore the penalty for making ranged attacks within your second range increment against the prey/);
    expect(t).toMatch(/prior creature loses the designation and the new prey gains the designation/);
    const rules = itemRules(f);
    expect(mod(rules, { selector: "perception", type: "circumstance", value: 2, predicate: ["action:seek", "target:mark:hunted-prey"] })).toBeTruthy();
    expect(mod(rules, { selector: "survival", type: "circumstance", value: 2, predicate: ["action:track", "target:mark:hunted-prey"] })).toBeTruthy();
    expect(rules.find((r) => r.key === "RollOption" && r.option === "ignore-range-penalty:2" && r.predicate?.[0] === "target:mark:hunted-prey")).toBeTruthy();
    expect(rules.filter((r) => r.key === "DamageDice")).toEqual([]);
    expect(t).not.toMatch(/precision damage/);
    expect(duration(e)).toMatchObject({ unit: "unlimited", expiry: null });
  });
  it("Challenge Foe: a damage bonus equal to the weapon dice against the foe and the same penalty against anyone else, until the foe is defeated, flees or the encounter ends; the Demoralize attempt is the entry's rider", () => {
    for (const hash of ["0823660797c04e", "19cf7df128455f", "192f56f7b6f644"]) {
      const e = entryOfHash(hash);
      const f = fixtureOf(hash);
      expect(plain(f)).toMatch(/attempting to \/act demoralize that target|attempting to \[\[\/act demoralize\]\] that target|attempting to .*demoralize/i);
      expect(plain(f)).toMatch(/until it's defeated, it flees, or the encounter ends/);
      const bonus = mod(itemRules(f), { slug: "challenge-foe-bonus", selector: "damage", type: "circumstance", predicate: ["target:mark:challenge-foe"] });
      const penalty = mod(itemRules(f), { slug: "challenge-foe-penalty", selector: "damage", type: "circumstance" });
      expect(bonus, hash).toBeTruthy();
      expect(penalty.value, hash).toBe(-bonus.value);
      expect(penalty.predicate, hash).toEqual(["self:effect:challenge-foe", { not: "target:mark:challenge-foe" }]);
      expect(duration(e)).toMatchObject({ unit: "unlimited", expiry: null });
      expect(e.riders).toEqual(["demoralize"]);
    }
  });
  it("Denounce: +1d4 precision to Strikes the caster or an ally makes against the creature, until the start of the next turn", () => {
    const e = entryOfHash("05ac2353834253");
    expect(plain(fixtureOf(e.descriptionHash))).toMatch(/Until the start of Lefranek's next turn, any Strikes she or her allies make against the creature do an additional 1d4 precision damage/);
    expect(dice(effectRules(e.casterEffectUuid), { category: "precision", diceNumber: 1, dieSize: "d4", selector: "strike-damage", predicate: ["target:mark:denounce"] })).toBeTruthy();
    expect(duration(e)).toMatchObject({ unit: "rounds", value: 1, expiry: "turn-start" });
  });
  it("Guiding Words (Guide): +1 circumstance to attack rolls against the creature for the guide and allies who hear, plus the guide's 1d4 precision, until the start of the next turn", () => {
    const e = entryOfHash("088c3bd47c1f05");
    const f = fixtureOf(e.descriptionHash);
    expect(plain(f)).toMatch(/\+1 circumstance bonus to attack rolls against that creature, and the guide's Strikes deal an extra 1d4 precision damage/);
    expect(mod(effectRules(e.casterEffectUuid), { selector: "attack", type: "circumstance", value: 1, predicate: ["target:mark:guiding-words"] })).toBeTruthy();
    expect(dice(itemRules(f), { category: "precision", diceNumber: 1, dieSize: "d4", selector: "strike-damage", predicate: ["target:mark:guiding-words"] })).toBeTruthy();
    expect(duration(e)).toMatchObject({ unit: "rounds", value: 1, expiry: "turn-start" });
  });
  it("Guiding Words (Tewakam, Vare): +1 status to attack and damage against the creature and an extra 1d4 or 1d6 precision on hits, until the beginning of the next turn", () => {
    for (const [hash, die] of [["052584fe1a4afc", "d4"], ["094ade6cd1a58d", "d6"], ["066e75ac5827c5", "d6"]]) {
      const e = entryOfHash(hash);
      const f = fixtureOf(hash);
      expect(plain(f)).toMatch(new RegExp(`\\+1 status bonus to attack and damage rolls against that creature until the beginning of \\w+'s next turn\\. \\w+ adds an extra 1${die} precision damage`));
      expect(mod(effectRules(e.casterEffectUuid), { selector: ["attack", "damage"], type: "status", value: 1, predicate: ["target:mark:guiding-words"] }), hash).toBeTruthy();
      expect(dice(itemRules(f), { category: "precision", diceNumber: 1, dieSize: die, selector: "strike-damage", predicate: ["target:mark:guiding-words"] }), hash).toBeTruthy();
      expect(duration(e), hash).toMatchObject({ unit: "rounds", value: 1, expiry: "turn-start" });
    }
  });
  it("Davai!: the allies who hear or see Semyon get +1 status to attack and damage against the single target until the beginning of his next turn (the text names the Guiding Words effect)", () => {
    const e = entryOfHash("1e88226f5a4899");
    const f = fixtureOf(e.descriptionHash);
    expect(plain(f)).toMatch(/selecting a single target he can see\. All allies that can hear or see him gain a \+1 status bonus to attack and damage rolls against that creature until the beginning of Semyon's next turn\. \(Note: The Guiding Words effect provides this bonus\)/);
    expect(mod(effectRules(e.casterEffectUuid), { selector: ["attack", "damage"], type: "status", value: 1, predicate: ["target:mark:guiding-words"] })).toBeTruthy();
    expect(duration(e)).toMatchObject({ unit: "rounds", value: 1, expiry: "turn-start" });
    expect(itemRules(f)).toEqual([]);
  });
  it("Magnificent...!: +1 status to attack and damage for the scholar and allies who hear or see, the scholar alone deals 3d6 precision, until the beginning of the next turn", () => {
    const e = entryOfHash("1dd240d4260a09");
    const f = fixtureOf(e.descriptionHash);
    expect(plain(f)).toMatch(/\+1 status bonus to attack and damage rolls against that creature until the beginning of the globetrotting scholar's next turn\. The scholar deals an extra 3d6 precision damage/);
    const rules = effectRules(e.casterEffectUuid);
    expect(mod(rules, { selector: ["attack", "damage"], type: "status", value: 1, predicate: ["target:mark:magnificent"] })).toBeTruthy();
    const d = dice(rules, { category: "precision", diceNumber: 3, dieSize: "d6", selector: "strike-damage" });
    expect(d.predicate).toEqual(["self:signature:{item|origin.signature}", "target:mark:magnificent"]);
    expect(duration(e)).toMatchObject({ unit: "rounds", value: 1, expiry: "turn-start" });
    expect(f.item.system.traits.value).toEqual(["auditory", "linguistic", "visual"]);
  });
});

describe("the left-out texts", () => {
  const names = ["Hunt Prey", "Lawbringer", "Engaging Duel", "Sight Prey", "Hunter's Onslaught", "Pinpoint Weakness", "Evoke Fault", "Stalk Prey"];
  const leftOf = (name) => slice.leftOut.filter((f) => f.name === name);
  const effectNamed = (key) => slice.effects[slice.effectsByName[key]];
  it("are listed once per name with the real text and row counts and a reason naming the missing part", () => {
    expect(LEFT_OUT.map((l) => l.name).sort()).toEqual([...names].sort());
    for (const l of LEFT_OUT) {
      expect(l.reason.length, l.name).toBeGreaterThan(40);
      expect(l.texts, l.name).toBe(leftOf(l.name).length);
      expect(l.rows, l.name).toBe(leftOf(l.name).reduce((n, f) => n + f.actors.length, 0));
    }
    expect(Object.fromEntries(LEFT_OUT.map((l) => [l.name, [l.texts, l.rows]]))).toEqual({
      "Hunt Prey": [3, 3], Lawbringer: [2, 4], "Engaging Duel": [1, 1], "Sight Prey": [1, 1], "Hunter's Onslaught": [1, 2], "Pinpoint Weakness": [1, 1], "Evoke Fault": [1, 1], "Stalk Prey": [2, 2],
    });
  });
  it("never have an entry, by name and hash or by hash alone", () => {
    setMarkedTable(entries);
    const built = new Set(entries.map((e) => e.descriptionHash));
    for (const f of slice.leftOut) {
      expect(markedEntryFor(f.item), `${f.name} ${f.descriptionHash}`).toBeNull();
      expect(built.has(f.descriptionHash), `${f.name} ${f.descriptionHash}`).toBe(false);
    }
  });
  it("Hunt Prey: the Prince of Wolves holds two prey, and the Moonstalker's and Orc Hunter's benefits hang on the `hunt-prey` toggle (the Moonstalker's damage dice carry no first-hit gate)", () => {
    const rows = leftOf("Hunt Prey");
    expect(rows.map((f) => f.actors.join()).sort()).toEqual(["Moonstalker", "Orc Hunter", "The Prince of Wolves"]);
    expect(plain(rows.find((f) => f.actors[0] === "The Prince of Wolves"))).toMatch(/one or two targets/);
    for (const name of ["Moonstalker", "Orc Hunter"]) {
      const f = rows.find((x) => x.actors[0] === name);
      expect(itemRules(f).filter((r) => r.key === "RollOption").map((r) => r.option), name).toEqual(["hunt-prey"]);
    }
    const moon = itemRules(rows.find((x) => x.actors[0] === "Moonstalker")).find((r) => r.key === "DamageDice");
    expect(moon.predicate).toEqual(["hunt-prey"]);
    expect(JSON.stringify(moon)).not.toMatch(/first-attack|precision-edge/);
  });
  it("Hunt Will and the Mark for Death texts that add first-hit damage are entries now (#3352): their toggles are the first-attack table's", () => {
    const hw = entries.find((e) => e.name === "Hunt Will");
    expect(hw).toMatchObject({ abilitySlug: "hunt-will", markSlug: "hunt-will", target: { requires: "any", rangeFeet: 120, pick: "highestWill" } });
    const rules = effectNamed("bestiary-effects|Effect: Hunt Will").rules;
    expect(marks(rules)).toHaveLength(1);
    expect(rules.filter(isToggle).map((r) => r.option).sort()).toEqual(["first-attack", "target:mark:hunt-will"]);
    expect(rules.find((r) => r.key === "DamageDice").predicate).toEqual(["first-attack"]);
    expect(entries.filter((e) => e.name === "Mark for Death")).toHaveLength(5);
  });
  it("Lawbringer: the +10-foot Speed bonus hangs on the `lawbringer-speed` toggle and covers land Speed only", () => {
    const rules = effectNamed("bestiary-effects|Effect: Lawbringer").rules;
    expect(rules.filter(isToggle).map((r) => r.option)).toEqual(["lawbringer-speed"]);
    expect(rules.find((r) => r.key === "FlatModifier").selector).toBe("land-speed");
  });
  it("Engaging Duel: the +2 uplift is a separate effect no rule applies, and the -1 penalty names no DC where the text says 'checks and DCs'", () => {
    const rules = effectNamed("bestiary-effects|Effect: Engaging Duel").rules;
    expect(rules.some((r) => r.key === "EphemeralEffect" || r.key === "GrantItem")).toBe(false);
    const penalty = rules.find((r) => r.slug === "engaging-duel-other");
    expect(penalty.selector).toEqual(["attack", "skill-check", "saving-throw"]);
    expect(plain(leftOf("Engaging Duel")[0])).toMatch(/penalty to all checks and DCs/);
    expect(plain(leftOf("Engaging Duel")[0])).toMatch(/this bonus increases to \+2/);
  });
  it("Sight Prey: the per-hit Speed penalty and fall are a second effect no rule applies (the linked effect only carries a Note)", () => {
    const rules = effectNamed("bestiary-effects|Effect: Sight Prey").rules;
    expect(rules.some((r) => r.key === "EphemeralEffect" || r.key === "GrantItem")).toBe(false);
    expect(rules.find((r) => r.key === "Note").selector).toBe("ranged-strike-attack-roll");
    expect(plain(leftOf("Sight Prey")[0])).toMatch(/Each time the warmonger hits that creature with a ranged Strike, the creature takes a –10-foot penalty to its Speeds for 1 minute and falls 20 feet if it's flying/);
  });
  it("Hunter's Onslaught: the allies' half bonus rests on a toggle and a mark the aura never gives them, and 'favored game' is undefined", () => {
    const rules = effectNamed("bestiary-effects|Effect: Hunter's Onslaught").rules;
    expect(rules.some((r) => r.key === "Aura")).toBe(true);
    expect(rules.some((r) => r.key === "GrantItem")).toBe(true);
    expect(rules.some((r) => r.key === "TempHP")).toBe(true);
    expect(rules.filter(isToggle).map((r) => r.option)).toEqual(["target:mark:hunters-onslaught"]);
    expect(marks(rules)[0].predicate).toEqual(["self:signature:{item|origin.signature}"]);
    expect(plain(leftOf("Hunter's Onslaught")[0])).toMatch(/qualifies as their favored game/);
  });
  it("Pinpoint Weakness: the linked effect has no TokenMark, its +1 is unconditional and it has no duration", () => {
    const eff = effectNamed("bestiary-effects|Effect: Pinpoint Weakness");
    expect(marks(eff.rules)).toEqual([]);
    expect(eff.rules.every((r) => !r.predicate)).toBe(true);
    expect(eff.duration).toMatchObject({ unit: "unlimited", expiry: null });
    expect(plain(leftOf("Pinpoint Weakness")[0])).toMatch(/until the beginning of her next turn/);
  });
  it("Evoke Fault: no TokenMark, and the next-Strike bonus is followed by Clumsy at the end of the turn", () => {
    const eff = effectNamed("bestiary-effects|Effect: Evoke Fault");
    expect(marks(eff.rules)).toEqual([]);
    expect(plain(leftOf("Evoke Fault")[0])).toMatch(/becomes Clumsy 1 for 1 minute/);
  });
});
