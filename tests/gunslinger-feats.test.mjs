import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { computeGunslingerVocabularyEntries } from "../scripts/dungeon-combat.mjs";
import { buildFeatCandidates, buildFeatVocabulary, lastActionTypeOf } from "../scripts/agent-candidates.mjs";
import { GUNSLINGER_FEATS, findGunslingerFeat, firearmFacts, gunslingerAuditRows, maxRangeFeet, rangeIncrementFeet } from "../scripts/firearm-state.mjs";
import { makeStrike } from "./helpers/feat-execution-fixture.mjs";
import { ammoItem, firearmStrike, gunslingerSetup, installGlobals, liveWeapon } from "./helpers/firearm-fixture.mjs";

// #1390: the reviewed Gunslinger table (Reloading Strike, Running Reload, Phalanx Breaker, Warning Shot) and the
// vocabulary built from it. Feat items are the real pf2e 8.7.2 text from tests/fixtures/magus-gunslinger-feat-audit.json.

const AUDIT = JSON.parse(readFileSync(new URL("./fixtures/magus-gunslinger-feat-audit.json", import.meta.url), "utf8")).entries;
const real = (slug, over = {}) => {
  const e = AUDIT.find((x) => x.slug === slug);
  return {
    id: `id-${slug}`, slug, name: e.name, type: e.type,
    system: { description: { value: e.description }, actionType: { value: e.actionType }, actions: { value: e.actions }, traits: { value: [...e.traits] } },
    ...over,
  };
};

beforeEach(() => installGlobals());
afterEach(() => vi.restoreAllMocks());

const SLUGS = ["reloading-strike", "running-reload", "phalanx-breaker", "warning-shot", "risky-reload", "final-shot", "scatter-blast", "pistol-twirl", "cover-fire", "snipers-aim", "vital-shot", "headshot", "twin-shot-knockdown", "nightwave-springing-reload", "smoke-curtain", "alchemical-shot", "penetrating-fire", "paired-shots", "called-shot", "ostentatious-reload", "trick-shot", "siegebreaker", "blast-tackle", "clear-a-path", "raconteurs-reload", "spinning-crush"]; // #2284 adds siegebreaker and blast-tackle; // #1876 adds three, #1877 one, #1878 one, #1879 four, #1880 one, #2285 two, #2283 one, #2276 one, #2281 one, #2277 one, #2251 one
const PISTOL_ROUNDS = "rounds-flintlock-pistol";

describe("GUNSLINGER_FEATS table and findGunslingerFeat", () => {
  it("pins the twenty-six reviewed feats, each to its own kind", () => {
    expect([...GUNSLINGER_FEATS.keys()].sort()).toEqual([...SLUGS].sort());
    expect(GUNSLINGER_FEATS.get("reloading-strike").kind).toBe("reloadingStrike");
    expect(GUNSLINGER_FEATS.get("running-reload").kind).toBe("runningReload");
    expect(GUNSLINGER_FEATS.get("phalanx-breaker").kind).toBe("phalanxBreaker");
    expect(GUNSLINGER_FEATS.get("warning-shot").kind).toBe("warningShot");
    expect(GUNSLINGER_FEATS.get("pistol-twirl").kind).toBe("pistolTwirl");
    expect(GUNSLINGER_FEATS.get("cover-fire").kind).toBe("coverFire");
    expect(GUNSLINGER_FEATS.get("risky-reload").kind).toBe("riskyReload");
    expect(GUNSLINGER_FEATS.get("final-shot").kind).toBe("finalShot");
    expect(GUNSLINGER_FEATS.get("scatter-blast").kind).toBe("scatterBlast");
    expect(GUNSLINGER_FEATS.get("snipers-aim").kind).toBe("snipersAim"); // #1879
    expect(GUNSLINGER_FEATS.get("vital-shot").kind).toBe("vitalShot");
    expect(GUNSLINGER_FEATS.get("headshot").kind).toBe("headshot");
    expect(GUNSLINGER_FEATS.get("twin-shot-knockdown").kind).toBe("twinShotKnockdown");
    expect(GUNSLINGER_FEATS.get("nightwave-springing-reload").kind).toBe("nightwaveSpringingReload"); // #1880
    expect(GUNSLINGER_FEATS.get("clear-a-path").kind).toBe("clearAPath"); // #3164
    expect(GUNSLINGER_FEATS.get("raconteurs-reload").kind).toBe("raconteursReload");
    expect(GUNSLINGER_FEATS.get("spinning-crush").kind).toBe("spinningCrush");
  });
  it.each(SLUGS)("%s matches its real pf2e 8.7.2 item text", (slug) => {
    const entry = findGunslingerFeat(real(slug));
    expect(entry).toBe(GUNSLINGER_FEATS.get(slug));
    expect(entry.verifiedText.length).toBeGreaterThan(0);
    expect(entry.reviewer).toMatch(/#1390|#1876|#1877|#1878|#1879|#1880|#2285|#2283|#2276|#2281|#2277|#2251|#2284|#3164/);
  });
  it("a one-word text change disables the entry and warns once, naming the feat", () => {
    const item = real("phalanx-breaker");
    item.system.description.value = item.system.description.value.replace("half your level", "one third your level");
    expect(findGunslingerFeat(item)).toBeNull();
    expect(findGunslingerFeat(item)).toBeNull();
    expect(console.warn).toHaveBeenCalledTimes(1);
    expect(console.warn.mock.calls[0][0]).toMatch(/phalanx-breaker/);
  });
  it("an entry with no verifiedText is rejected, an unknown slug and a slugless item are not found", () => {
    const table = new Map([["warning-shot", { kind: "warningShot", verifiedText: [], reviewer: "x" }]]);
    expect(findGunslingerFeat(real("warning-shot"), table)).toBeNull();
    expect(findGunslingerFeat(real("warning-shot", { slug: "other-feat" }))).toBeNull();
    expect(findGunslingerFeat({ system: {} })).toBeNull();
    expect(findGunslingerFeat(null)).toBeNull();
  });
  it("gunslingerAuditRows lists the table sorted by slug", () => {
    const rows = gunslingerAuditRows();
    expect(rows.map((r) => r.slug)).toEqual([...SLUGS].sort());
    expect(rows[0]).toMatchObject({ slug: "alchemical-shot", kind: "alchemicalShot" }); // #2285: sorts before cover-fire
    expect(rows[1]).toMatchObject({ slug: "blast-tackle", kind: "blastTackle" }); // #2284: sorts before called-shot
    expect(rows[2]).toMatchObject({ slug: "called-shot", kind: "calledShot" }); // #2281: sorts before cover-fire
    expect(rows[3]).toMatchObject({ slug: "clear-a-path", kind: "clearAPath" }); // #3164: sorts before cover-fire
    expect(rows[4]).toMatchObject({ slug: "cover-fire", kind: "coverFire" });
    expect(rows.find((r) => r.slug === "phalanx-breaker")).toMatchObject({ kind: "phalanxBreaker" });
    expect(rows.every((r) => r.verifiedTextCount > 0 && r.reviewer)).toBe(true);
  });
});

describe("weapon range helpers", () => {
  it("the first range increment is system.range; the maximum is six increments unless the weapon names one", () => {
    const pistol = liveWeapon("flintlock-pistol");
    expect(rangeIncrementFeet(pistol)).toBe(40);
    expect(maxRangeFeet(pistol)).toBe(240);
    expect(maxRangeFeet(liveWeapon("flintlock-pistol", { sys: { maxRange: 100 } }))).toBe(100);
  });
  it("a live NPC thrown Strike names its increment as { increment } or a thrown-N trait (#1402)", () => {
    expect(rangeIncrementFeet({ system: { range: { increment: 20, max: 120 } } })).toBe(20);
    expect(rangeIncrementFeet({ system: { range: null, traits: { value: ["magical", "thrown-20"] } } })).toBe(20);
    expect(rangeIncrementFeet({ system: { range: null, traits: { value: ["thrown"] } } })).toBeNull();
    expect(rangeIncrementFeet({ system: { range: null, traits: { value: ["agile"] } } })).toBeNull();
  });
  it("melee weapons and nothing have no range", () => {
    expect(rangeIncrementFeet(liveWeapon("longsword"))).toBeNull();
    expect(maxRangeFeet(liveWeapon("longsword"))).toBeNull();
    expect(maxRangeFeet(null)).toBeNull();
  });
});

const foe = (id, { squares = 1, feet = squares * 5, los = true, actor = {} } = {}) => ({
  id, name: id.toUpperCase(), hasLineOfSight: los, distanceSquares: squares, distanceFeet: feet, tokenUuid: `T.${id}`, token: { id }, actor,
});

const fist = () => {
  const strike = makeStrike({ id: "fist", slug: "fist", type: "weapon", system: { category: "unarmed", range: null, traits: { value: [] }, equipped: { carryType: "held", handsHeld: 0 } } });
  strike.type = "strike";
  return strike;
};

/** A gunslinger holding `weapons`, with `feats` (real items) and optional extra strikes (unarmed). */
function gunslinger({ weapons, feats, stack = [ammoItem(PISTOL_ROUNDS, 5)], extraStrikes = [], held = [] }) {
  const { actor } = gunslingerSetup({ weapons, stack, feats, strikes: [...weapons.map(firearmStrike), ...extraStrikes] });
  actor.items = [...actor.items, ...held];
  return actor;
}
const run = (actor, foes = [foe("orc")], actions = 3, over = {}) =>
  computeGunslingerVocabularyEntries(actor, foes, actions, { featureCtx: { firearms: firearmFacts(actor) }, gridDistanceFt: 5, demoralizeImmune: () => false, ...over });
const kindsOf = (entries) => entries.map((e) => e.gunslingerKind);

describe("Reloading Strike entries", () => {
  const setup = (over = {}) => {
    const pistol = liveWeapon("flintlock-pistol", { rounds: 0, ...(over.pistol ?? {}) });
    const sword = liveWeapon("longsword");
    const weapons = over.weapons ?? [pistol, sword];
    return { pistol, sword, actor: gunslinger({ weapons, feats: [real("reloading-strike")], ...(over.actor ?? {}) }) };
  };

  it("one entry per (firearm, one-handed melee weapon, foe in reach), carrying everything the executor needs", () => {
    const { pistol, sword, actor } = setup();
    const entries = run(actor, [foe("orc"), foe("goblin"), foe("ogre", { squares: 4 })]);
    expect(entries).toHaveLength(2);
    const orc = entries.find((e) => e.targetId === "orc");
    expect(orc).toMatchObject({
      kind: "gunslinger", gunslingerKind: "reloadingStrike", itemId: "id-reloading-strike", name: "Reloading Strike", cost: 1,
      weaponId: pistol.id, weaponSlug: "longsword", baseSlug: "gunslinger:reloading-strike", targetId: "orc",
    });
    expect(orc.slug).toBe("gunslinger:reloading-strike:flintlock-pistol:longsword");
    expect(orc.summary).toMatch(/Flintlock Pistol/);
    expect(orc.summary).toMatch(/longsword/);
    expect(orc.summary).toMatch(/ORC/);
    expect(sword.id).toBeTruthy();
  });
  it("with the other hand empty it strikes unarmed", () => {
    const pistol = liveWeapon("flintlock-pistol", { rounds: 0 });
    const actor = gunslinger({ weapons: [pistol], feats: [real("reloading-strike")], extraStrikes: [fist()] });
    const entries = run(actor);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ weaponId: pistol.id, weaponSlug: "fist", targetId: "orc" });
  });
  it("not offered when the other hand holds a shield or a second firearm", () => {
    const shield = { id: "shield", type: "shield", system: { equipped: { carryType: "held", handsHeld: 1 } } };
    const pistol = liveWeapon("flintlock-pistol");
    expect(run(gunslinger({ weapons: [pistol], feats: [real("reloading-strike")], extraStrikes: [fist()], held: [shield] }))).toEqual([]);
    const two = [liveWeapon("flintlock-pistol"), liveWeapon("flintlock-pistol")];
    expect(run(gunslinger({ weapons: two, feats: [real("reloading-strike")], extraStrikes: [fist()] }))).toEqual([]);
  });
  it("not offered for a two-handed firearm or one held in two hands", () => {
    const arquebus = liveWeapon("arquebus", { handsHeld: 2 });
    expect(run(gunslinger({ weapons: [arquebus], feats: [real("reloading-strike")], extraStrikes: [fist()], stack: [ammoItem("rounds-arquebus", 3)] }))).toEqual([]);
  });
  it("needs a reload it can finish with one Interact: ammo on hand, an empty chamber, a reload of 1", () => {
    expect(run(setup({ actor: { stack: [] } }).actor)).toEqual([]);
    expect(run(setup({ pistol: { rounds: 1 } }).actor)).toEqual([]);
    expect(run(setup({ pistol: { sys: { reload: { value: "2" } } } }).actor)).toEqual([]);
    expect(run(setup({ pistol: { sys: { reload: { value: "-" } } } }).actor)).toEqual([]);
  });
  it("a capacity weapon with a chamber left is reloadable", () => {
    const slide = liveWeapon("slide-pistol", { capacity: 5, rounds: 2 });
    const actor = gunslinger({ weapons: [slide, liveWeapon("longsword")], feats: [real("reloading-strike")], stack: [ammoItem("rounds-slide-pistol", 4)] });
    expect(run(actor)).toHaveLength(1);
  });
  it("a crossbow counts as well as a firearm", () => {
    const xbow = liveWeapon("hand-crossbow");
    const actor = gunslinger({ weapons: [xbow, liveWeapon("longsword")], feats: [real("reloading-strike")], stack: [ammoItem("bolts", 4)] });
    expect(run(actor)).toHaveLength(1);
  });
  it("only foes in reach with line of sight, and only with an action to spend", () => {
    const { actor } = setup();
    expect(run(actor, [foe("far", { squares: 2 }), foe("hidden", { los: false })])).toEqual([]);
    expect(run(actor, [foe("orc")], 0)).toEqual([]);
  });
  it("not offered to an NPC, without the feat, or with a drifted feat (warned once)", () => {
    const { actor } = setup();
    const npc = Object.assign(actor, { type: "npc" });
    expect(run(npc)).toEqual([]);
    const bare = gunslinger({ weapons: [liveWeapon("flintlock-pistol"), liveWeapon("longsword")], feats: [] });
    expect(run(bare)).toEqual([]);
    const drifted = real("reloading-strike");
    drifted.system.description.value = drifted.system.description.value.replace("does not trigger reactions", "triggers reactions");
    const d = gunslinger({ weapons: [liveWeapon("flintlock-pistol"), liveWeapon("longsword")], feats: [drifted] });
    expect(run(d)).toEqual([]);
    expect(run(d)).toEqual([]);
    expect(console.warn).toHaveBeenCalledTimes(1);
  });
  it("closed world: no feature context means nothing is offered", () => {
    expect(run(setup().actor, [foe("orc")], 3, { featureCtx: null })).toEqual([]);
  });
});

describe("Running Reload entries", () => {
  const setup = (over = {}) => {
    const pistol = liveWeapon("flintlock-pistol", { rounds: 0, ...(over.pistol ?? {}) });
    return { pistol, actor: gunslinger({ weapons: [pistol], feats: [real("running-reload")], ...(over.actor ?? {}) }) };
  };
  it("one entry per foe it can Stride toward while an unloaded weapon waits", () => {
    const { pistol, actor } = setup();
    const entries = run(actor, [foe("near", { squares: 3 }), foe("far", { squares: 6 }), foe("adjacent", { squares: 1 })]);
    expect(kindsOf(entries)).toEqual(["runningReload", "runningReload"]);
    expect(entries.map((e) => e.targetId).sort()).toEqual(["far", "near"]);
    expect(entries[0]).toMatchObject({ kind: "gunslinger", itemId: "id-running-reload", name: "Running Reload", cost: 1, weaponId: pistol.id, baseSlug: "gunslinger:running-reload" });
    expect(entries[0].slug).toBe("gunslinger:running-reload:flintlock-pistol");
  });
  it("not offered when every weapon is loaded, ammunition is missing, or the reload takes more than one Interact", () => {
    expect(run(setup({ pistol: { rounds: 1 } }).actor, [foe("far", { squares: 4 })])).toEqual([]);
    expect(run(setup({ actor: { stack: [] } }).actor, [foe("far", { squares: 4 })])).toEqual([]);
    expect(run(setup({ pistol: { sys: { reload: { value: "2" } } } }).actor, [foe("far", { squares: 4 })])).toEqual([]);
  });
  it("needs an action and a foe in sight to move toward", () => {
    const { actor } = setup();
    expect(run(actor, [foe("far", { squares: 4 })], 0)).toEqual([]);
    expect(run(actor, [foe("far", { squares: 4, los: false })])).toEqual([]);
  });
  it("two-handed weapons are reloaded too (the Strike-free reload needs only the weapon held properly)", () => {
    const arquebus = liveWeapon("arquebus", { handsHeld: 2 });
    const actor = gunslinger({ weapons: [arquebus], feats: [real("running-reload")], stack: [ammoItem("rounds-arquebus", 3)] });
    expect(run(actor, [foe("far", { squares: 4 })])).toHaveLength(1);
  });
});

describe("Phalanx Breaker entries", () => {
  const setup = (over = {}) => {
    const weapon = over.weapon ?? liveWeapon("arquebus", { handsHeld: 2, rounds: 1 });
    return { weapon, actor: gunslinger({ weapons: [weapon], feats: [real("phalanx-breaker")], stack: [] }) };
  };
  it("one entry per foe within the weapon's first range increment (arquebus: 150 ft)", () => {
    const { weapon, actor } = setup();
    const entries = run(actor, [foe("near", { squares: 6, feet: 30 }), foe("edge", { squares: 30, feet: 150 }), foe("beyond", { squares: 31, feet: 155 })]);
    expect(entries.map((e) => e.targetId).sort()).toEqual(["edge", "near"]);
    expect(entries[0]).toMatchObject({ kind: "gunslinger", gunslingerKind: "phalanxBreaker", itemId: "id-phalanx-breaker", name: "Phalanx Breaker", cost: 2, weaponId: weapon.id, weaponSlug: "arquebus", baseSlug: "gunslinger:phalanx-breaker" });
    expect(entries[0].slug).toBe("gunslinger:phalanx-breaker:arquebus");
  });
  it("a two-handed crossbow qualifies", () => {
    const { actor } = setup({ weapon: liveWeapon("crossbow", { handsHeld: 2, rounds: 1 }) });
    expect(run(actor)).toHaveLength(1);
  });
  it("not offered with a one-handed firearm, an unloaded weapon, a pistol held in two hands, or fewer than 2 actions", () => {
    expect(run(setup({ weapon: liveWeapon("flintlock-pistol", { rounds: 1 }) }).actor)).toEqual([]);
    expect(run(setup({ weapon: liveWeapon("arquebus", { handsHeld: 2, rounds: 0 }) }).actor)).toEqual([]);
    expect(run(setup({ weapon: liveWeapon("flintlock-pistol", { handsHeld: 2, rounds: 1 }) }).actor)).toEqual([]);
    expect(run(setup().actor, [foe("orc")], 1)).toEqual([]);
  });
  it("not offered at a foe that cannot be seen", () => {
    expect(run(setup().actor, [foe("hidden", { los: false })])).toEqual([]);
  });
});

describe("Warning Shot entries", () => {
  const setup = (over = {}) => {
    const weapon = over.weapon ?? liveWeapon("flintlock-pistol", { rounds: 1 });
    return { weapon, actor: gunslinger({ weapons: [weapon], feats: [real("warning-shot")], stack: [] }) };
  };
  it("one entry per foe within the firearm's maximum range (pistol: 40 ft x 6 = 240 ft)", () => {
    const { weapon, actor } = setup();
    const entries = run(actor, [foe("far", { squares: 40, feet: 200 }), foe("edge", { squares: 48, feet: 240 }), foe("beyond", { squares: 49, feet: 245 })]);
    expect(entries.map((e) => e.targetId).sort()).toEqual(["edge", "far"]);
    expect(entries[0]).toMatchObject({ kind: "gunslinger", gunslingerKind: "warningShot", itemId: "id-warning-shot", name: "Warning Shot", cost: 1, weaponId: weapon.id, baseSlug: "gunslinger:warning-shot" });
    expect(entries[0].slug).toBe("gunslinger:warning-shot:flintlock-pistol");
  });
  it("a foe that is immune to Demoralize, or cannot be seen, is not offered", () => {
    const { actor } = setup();
    expect(run(actor, [foe("a"), foe("b")], 3, { demoralizeImmune: (o) => o.id === "a" }).map((e) => e.targetId)).toEqual(["b"]);
    expect(run(actor, [foe("hidden", { los: false })])).toEqual([]);
  });
  it("needs a loaded firearm: a crossbow, an unloaded firearm and a melee weapon do not qualify", () => {
    expect(run(setup({ weapon: liveWeapon("hand-crossbow", { rounds: 1 }) }).actor)).toEqual([]);
    expect(run(setup({ weapon: liveWeapon("flintlock-pistol", { rounds: 0 }) }).actor)).toEqual([]);
    expect(run(setup({ weapon: liveWeapon("longsword") }).actor)).toEqual([]);
  });
  it("an action must be left", () => {
    expect(run(setup().actor, [foe("orc")], 0)).toEqual([]);
  });
});

describe("through the feat vocabulary and candidates", () => {
  const entriesFor = () => {
    const pistol = liveWeapon("flintlock-pistol", { rounds: 1 });
    const sword = liveWeapon("longsword");
    const actor = gunslinger({ weapons: [pistol, sword], feats: [real("warning-shot"), real("reloading-strike")] });
    return { pistol, entries: run(actor, [foe("orc")]) };
  };
  it("buildFeatVocabulary carries gunslinger entries with the fields the candidate needs", () => {
    const { entries } = entriesFor();
    const vocab = buildFeatVocabulary({ gunslingerEntries: entries, turnState: {} });
    expect(vocab.length).toBe(entries.length);
    expect(vocab[0]).toMatchObject({ type: "feat", kind: "gunslinger", targetId: "orc" });
    expect(vocab[0].gunslingerKind).toBeTruthy();
    expect(vocab[0].weaponId).toBeTruthy();
  });
  it("a finisher blocks the Strike-making feats (Reloading Strike, Phalanx Breaker) but not Warning Shot or Running Reload", () => {
    const pistol = liveWeapon("flintlock-pistol", { rounds: 1 });
    const sword = liveWeapon("longsword");
    const actor = gunslinger({ weapons: [pistol, sword], feats: [real("warning-shot"), real("reloading-strike")] });
    const entries = run(actor, [foe("orc")]);
    expect(kindsOf(entries).sort()).toEqual(["warningShot"]); // the pistol is loaded: Reloading Strike has nothing to reload
    const unloaded = gunslinger({ weapons: [liveWeapon("flintlock-pistol"), liveWeapon("longsword")], feats: [real("reloading-strike"), real("running-reload")] });
    const all = run(unloaded, [foe("far", { squares: 3 })]);
    expect(kindsOf(all).sort()).toEqual(["runningReload"]); // Reloading Strike: the foe is out of reach
    const adjacent = run(unloaded, [foe("orc")]);
    expect(kindsOf(adjacent)).toEqual(["reloadingStrike"]);
    const blocked = buildFeatVocabulary({ gunslingerEntries: adjacent, turnState: { finisherUsed: true } });
    expect(blocked).toEqual([]);
    const open = buildFeatVocabulary({ gunslingerEntries: run(unloaded, [foe("far", { squares: 3 })]), turnState: { finisherUsed: true } });
    expect(open).toHaveLength(1);
  });
  it("a flourish already used this turn blocks an entry carrying the flourish trait", () => {
    const entry = { kind: "gunslinger", gunslingerKind: "warningShot", itemId: "i", slug: "s", baseSlug: "b", name: "n", cost: 1, targetId: null, traits: ["flourish"], weaponId: "w" };
    expect(buildFeatVocabulary({ gunslingerEntries: [entry], turnState: {} })).toHaveLength(1);
    expect(buildFeatVocabulary({ gunslingerEntries: [entry], turnState: { flourishUsed: true } })).toEqual([]);
  });
  it("buildFeatCandidates makes one candidate per picked entry, with the base slug, weapon and kind fields", () => {
    const { entries, pistol } = entriesFor();
    const vocab = buildFeatVocabulary({ gunslingerEntries: entries, turnState: {} });
    const pick = entries[0];
    const candidates = buildFeatCandidates({ featVocabulary: vocab, picks: [{ type: "feat", slug: pick.slug, targetId: pick.targetId, rationale: "warn them" }], opponents: [{ id: "orc", name: "Orc" }] });
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({ type: "feat", kind: "gunslinger", gunslingerKind: pick.gunslingerKind, slug: pick.baseSlug, itemId: pick.itemId, weaponId: pistol.id, targetId: "orc", cost: pick.cost });
    expect(candidates[0].id).toContain(pick.slug);
    expect(candidates[0].summary).toContain("warn them");
  });
  it("a Gunslinger feat is not a Spellstrike for the previous-action record", () => {
    expect(lastActionTypeOf({ type: "feat", kind: "gunslinger" })).toBe("other");
  });
});

// #1879: the audit golden after the shot-modifier feats: the four modelled feats are overrides, the six left out
// say what they need and which ticket tracks it.
describe("the Gunslinger audit golden (#1879)", () => {
  it("lists Sniper's Aim, Vital Shot, Headshot and Twin Shot Knockdown as overrides with their gunslinger shape", () => {
    for (const [slug, kind] of [["snipers-aim", "snipersAim"], ["vital-shot", "vitalShot"], ["headshot", "headshot"], ["twin-shot-knockdown", "twinShotKnockdown"]]) {
      expect(AUDIT.find((e) => e.slug === slug)).toMatchObject({ outcome: "override", shape: `gunslinger:${kind}`, reason: null });
    }
  });
  it("lists Smoke Curtain and Alchemical Shot as overrides with their gunslinger shape (#2285)", () => {
    for (const [slug, kind] of [["smoke-curtain", "smokeCurtain"], ["alchemical-shot", "alchemicalShot"]]) {
      expect(AUDIT.find((e) => e.slug === slug)).toMatchObject({ outcome: "override", shape: `gunslinger:${kind}`, reason: null });
    }
  });
  it("lists Penetrating Fire as an override with its gunslinger shape (#2283)", () => {
    expect(AUDIT.find((e) => e.slug === "penetrating-fire")).toMatchObject({ outcome: "override", shape: "gunslinger:penetratingFire", reason: null });
  });
  it("lists Paired Shots as an override with its gunslinger shape (#2276)", () => {
    expect(AUDIT.find((e) => e.slug === "paired-shots")).toMatchObject({ outcome: "override", shape: "gunslinger:pairedShots", reason: null });
  });
  it("lists Called Shot as an override with its gunslinger shape (#2281)", () => {
    expect(AUDIT.find((e) => e.slug === "called-shot")).toMatchObject({ outcome: "override", shape: "gunslinger:calledShot", reason: null });
  });
  it("lists Ostentatious Reload as an override with its gunslinger shape (#2277)", () => {
    expect(AUDIT.find((e) => e.slug === "ostentatious-reload")).toMatchObject({ outcome: "override", shape: "gunslinger:ostentatiousReload", reason: null });
  });
  it("lists Trick Shot as an override with its gunslinger shape (#2251)", () => {
    expect(AUDIT.find((e) => e.slug === "trick-shot")).toMatchObject({ outcome: "override", shape: "gunslinger:trickShot", reason: null });
  });
  it("lists Siegebreaker and Blast Tackle as overrides with their gunslinger shapes (#2284)", () => {
    expect(AUDIT.find((e) => e.slug === "siegebreaker")).toMatchObject({ outcome: "override", shape: "gunslinger:siegebreaker", reason: null });
    expect(AUDIT.find((e) => e.slug === "blast-tackle")).toMatchObject({ outcome: "override", shape: "gunslinger:blastTackle", reason: null });
  });
});
