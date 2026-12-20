import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import Ajv from "ajv";
import { validateGrabSaveTable, grabSaveEntryFor, grabSaveTargets, describeGrabSaveOffer, ABILITIES } from "../scripts/npc-grab-save.mjs";
import { DEATH_GRIP_ABILITY, DEVOUR_LIFE_ABILITY, curseProblems, curseMatches, curseTargets, describeCurseOffer } from "../scripts/curse-abilities.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { SLICE, DEATH_GRIP_HASH, DEVOUR_LIFE_HASH, WASTING_CURSE_HASH, realItem, makeActor, liveImmunity } from "./helpers/curse-fixture.mjs";
import { deathGripEffect } from "../scripts/death-curse.mjs";

// #2763 Task 1: the Death Grip (Unrisen, The Mistake, Unrisen Slithermaw) and Devour Life (Baykok) entries of the grab-save table, pinned by
// descriptionHash against the real pf2e 8.7.2 items (the committed slice; the carrier-completeness test reads the packs through checkPf2eDataDir).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = load("data/npc-grab-save-abilities.json");
const schema = load("data/schema/npc-grab-save-abilities.schema.json");
const { entries, problems } = validateGrabSaveTable(raw);
const curse = entries.filter((e) => e.ability === DEATH_GRIP_ABILITY || e.ability === DEVOUR_LIFE_ABILITY);
const withText = (item, text) => ({ ...item, system: { ...item.system, description: { value: text } } });
const liveShaped = (item) => ({ ...item, slug: null, _source: { system: structuredClone(item.system) }, system: { ...item.system, traits: { value: new Set(item.system.traits.value) } }, toMessage() {} });

describe("the slice of real pf2e 8.7.2 items", () => {
  it("each fixture text hashes to the pin the plan printed", () => {
    for (const [actor, hash] of Object.entries(DEATH_GRIP_HASH)) expect(descriptionHash(realItem(actor, "Death Grip").system.description.value), actor).toBe(hash);
    expect(descriptionHash(realItem("Baykok", "Devour Life").system.description.value)).toBe(DEVOUR_LIFE_HASH);
    expect(descriptionHash(realItem("Baykok", "Wasting Curse").system.description.value)).toBe(WASTING_CURSE_HASH);
  });
});

describe("the shipped table", () => {
  it("validates against its schema and the runtime validator and holds the four new entries", () => {
    expect(ABILITIES).toContain(DEATH_GRIP_ABILITY);
    expect(ABILITIES).toContain(DEVOUR_LIFE_ABILITY);
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(curse.map((e) => e.descriptionHash).sort()).toEqual([...Object.values(DEATH_GRIP_HASH).filter((h) => h !== DEATH_GRIP_HASH.Opkherab), DEVOUR_LIFE_HASH].sort());
    for (const e of curse) expect(e.fixture).toEqual({ name: e.name, descriptionHash: e.descriptionHash });
  });
  it("the Unrisen, The Mistake and the Slithermaw carry their own DC and the traits their text halves", () => {
    const by = (h) => curse.find((e) => e.descriptionHash === h);
    expect(by(DEATH_GRIP_HASH.Unrisen)).toMatchObject({ ability: "deathGrip", requires: "livingHeldGrabbedOrRestrained", save: "fortitude", dc: 30, doomed: 1, halves: ["healing", "vitality"] });
    expect(by(DEATH_GRIP_HASH["The Mistake"])).toMatchObject({ dc: 32, halves: ["healing", "vitality"] });
    expect(by(DEATH_GRIP_HASH["Unrisen Slithermaw"])).toMatchObject({ dc: 40, halves: ["vitality"] });
  });
  it("Devour Life: Fortitude DC 26, Drained 1, 20 temporary HP for an hour, the wasting curse pinned", () => {
    expect(curse.find((e) => e.ability === "devourLife")).toMatchObject({ requires: "helplessHumanoidAdjacent", save: "fortitude", dc: 26, drained: 1, userTempHp: { amount: 20, seconds: 3600 }, wasting: { name: "Wasting Curse", passiveHash: WASTING_CURSE_HASH, dc: 26, killAt: 5 } });
  });
});

describe("matching the real items", () => {
  it.each([["Unrisen"], ["The Mistake"], ["Unrisen Slithermaw"]])("%s's Death Grip matches its own entry, plain and live-shaped, and the DC is the item's own", (actor) => {
    const item = realItem(actor, "Death Grip");
    const found = grabSaveEntryFor(item, entries);
    expect(found).toMatchObject({ ability: "deathGrip", descriptionHash: DEATH_GRIP_HASH[actor] });
    expect(grabSaveEntryFor(liveShaped(item), entries)).toBe(found);
    expect(Number(/@Check\[fortitude\|dc:(\d+)/.exec(item.system.description.value)[1])).toBe(found.dc);
  });
  it("the Baykok's Devour Life matches, plain and live-shaped", () => {
    const item = realItem("Baykok", "Devour Life");
    expect(grabSaveEntryFor(item, entries)).toMatchObject({ ability: "devourLife" });
    expect(grabSaveEntryFor(liveShaped(item), entries)?.descriptionHash).toBe(DEVOUR_LIFE_HASH);
  });
  it("Opkherab's passive, Locus of Death's reaction, Exthenios's passive, Sarvel's Devour Life and the Wasting Curse match nothing", () => {
    for (const [actor, name] of [["Opkherab", "Death Grip"], ["Locus of Death", "Death Grip"], ["Exthenios", "Death Grip"], ["Sarvel Ever-Hunger", "Devour Life"], ["Baykok", "Wasting Curse"]]) expect(grabSaveEntryFor(realItem(actor, name), entries), actor).toBeNull();
  });
  it("a changed DC, a changed word or another name drops the entry", () => {
    const item = realItem("Unrisen", "Death Grip");
    const text = item.system.description.value;
    expect(grabSaveEntryFor(withText(item, text.replace("dc:30", "dc:31")), entries)).toBeNull();
    expect(grabSaveEntryFor(withText(item, text.replace("only half", "only a third")), entries)).toBeNull();
    expect(grabSaveEntryFor({ ...item, name: "Grip" }, entries)).toBeNull();
    const dl = realItem("Baykok", "Devour Life");
    expect(grabSaveEntryFor(withText(dl, dl.system.description.value.replace("dc:26", "dc:27")), entries)).toBeNull();
    expect(grabSaveEntryFor(withText(dl, dl.system.description.value.replace("20 temporary", "21 temporary")), entries)).toBeNull();
  });
  it("an entry whose DC no longer equals the item's own @Check is dropped", () => {
    const tampered = entries.map((e) => (e.ability === "deathGrip" ? { ...e, dc: e.dc + 1 } : e));
    expect(grabSaveEntryFor(realItem("Unrisen", "Death Grip"), tampered)).toBeNull();
  });
  it("curseMatches refuses a null entry, a text with no save, or a second save", () => {
    const e = curse.find((x) => x.dc === 30);
    const item = realItem("Unrisen", "Death Grip");
    expect(curseMatches(item, e)).toBe(true);
    expect(curseMatches(item, null)).toBe(false);
    expect(curseMatches(withText(item, item.system.description.value.replace(/@Check\[[^\]]*\]/, "a save")), e)).toBe(false);
    expect(curseMatches(withText(item, `${item.system.description.value} @Check[fortitude|dc:30]`), e)).toBe(false);
  });
});

describe("validation", () => {
  const good = (h) => structuredClone(curse.find((e) => e.descriptionHash === h));
  const run = (h, mutate) => { const e = good(h); mutate(e); return curseProblems(e); };
  it.each([
    ["an unknown field", DEATH_GRIP_HASH.Unrisen, (e) => { e.extra = 1; }],
    ["a bad requires", DEATH_GRIP_HASH.Unrisen, (e) => { e.requires = "heldGrabbed"; }],
    ["no halves", DEATH_GRIP_HASH.Unrisen, (e) => { delete e.halves; }],
    ["an unknown halved trait", DEATH_GRIP_HASH.Unrisen, (e) => { e.halves = ["fire"]; }],
    ["a Will save", DEATH_GRIP_HASH.Unrisen, (e) => { e.save = "will"; }],
    ["a Doomed value of 2", DEATH_GRIP_HASH.Unrisen, (e) => { e.doomed = 2; }],
    ["a bad hash", DEATH_GRIP_HASH.Unrisen, (e) => { e.descriptionHash = "xyz"; }],
    ["a fixture that disagrees", DEATH_GRIP_HASH.Unrisen, (e) => { e.fixture.name = "Other"; }],
    ["no userTempHp", DEVOUR_LIFE_HASH, (e) => { delete e.userTempHp; }],
    ["no wasting", DEVOUR_LIFE_HASH, (e) => { delete e.wasting; }],
    ["a wasting kill at 4", DEVOUR_LIFE_HASH, (e) => { e.wasting.killAt = 4; }],
    ["a deathGrip field on Devour Life", DEVOUR_LIFE_HASH, (e) => { e.halves = ["healing"]; }],
  ])("a table entry with %s has problems", (_n, h, mutate) => {
    expect(run(h, mutate).length).toBeGreaterThan(0);
  });
  it("the good entries have none, and a bad one is dropped by the shared validator while the rest load", () => {
    for (const e of curse) expect(curseProblems(e)).toEqual([]);
    const bad = { ...structuredClone(curse[0]), dc: 0 };
    const r = validateGrabSaveTable({ version: 1, entries: [bad, structuredClone(curse[1])] });
    expect(r.entries).toHaveLength(1);
    expect(r.problems.length).toBeGreaterThan(0);
  });
});

// ---- the offer rules ----
const inReachAll = () => true;
const baseDeps = (extra = {}) => ({ heldIds: () => [], hasCondition: (a, s) => a.hasCondition(s), inReach: inReachAll, adjacent: inReachAll, isLiving: (a) => !a.system.traits.value.includes("undead"), targetHasTrait: (a, t) => a.system.traits.value.includes(t), ...extra });
const combatantOf = (actor, id = actor.id) => ({ id, actor, name: actor.name, isDefeated: false, tokenId: `t-${id}`, token: { id: `t-${id}` } });
const unrisen = () => makeActor({ id: "unr", name: "Unrisen", traits: ["undead", "unholy"] });
const victim = (id, o = {}) => makeActor({ id, traits: ["human", "humanoid"], ...o });
const dg = (dc = 30) => curse.find((e) => e.ability === "deathGrip" && e.dc === dc);
const devour = () => curse.find((e) => e.ability === "devourLife");
const baykok = (live = false) => makeActor({ id: "bay", name: "Baykok", traits: ["undead", "unholy"], live, items: [realItem("Baykok", "Devour Life"), realItem("Baykok", "Wasting Curse")] });

describe.each([[false], [true]])("Death Grip's offer rule (live shape %s)", (live) => {
  const pool = (specs) => specs.map(([id, o]) => combatantOf(victim(id, { live, immunities: [], ...o })));
  const targets = (specs, deps = {}) => grabSaveTargets({ combatant: combatantOf(unrisen()), entry: dg(), pool: pool(specs), deps: baseDeps({ heldIds: () => specs.filter(([, o]) => !o?.notHeld).map(([id]) => id), ...deps }) }).map((t) => t.id);
  it("a living creature held and Grabbed or Restrained by the user is a target", () => {
    expect(targets([["a", { conditions: { grabbed: 1 } }], ["b", { conditions: { restrained: 1 } }]]).sort()).toEqual(["a", "b"]);
  });
  it("not one the user does not hold, one with neither condition or a non-living one", () => {
    expect(targets([["a", { conditions: { grabbed: 1 }, notHeld: true }]])).toEqual([]);
    expect(targets([["a", { conditions: { prone: 1 } }]])).toEqual([]);
    expect(targets([["a", { conditions: { grabbed: 1 }, traits: ["undead"] }]])).toEqual([]);
  });
  it("a creature immune to curses is not a target; one immune to something else is; an unreadable immunity list fails closed", () => {
    const row = (type) => (live ? liveImmunity(type) : { type, exceptions: [] });
    expect(targets([["a", { conditions: { grabbed: 1 }, immunities: [row("curse")] }]])).toEqual([]);
    expect(targets([["a", { conditions: { grabbed: 1 }, immunities: [row("fire")] }]])).toEqual(["a"]);
    const p = pool([["a", { conditions: { grabbed: 1 } }]]);
    p[0].actor.attributes.immunities = undefined;
    expect(grabSaveTargets({ combatant: combatantOf(unrisen()), entry: dg(), pool: p, deps: baseDeps({ heldIds: () => ["a"] }) })).toEqual([]);
  });
  it("a creature already under THIS unrisen's curse comes after an uncursed one", () => {
    const me = combatantOf(unrisen());
    const p = pool([["a", { conditions: { grabbed: 1 } }], ["b", { conditions: { grabbed: 1 } }]]);
    p[0].actor.createEmbeddedDocuments("Item", [deathGripEffect({ source: { actorId: "unr", tokenId: "t-unr", name: "Unrisen" }, halves: ["healing", "vitality"], dc: 30 })]);
    const ids = grabSaveTargets({ combatant: me, entry: dg(), pool: p, deps: baseDeps({ heldIds: () => ["a", "b"] }) }).map((t) => t.id);
    expect(ids).toEqual(["b", "a"]);
  });
  it("the offer text names the Doomed value and the halving", () => {
    expect(describeGrabSaveOffer(dg(), "Aria")).toMatch(/Aria.*Fortitude DC 30.*Doomed 1.*half/);
    expect(describeCurseOffer(dg(40), "Aria")).toMatch(/vitality/);
  });
});

describe.each([[false], [true]])("Devour Life's offer rule (live shape %s)", (live) => {
  const run = (specs, { me = baykok(live), deps = {} } = {}) => {
    const pool = specs.map(([id, o]) => combatantOf(victim(id, { live, ...o })));
    return grabSaveTargets({ combatant: combatantOf(me), entry: devour(), pool, deps: baseDeps(deps) }).map((t) => t.id);
  };
  it("an adjacent living humanoid that is Paralyzed, Restrained or Unconscious is a target", () => {
    expect(run([["p", { conditions: { paralyzed: 1 } }], ["r", { conditions: { restrained: 1 } }], ["u", { conditions: { unconscious: 1 } }]]).sort()).toEqual(["p", "r", "u"]);
  });
  it("not a Grabbed one, an awake one, a non-humanoid, a non-living one or one that is not adjacent", () => {
    expect(run([["g", { conditions: { grabbed: 1 } }]])).toEqual([]);
    expect(run([["w", {}]])).toEqual([]);
    expect(run([["o", { conditions: { unconscious: 1 }, traits: ["ooze"] }]])).toEqual([]);
    expect(run([["z", { conditions: { unconscious: 1 }, traits: ["undead", "humanoid"] }]])).toEqual([]);
    expect(run([["f", { conditions: { unconscious: 1 } }]], { deps: { adjacent: () => false } })).toEqual([]);
  });
  it("a baykok whose Wasting Curse text changed (or that has no Wasting Curse) offers nothing", () => {
    const changed = baykok(live);
    changed.store.find((i) => i.name === "Wasting Curse").system.description.value += " Extra.";
    expect(run([["u", { conditions: { unconscious: 1 } }]], { me: changed })).toEqual([]);
    const none = makeActor({ id: "bay", traits: ["undead"], live, items: [realItem("Baykok", "Devour Life")] });
    expect(run([["u", { conditions: { unconscious: 1 } }]], { me: none })).toEqual([]);
  });
  it("a target immune to curses is not offered", () => {
    expect(run([["u", { conditions: { unconscious: 1 }, immunities: [live ? liveImmunity("curse") : { type: "curse", exceptions: [] }] }]])).toEqual([]);
  });
  it("an uncursed target comes before one already under this baykok's wasting curse", () => {
    const me = baykok(live);
    const a = victim("a", { live, conditions: { unconscious: 1 } });
    const b = victim("b", { live, conditions: { unconscious: 1 } });
    a.createEmbeddedDocuments("Item", [{ name: "Effect: Wasting Curse", type: "effect", system: { slug: "effect-wasting-curse" }, flags: { "pf2e-dungeon-crawl": { wastingCurse: { sourceActorId: "bay", sourceTokenId: "t-bay", dc: 26 } } } }]);
    const ids = grabSaveTargets({ combatant: combatantOf(me), entry: devour(), pool: [combatantOf(a), combatantOf(b)], deps: baseDeps() }).map((t) => t.id);
    expect(ids).toEqual(["b", "a"]);
  });
  it("the offer text names the save, Drained and the temporary HP", () => {
    expect(describeGrabSaveOffer(devour(), "Aria")).toMatch(/Aria.*Fortitude DC 26.*Drained 1.*20 temporary/);
  });
});

describe("every carrier in the pinned packs is an entry or a recorded left-out", () => {
  const data = checkPf2eDataDir();
  const LEFT_OUT = new Map([["Opkherab", "passive: npc-curse-passives.json"], ["Locus of Death", "a haunt reaction (Will save, Frightened)"], ["Exthenios", "a Disarm-degree passive; no Disarm intercept"], ["Sarvel Ever-Hunger", "60 void damage, no DC in the text"]]);
  it.skipIf(!data.ok)("every Death Grip / Devour Life item of every pack creature is either one of the four entries or on the left-out list", () => {
    const found = [];
    const walk = (dir) => { for (const f of readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, f.name); if (f.isDirectory()) walk(p); else if (f.name.endsWith(".json")) { const text = readFileSync(p, "utf8"); if (!/"name": ?"(Death Grip|Devour Life)"/.test(text)) continue; const d = JSON.parse(text); for (const i of d.items ?? []) if (i.name === "Death Grip" || i.name === "Devour Life") found.push({ actor: d.name, name: i.name, hash: descriptionHash(i.system.description.value) }); } } };
    walk(data.packsDir);
    expect(found.length).toBeGreaterThanOrEqual(8);
    const entryHashes = new Set(curse.map((e) => e.descriptionHash));
    const unaccounted = found.filter((f) => !entryHashes.has(f.hash) && !LEFT_OUT.has(f.actor));
    expect(unaccounted).toEqual([]);
    expect(found.filter((f) => entryHashes.has(f.hash)).map((f) => f.actor).sort()).toEqual(["Baykok", "The Mistake", "Unrisen", "Unrisen Slithermaw"]);
  });
});
