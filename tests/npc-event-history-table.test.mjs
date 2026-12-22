import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { PREDICATE_TYPES } from "../scripts/creature-events.mjs";
import {
  validateEventTable, matchEventEntry, getEventTable, setEventTable, LEFT_OUT, DEFERRED,
} from "../scripts/npc-event-history.mjs";

// #1688: the reviewed event-history ability table, pinned per item by descriptionHash,
// against the real pf2e 8.7.2 items (tests/fixtures/npc-event-history-slice.json).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-event-history-slice.json");
const raw = load("data/npc-event-history-abilities.json");
const schema = load("data/schema/npc-event-history-abilities.schema.json");
const { entries, problems } = validateEventTable(raw);

const textOf = (f) => f.item.system.description.value;
const itemOf = (f, desc = textOf(f)) => ({ name: f.name, system: { description: { value: desc } } });
const byActor = (actor) => slice.entries.find((f) => f.actors.some((a) => a.startsWith(actor)));
const entryOfActor = (actor) => matchEventEntry(entries, itemOf(byActor(actor)));
const effectUuid = (id) => `Compendium.pf2e.bestiary-effects.Item.${id}`;

describe("the slice of real pf2e items", () => {
  it("holds the 20 built texts (20 creatures; #2799 moved the Flea Swarm's Suck Blood in) and the 7 left-out items", () => {
    expect(slice.entries).toHaveLength(20); // #3610: + Krell's Distracting Halfling; #3609: + the Chelaxian Fighter and Weaponmaster Create Opening; #2833: + Bully's Rage; #2799: + the Flea Swarm's Suck Blood
    expect(slice.entries.flatMap((f) => f.actors)).toHaveLength(20);
    expect(slice.deferred).toBeUndefined();
    expect(slice.leftOut).toHaveLength(7);
    for (const f of [...slice.entries, ...slice.leftOut]) expect(descriptionHash(textOf(f))).toBe(f.descriptionHash);
    const counts = {};
    for (const f of slice.entries) counts[f.name] = (counts[f.name] ?? 0) + f.actors.length;
    expect(counts).toEqual({
      "Paracountess's Parry": 1, "Rime Shield": 4, "Soulfire Inhalation": 2, "Feed on Blood": 1, "Feast on Illness": 1,
      "Keep Up With Me!": 1, "Rampant Growth": 1, "Consume Thoughts": 1, "Drain Dreams": 1, "Suck Blood": 2, "Feed": 1,
      "Bully's Rage": 1, "Create Opening": 2, "Distracting Halfling": 1,
    });
  });
});

describe("the shipped table", () => {
  it("validates against its JSON schema and the runtime validator", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(raw.entries.length);
  });
  it("has unique event-history|<slug> keys and a reviewer on each", () => {
    expect(new Set(entries.map((e) => e.key)).size).toBe(entries.length);
    for (const e of entries) {
      expect(e.key).toMatch(/^event-history\|[a-z0-9-]+$/);
      expect(e.reviewer.length).toBeGreaterThan(10);
      expect(e.fixture).toEqual({ name: e.name, cost: e.cost, descriptionHash: e.descriptionHash });
    }
  });
  it("every real text matches exactly its own entry; a one-word change matches none", () => {
    for (const f of slice.entries) {
      const hits = entries.filter((e) => e.name === f.name && e.descriptionHash === descriptionHash(textOf(f)));
      expect(hits, f.actors.join()).toHaveLength(1);
      expect(matchEventEntry(entries, itemOf(f))).toBe(hits[0]);
      const changed = textOf(f).replace(/\b(last|previous|just|regains?|gains?|bonus|Strike|Breath|damaged|attempts)\b/, "XXX");
      expect(changed).not.toBe(textOf(f));
      expect(matchEventEntry(entries, itemOf(f, changed)), f.actors.join()).toBeNull();
      expect(matchEventEntry(entries, { ...itemOf(f), name: `${f.name}!` })).toBeNull();
    }
  });
  it("has one entry per distinct text and no entry the slice lacks", () => {
    expect(entries).toHaveLength(slice.entries.length);
    for (const e of entries) expect(slice.entries.some((f) => f.name === e.name && f.descriptionHash === e.descriptionHash), e.key).toBe(true);
  });
  it("uses only the predicate kinds of creature-events.mjs", () => {
    expect([...PREDICATE_TYPES].sort()).toEqual(["actionsTaken", "allyEvent", "dealtDamageSince", "heldCreatureTookDamage", "lastActionWas", "usedAbilityRecently"]); // #2833: + dealtDamageSince; #3356: + allyEvent
    for (const e of entries) {
      expect(e.requirements.length, e.key).toBeGreaterThan(0);
      for (const p of e.requirements) expect(PREDICATE_TYPES, e.key).toContain(p.type);
    }
  });
  it("each entry carries the cost and requirement its own text states", () => {
    const want = {
      "Vorrea Talminari": [1, [{ type: "lastActionWas", name: "Arcane Strike" }]],
      "Rime Archdragon": [0, [{ type: "lastActionWas", kind: "move", mode: "fly", minFeet: 40 }]],
      "Rime Dragon (Adult": [0, [{ type: "lastActionWas", kind: "move", mode: "fly", minFeet: 40 }]],
      "Rime Dragon (Ancient": [0, [{ type: "lastActionWas", kind: "move", mode: "fly", minFeet: 40 }]],
      "Rime Dragon (Young": [0, [{ type: "lastActionWas", kind: "move", mode: "fly", minFeet: 40 }]],
      Vavakia: [1, [{ type: "lastActionWas", name: "Soulfire Breath" }]],
      Mogaran: [1, [{ type: "lastActionWas", name: "Soulfire Breath" }]],
      "Void Zombie": [1, [{ type: "lastActionWas", kind: "strike", limb: "feeding tendril", success: true }]],
      Furnerico: [1, [{ type: "lastActionWas", kind: "strike", limb: "pseudopod", success: true, target: { condition: "sickened" } }]],
      "Drill Sergeant": [1, [{ type: "lastActionWas", kind: "strike", success: true }]],
      Tendriculos: [1, [{ type: "heldCreatureTookDamage", source: "swallowed", noOtherAction: true }]],
      Caulborn: [1, [{ type: "lastActionWas", kind: "strike", limb: "hand", success: true }]],
      Natbakh: [1, [{ type: "lastActionWas", kind: "strike", limb: "jaws", success: true, damaged: true }]],
      // #1587: the Giant Flea needs a successful proboscis Strike; the Vampire Rival Necromancer a successful fangs Strike that dealt damage
      "Giant Flea": [1, [{ type: "lastActionWas", kind: "strike", limb: "proboscis", success: true }]],
      "Vampire Rival Necromancer": [1, [{ type: "lastActionWas", kind: "strike", limb: "fangs", success: true, damaged: true }]],
      "Bugbear Bully": [1, [{ type: "dealtDamageSince" }]], // #2833
    };
    for (const [actor, [cost, req]] of Object.entries(want)) {
      const e = entryOfActor(actor.replace(/^(Rime Dragon \(\w+).*/, "$1"));
      expect(e, actor).toBeTruthy();
      expect(e.cost, actor).toBe(cost);
      expect(e.requirements, actor).toEqual(req);
      // The cost matches the item's own action count / free type.
      const f = byActor(actor.replace(/^(Rime Dragon \(\w+).*/, "$1"));
      expect(f.item.system.actionType.value === "free" ? 0 : f.item.system.actions.value, actor).toBe(cost);
    }
  });
});

describe("numbers, DCs and UUIDs equal the item's own text", () => {
  const withText = (name) => entries.filter((e) => e.name === name).map((e) => ({ e, text: textOf(slice.entries.find((f) => f.name === name && f.descriptionHash === e.descriptionHash)) }));
  it("effect UUIDs equal the @UUID the text links, and exist as written", () => {
    const want = {
      "Paracountess's Parry": "Ahn0Nqsus9vyPiN9", "Rime Shield": "gvCHmUQ2WxTdBKLq", "Feast on Illness": "jjSMbM3FCI3gLXCz", "Keep Up With Me!": "TMxGd734w9od0C8O", "Create Opening": "IPfr5O7bTwJhRB5v",
    };
    for (const e of entries) {
      const f = slice.entries.find((s) => s.name === e.name && s.descriptionHash === e.descriptionHash);
      const linked = [...textOf(f).matchAll(/@UUID\[(Compendium\.pf2e\.bestiary-effects\.Item\.[A-Za-z0-9]+)\]/g)].map((m) => m[1]);
      // The effect is what the item's own text links (Parry, Keep Up With Me!) and/or its selfEffect names (Parry, Rime Shield, Feast on Illness).
      const selfEffect = f.item.system.selfEffect?.uuid;
      if (e.name === "Bully's Rage") {
        // #2833: the effect the text links is a +2 status Intimidation and damage modifier with an unlimited pack duration; the row ends it at the end of the turn.
        expect(e.effect, e.key).toEqual({ uuid: effectUuid("a0nJK2mKHwWYzpdG"), until: "endOfTurn" });
        expect(linked, e.key).toEqual([effectUuid("a0nJK2mKHwWYzpdG")]);
        expect(e.reviewer, e.key).toContain("a0nJK2mKHwWYzpdG");
      } else if (want[e.name]) {
        expect(e.effect, e.key).toEqual({ uuid: effectUuid(want[e.name]) });
        expect([...linked, ...(selfEffect ? [selfEffect] : [])].length, e.key).toBeGreaterThan(0);
        for (const u of [...linked, ...(selfEffect ? [selfEffect] : [])]) expect(u, e.key).toBe(effectUuid(want[e.name]));
        expect(e.reviewer, e.key).toContain(want[e.name]);
      } else {
        expect(e.effect, e.key).toBeUndefined();
        expect(linked, e.key).toEqual([]);
        expect(selfEffect, e.key).toBeUndefined();
      }
    }
  });
  it("heal formulas and amounts equal the item's @Damage", () => {
    const heal = (name) => withText(name).map(({ e, text }) => [e.heal, [...text.matchAll(/@Damage\[(\d+d?\d*)\[healing\]\]/g)].map((m) => m[1])]);
    expect(heal("Feed on Blood")).toEqual([[{ formula: "4" }, ["4"]]]);
    expect(heal("Rampant Growth")).toEqual([[{ formula: "3d8" }, ["3d8"]]]);
    expect(heal("Suck Blood")).toEqual([[{ formula: "5" }, ["5"]], [{ perDamaged: 3 }, ["3"]]]); // #1587: the Giant Flea; #2799: the Flea Swarm
    expect(heal("Feed")).toEqual([[{ formula: "10" }, ["10"]]]); // #1587: the Vampire Rival Necromancer
    for (const [h, found] of heal("Soulfire Inhalation")) {
      expect(h).toEqual({ perDamaged: 10, excessAsTempHp: true, tempHpMinutes: 1 });
      expect(found).toEqual(["10"]);
    }
    for (const name of ["Paracountess's Parry", "Rime Shield", "Feast on Illness", "Keep Up With Me!"]) for (const { e } of withText(name)) expect(e.heal, name).toBeUndefined();
  });
  it("Rime Shield's four entries differ by temp HP and each matches only its own text", () => {
    const rime = withText("Rime Shield");
    expect(rime).toHaveLength(4);
    for (const { e, text } of rime) {
      expect(e.tempHp, e.key).toBe(Number(/(\d+) temporary Hit Points/.exec(text)[1]));
      for (const other of rime) if (other.e !== e) expect(matchEventEntry(entries, itemOf({ name: "Rime Shield" }, other.text))).toBe(other.e);
    }
    expect(rime.map(({ e }) => e.tempHp).sort((a, b) => a - b)).toEqual([5, 10, 15, 20]);
    expect(new Set(rime.map(({ e }) => e.key)).size).toBe(4);
    const dragon = (n) => rime.find(({ e }) => e.tempHp === n);
    expect(byActor("Rime Dragon (Young").actors[0]).toMatch(/Young/);
    expect(matchEventEntry(entries, itemOf(byActor("Rime Dragon (Young")))).toBe(dragon(5).e);
    expect(matchEventEntry(entries, itemOf(byActor("Rime Dragon (Adult")))).toBe(dragon(10).e);
    expect(matchEventEntry(entries, itemOf(byActor("Rime Dragon (Ancient")))).toBe(dragon(15).e);
    expect(matchEventEntry(entries, itemOf(byActor("Rime Archdragon")))).toBe(dragon(20).e);
  });
  it("Feast on Illness gains 30 temporary Hit Points; no other entry sets tempHp", () => {
    const [{ e, text }] = withText("Feast on Illness");
    expect(e.tempHp).toBe(30);
    expect(text).toMatch(/gaining 30 temporary hit points for 1 minute/);
    for (const x of entries.filter((y) => !["Rime Shield", "Feast on Illness"].includes(y.name))) expect(x.tempHp, x.key).toBeUndefined();
  });
  it("saves: Consume Thoughts Will DC 25, Drain Dreams Will DC 34, equal to the @Check", () => {
    const [ct] = withText("Consume Thoughts");
    expect(/@Check\[will\|dc:(\d+)\]/.exec(ct.text)[1]).toBe("25");
    expect(ct.e.rider).toEqual({
      kind: "saveOutcomes", save: "will", dc: 25, immunityMinutes: 1,
      outcomes: {
        success: {},
        failure: { condition: { slug: "stupefied", value: 2, minutes: 1 }, heal: "1d12" },
        criticalFailure: { condition: { slug: "stupefied", value: 3, minutes: 1 }, heal: "2d12", whenAlready: { slug: "stupefied", also: { slug: "confused", rounds: 1 } } },
      },
    });
    expect(ct.text).toMatch(/Stupefied 2\}[^]*1d12\[healing\]/);
    expect(ct.text).toMatch(/Stupefied 3\}[^]*2d12\[healing\][^]*Confused/);
    const [dd] = withText("Drain Dreams");
    expect(/@Check\[will\|dc:(\d+)\]/.exec(dd.text)[1]).toBe("34");
    expect(/@Damage\[(\d+)\[healing\]\]/.exec(dd.text)[1]).toBe("32");
    expect(dd.e.frequency).toEqual({ max: 1, per: "round" });
    expect(dd.text).toMatch(/for 1 week/);
    expect(dd.e.rider).toEqual({
      kind: "saveOutcomes", save: "will", dc: 34,
      outcomes: {
        success: {},
        failure: { condition: { slug: "stupefied", value: 1, minutes: 10080 }, heal: "32", whenAlready: { slug: "stupefied", increaseBy: 1, max: 5, noHeal: true } },
        criticalFailure: { condition: { slug: "stupefied", value: 2, minutes: 10080 }, heal: "32", whenAlready: { slug: "stupefied", increaseBy: 1, max: 5, noHeal: true } },
      },
    });
    expect(dd.text).toMatch(/Stupefied 5\}/);
    expect(dd.text).toMatch(/Stupefied 1\}[^]*Stupefied 2\}[^]*critical failure/);
  });
  it("riders: Drained 1 until healing, ally effect within 30 feet but not troops, Rampant Growth conditions", () => {
    const [fb] = withText("Feed on Blood");
    expect(fb.e.rider).toEqual({ kind: "condition", slug: "drained", value: 1, endsOnHealing: true });
    expect(fb.text).toMatch(/Drained 1\}[^]*until it receives healing of any kind or amount/);
    // #1587: Drained 1 with no until-healed clause (so no endsOnHealing); Feed drains nothing but deals the Fangs' minimum damage
    const [sb] = withText("Suck Blood");
    expect(sb.e.rider).toEqual({ kind: "condition", slug: "drained", value: 1 });
    expect(sb.text).toMatch(/becomes @UUID\[[^\]]*\]\{Drained 1\}[^]*regains @Damage\[5\[healing\]\]/);
    expect(sb.text).not.toMatch(/until it receives healing/);
    const [fd] = withText("Feed");
    expect(fd.e.rider).toBeUndefined();
    expect(fd.e.damage).toEqual({ kind: "minimumOfStrike" });
    expect(fd.text).toMatch(/dealing minimum jaws damage and regaining @Damage\[10\[healing\]\]/);
    for (const x of entries.filter((y) => y.name !== "Feed")) expect(x.damage, x.key).toBeUndefined();
    const [ku] = withText("Keep Up With Me!");
    expect(ku.e.rider).toEqual({ kind: "allyEffect", rangeFeet: 30, excludeTraits: ["troop"] });
    expect(ku.text).toMatch(/one ally within 30 feet/);
    const [rg] = withText("Rampant Growth");
    expect(rg.e.rider).toEqual({ kind: "healConditions", remove: ["fatigued", "slowed"], reduce: { slug: "enfeebled", by: 2 } });
    expect(rg.text).toMatch(/Fatigued\}[^]*Slowed\}[^]*Enfeebled\}[^]*by 2/);
  });
  it("only Drain Dreams carries a frequency (once per round, as its item says)", () => {
    for (const e of entries.filter((x) => x.name !== "Drain Dreams")) expect(e.frequency, e.key).toBeUndefined();
    for (const f of slice.entries) expect(f.item.system.frequency?.max ?? null, f.name).toBe(f.name === "Drain Dreams" ? 1 : null);
  });
});

describe("the Flea Swarm's Suck Blood (#2799, was deferred from #1587)", () => {
  const f = () => byActor("Flea Swarm");
  const entry = () => matchEventEntry(entries, itemOf(f()));
  it("nothing is deferred any more, and the real text matches exactly its own entry (the Giant Flea's different text keeps its own)", () => {
    expect(DEFERRED).toEqual([]);
    expect(descriptionHash(textOf(f()))).toBe("1b25ea24adb6a4");
    expect(textOf(f())).toMatch(/last action was Swarming Bites/);
    expect(entry()).toMatchObject({ key: "event-history|suck-blood-flea-swarm", cost: 1 });
    expect(entryOfActor("Giant Flea").key).toBe("event-history|suck-blood-giant-flea");
    expect(entry().fixture).toEqual({ name: "Suck Blood", cost: 1, descriptionHash: "1b25ea24adb6a4" });
  });
  it("requires a Swarming Bites that damaged someone, heals 3 per victim and drains every damaged victim by 1 (no temp HP, no until-healed)", () => {
    expect(entry().requirements).toEqual([{ type: "lastActionWas", name: "Swarming Bites", damaged: true }]);
    expect(entry().heal).toEqual({ perDamaged: 3 });
    expect(entry().rider).toEqual({ kind: "condition", slug: "drained", value: 1, targets: "damaged" });
    expect(entry().reviewer).toMatch(/already Drained/i);
  });
  it("the two schema extensions: perDamaged without the temp-HP fields validates, with only one does not; targets damaged validates, all does not", () => {
    const base = () => structuredClone(raw.entries.find((e) => e.key === "event-history|suck-blood-flea-swarm"));
    const ok = (e) => validateEventTable({ version: 1, entries: [e] });
    expect(ok(base()).problems).toEqual([]);
    const onlyTemp = base(); onlyTemp.heal = { perDamaged: 3, excessAsTempHp: true };
    expect(ok(onlyTemp).entries).toEqual([]);
    const onlyMinutes = base(); onlyMinutes.heal = { perDamaged: 3, tempHpMinutes: 1 };
    expect(ok(onlyMinutes).entries).toEqual([]);
    const both = base(); both.heal = { perDamaged: 3, excessAsTempHp: true, tempHpMinutes: 1 };
    expect(ok(both).problems).toEqual([]);
    const all = base(); all.rider.targets = "all";
    expect(ok(all).entries).toEqual([]);
    const noTargets = base(); delete noTargets.rider.targets;
    expect(ok(noTargets).problems).toEqual([]);
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate({ ...raw, entries: [base()] }), JSON.stringify(validate.errors)).toBe(true);
    expect(validate({ ...raw, entries: [onlyTemp] })).toBe(false);
    expect(validate({ ...raw, entries: [all] })).toBe(false);
  });
  it("Soulfire Inhalation still validates with both temp-HP fields (the existing shape)", () => {
    const soul = raw.entries.find((e) => e.name === "Soulfire Inhalation");
    expect(soul.heal.excessAsTempHp).toBe(true);
    expect(validateEventTable({ version: 1, entries: [structuredClone(soul)] }).problems).toEqual([]);
  });
});

describe("the left-out items", () => {
  const names = ["Parasitic Rejuvenation", "Eye Pluck", "Tooth Tug", "My Turn!", "Heart Break", "Painted Replica", "Revealing Hypothesis"];
  it("are listed with a reason and never have an entry", () => {
    expect(LEFT_OUT.map((l) => l.name).sort()).toEqual([...names].sort());
    for (const l of LEFT_OUT) expect(l.reason.length, l.name).toBeGreaterThan(20);
    for (const f of slice.leftOut) {
      expect(names).toContain(f.name);
      expect(entries.some((e) => e.name === f.name), f.name).toBe(false);
      expect(matchEventEntry(entries, itemOf(f)), f.name).toBeNull();
    }
    expect(new Set(slice.leftOut.map((f) => f.name))).toEqual(new Set(names));
  });
  it("Wicked Bite is not in this table", () => {
    expect(entries.some((e) => e.name === "Wicked Bite")).toBe(false);
    expect(LEFT_OUT.some((l) => l.name === "Wicked Bite")).toBe(false);
  });
  it("the audit: no built item is unreviewed, an unseen variant is", () => {
    const unreviewed = (list) => list.filter((f) => !entries.some((e) => e.name === f.name && e.descriptionHash === descriptionHash(textOf(f))));
    expect(unreviewed(slice.entries)).toEqual([]);
    const made = { name: "Rime Shield", item: { system: { description: { value: "<p>The rime dragon's last action was to Fly at least 40 feet. It gains 99 temporary Hit Points.</p>" } } } };
    expect(unreviewed([...slice.entries, made])).toEqual([made]);
  });
});

describe("validateEventTable", () => {
  const good = { ...raw.entries.find((e) => e.name === "Paracountess's Parry") };
  const run = (...es) => validateEventTable({ version: 1, entries: es });
  it("accepts every shipped entry shape", () => {
    expect(run(...raw.entries).problems).toEqual([]);
  });
  it("rejects an unknown predicate, a bad predicate field and an empty requirement list", () => {
    for (const requirements of [
      [{ type: "lastActionIs", name: "x" }],
      [{ type: "lastActionWas", color: "red" }],
      [{ type: "lastActionWas", kind: "dance" }],
      [{ type: "lastActionWas" }],
      [{ type: "usedAbilityRecently", name: "x", window: "year" }],
      [{ type: "heldCreatureTookDamage", source: "eaten", noOtherAction: true }],
      [],
    ]) {
      const r = run({ ...good, requirements });
      expect(r.entries, JSON.stringify(requirements)).toHaveLength(0);
      expect(r.problems.length).toBeGreaterThan(0);
    }
  });
  it("rejects an unknown rider kind and a malformed rider", () => {
    const tendrils = raw.entries.find((e) => e.name === "Feed on Blood");
    for (const rider of [
      { kind: "teleport" },
      { kind: "condition", slug: "drained" },
      { kind: "condition", slug: "drained", value: 1, endsOnHealing: false },
      { kind: "allyEffect", rangeFeet: 30 },
      { kind: "healConditions", remove: "fatigued" },
      { kind: "saveOutcomes", save: "will", dc: 25, outcomes: {} },
    ]) {
      const r = run({ ...tendrils, rider });
      expect(r.entries, JSON.stringify(rider)).toHaveLength(0);
      expect(r.problems.length).toBeGreaterThan(0);
    }
  });
  it("rejects a missing or malformed hash, a bad effect, cost, heal, key and reviewer", () => {
    for (const bad of [
      { ...good, descriptionHash: undefined },
      { ...good, descriptionHash: "xyz" },
      { ...good, fixture: { ...good.fixture, descriptionHash: "0".repeat(14) } },
      { ...good, fixture: undefined },
      { ...good, effect: { uuid: "not a uuid" } },
      { ...good, cost: 4 },
      { ...good, cost: "1" },
      { ...good, tempHp: 0 },
      { ...good, heal: { formula: "lots" } },
      { ...good, heal: { perDamaged: 10, excessAsTempHp: true } }, // #2799: perDamaged alone is valid now, but only one of the temp-HP fields is not
      { ...good, damage: { kind: "maximumOfStrike" } },
      { ...good, damage: "minimumOfStrike" },
      { ...good, damage: { kind: "minimumOfStrike", extra: 1 } },
      { ...good, frequency: { max: 1, per: "fortnight" } },
      { ...good, key: "parry" },
      { ...good, reviewer: "" },
      { ...good, name: "" },
      { ...good, effect: undefined },
    ]) {
      const r = run(bad);
      expect(r.entries, JSON.stringify(bad)).toHaveLength(0);
      expect(r.problems.length).toBeGreaterThan(0);
    }
  });
  it("drops a duplicate key and a duplicate name and hash, keeping the rest", () => {
    const other = raw.entries.find((e) => e.name === "Feed on Blood");
    const r = run(good, good, { ...good, key: "event-history|dup-pin" }, other);
    expect(r.entries).toHaveLength(2);
    expect(r.problems).toHaveLength(2);
  });
  it("reports a non-table", () => {
    expect(validateEventTable(null).problems).toHaveLength(1);
    expect(validateEventTable({}).entries).toEqual([]);
  });
});

describe("the set/get table seam", () => {
  it("stores and clears the cached table", () => {
    setEventTable(entries);
    expect(getEventTable()).toBe(entries);
    setEventTable(null);
    expect(getEventTable()).toEqual([]);
  });
});
