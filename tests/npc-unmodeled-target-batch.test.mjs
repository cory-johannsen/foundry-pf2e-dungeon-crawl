// #3045 (capability #1685): the unmodeled-target batch. Carrion Eater (Riftweasel) is one plain corpse-table entry; Feast (three texts), Soak Cap,
// Subsume, Soul Gorge and Soul Lock are recorded as correctly never offered. Everything runs through the REAL entry points (getPendingAgentTurn /
// applyAgentDecision) on the real pf2e 8.7.2 items of the committed slices; each case runs with plain and live-shaped stand-ins (Collection tokens,
// Set traits, a null-actor combatant, attributes.immunities [] and attributes.hp on every actor).
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { setCorpseTable, validateCorpseTable, corpseEntryFor, LEFT_OUT_CORPSE_ABILITIES, neverOfferedRecord } from "../scripts/npc-corpse-table.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { parseSelfAbility } from "../scripts/npc-self-parse.mjs";
import { auditRow, buildAudit, SCREEN_ABILITY_TICKETS, UNMODELED_TARGET_GROUPS, isOwned } from "../tools/npc-self-audit.mjs";
import { opponent, withConditions } from "./helpers/npc-strike-fixture.mjs";
import { installNine, corpseWorld, corpseToken, record, realItemSource, SELF_SLICE, CORPSE_SLICE, CORPSE_TABLE, MODULE_ID } from "./helpers/requirement-nine-fixture.mjs";

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const golden = load("tests/fixtures/npc-self-ability-audit.json");
let api;
beforeAll(async () => { api = await import("../scripts/dungeon-combat.mjs"); });
beforeEach(() => { installNine(); });
afterEach(() => { setCorpseTable(null); vi.restoreAllMocks(); });

const NEVER = [
  ["Zombie Horse", "Feast"], ["Zombie Riding Horse", "Feast"], ["Zombie Warhorse", "Feast"],
  ["Brensen Firecask", "Soak Cap"], ["Tyrroicese", "Subsume"], ["Soul Glutton", "Soul Gorge"], ["Cacodaemon", "Soul Lock"],
  ["Enduring Zombie Hulk", "Feast"], // the eighth: heals 8 AND deals 2d10+13 to the victim; its audit shape is notSelfBuff
];
const asItem = (src, desc = src.system.description.value) => ({ type: "action", name: src.name, system: { ...src.system, description: { value: desc } } });

// the live shape of every actor the world builds (#3130/#3168): attributes.hp and attributes.immunities [], one null-actor combatant
function liveShape(w) {
  for (const c of w.combat.turns ?? w.combat.combatants ?? []) {
    if (!c.actor) continue;
    c.actor.attributes = { ...(c.actor.attributes ?? {}), hp: c.actor.system.attributes.hp, immunities: [] };
  }
  w.combat.turns.push({ id: "ghost", name: "Ghost", actor: null, token: null, isDefeated: false });
}
const world = (opts) => { const w = corpseWorld({ abilityName: "Carrion Eater", slug: "carrion-eater", actorName: "Riftweasel", ...opts }); if (opts.live) liveShape(w); return w; };
const offers = async (w, name) => (await api.getPendingAgentTurn(w.combat)).npcSelfVocabulary.filter((e) => e.name === name);
const decide = async (w, targetId) => { await offers(w, "Carrion Eater"); return api.applyAgentDecision(w.combat, "npc", `npcSelf:${w.item.id}:${targetId}`, "r"); }; // the offer builds the turn the decision is checked against
const ANCIENT = 10_000 - 400 * 86_400; // died over a year ago

describe("Carrion Eater: the table entry", () => {
  const { entries, problems } = validateCorpseTable(load("data/npc-corpse-abilities.json"));
  const src = realItemSource("Riftweasel", "Carrion Eater");
  it("validates and matches the real Riftweasel item by name and hash", () => {
    expect(problems).toEqual([]);
    expect(descriptionHash(src.system.description.value)).toBe("074f9da3fe2398");
    const e = corpseEntryFor(asItem(src), entries);
    expect(e).toMatchObject({ key: "carrion-eater", name: "Carrion Eater", descriptionHash: "074f9da3fe2398", cost: 1, destroysCorpse: false, effect: { kind: "heal", formula: "10d6" } });
    expect(e.corpse).toMatchObject({ maxAgeSeconds: null, oncePerCorpse: true });
    expect(e.reviewer.length).toBeGreaterThan(30);
  });
  it("is pinned by hash: a changed description does not match", () => {
    expect(corpseEntryFor(asItem(src, src.system.description.value + "<p>Extra.</p>"), entries)).toBeNull();
  });
  it("the corpse exceptions slice carries the real item as an accepted entry", () => {
    const f = CORPSE_SLICE.entries.find((x) => x.actors.includes("Riftweasel"));
    expect(f).toMatchObject({ role: "accepted", name: "Carrion Eater", descriptionHash: "074f9da3fe2398" });
    expect(f.item.system.description.value).toBe(src.system.description.value);
  });
});

describe.each([[false], [true]])("Carrion Eater through the real turn (live shape %s)", (live) => {
  it("is offered for an adjacent corpse of any age (fresh and over a year old), not for a far one or one this eater already ate", async () => {
    const corpses = [corpseToken("fresh", 2, 1, record(10_000 - 30)), corpseToken("ancient", 1, 2, record(ANCIENT)),
      corpseToken("far", 6, 1, record(10_000 - 30)), corpseToken("eaten", 0, 1, record(10_000 - 30, { consumedBy: ["Scene.s.Token.npc:carrion-eater"] }))];
    const entries = await offers(world({ corpses, live }), "Carrion Eater");
    expect(entries.map((e) => e.targetId).sort()).toEqual(["ancient", "fresh"]);
    expect(entries[0]).toMatchObject({ type: "npcSelf", cost: 1 });
    expect(entries[0].summary).toContain("10d6");
  });
  it("heals 10d6, keeps the corpse, marks it eaten and refuses a second use on it while another corpse is still offered", async () => {
    const corpses = [corpseToken("a", 2, 1, record(10_000 - 30)), corpseToken("b", 1, 2, record(ANCIENT))];
    const w = world({ corpses, live });
    await decide(w, "a");
    expect(Roll.formulas).toContain("10d6");
    expect(w.npc.actor.system.attributes.hp.value).toBe(19); // 10 + the stubbed roll of 9
    expect(corpses[0].flag.consumedBy).toHaveLength(1);
    expect(corpses[0].flag.destroyed).toBeFalsy(); // the corpse is kept (not destroyed)
    expect(w.item.toMessage).toHaveBeenCalledTimes(1);
    expect((await offers(w, "Carrion Eater")).map((e) => e.targetId)).toEqual(["b"]);
  });
  it("heal stays within the formula's bounds with a stubbed minimum and maximum roll", async () => {
    for (const total of [10, 60]) {
      Roll.total = total;
      const w = world({ corpses: [corpseToken("a", 2, 1, record(10_000 - 30))], live, hp: { value: 5, max: 200 } });
      await decide(w, "a");
      expect(w.npc.actor.system.attributes.hp.value).toBe(5 + total);
    }
  });
  it("is not offered once its text changes", async () => {
    const w = world({ corpses: [corpseToken("a", 2, 1, record(10_000 - 30))], live });
    w.item.system.description.value += "<p>Extra.</p>";
    expect(await offers(w, "Carrion Eater")).toEqual([]);
  });
});

describe("the never-offered texts", () => {
  it("LEFT_OUT_CORPSE_ABILITIES lists the eight new rows, each with a reason and the real item's hash, beside the two older ones", () => {
    const rows = LEFT_OUT_CORPSE_ABILITIES.map((x) => `${x.name}|${x.actor}`).sort();
    expect(rows).toEqual([...NEVER.map(([a, n]) => `${n}|${a}`), "Absorb Memories|Leng Ghoul", "Consume Flesh|Canker Cultist"].sort());
    for (const [actor, name] of NEVER) {
      const x = LEFT_OUT_CORPSE_ABILITIES.find((r) => r.actor === actor && r.name === name);
      expect(x.reason.length, actor).toBeGreaterThan(10);
      expect(x.descriptionHash, actor).toBe(descriptionHash(realItemSource(actor, name).system.description.value));
      expect(CORPSE_SLICE.entries.some((f) => f.role === "leftOut" && f.name === name && f.descriptionHash === x.descriptionHash), actor).toBe(true);
    }
  });
  it.each(NEVER)("%s: %s parses to no corpse offer, and a changed text drops the pinned record", (actor, name) => {
    const src = realItemSource(actor, name);
    setCorpseTable(CORPSE_TABLE);
    expect(parseSelfAbility(src)?.corpse ?? null).toBeNull();
    expect(corpseEntryFor(asItem(src), CORPSE_TABLE)).toBeNull();
    const hash = descriptionHash(src.system.description.value);
    expect(neverOfferedRecord(actor, name, hash)).toMatchObject({ ticket: 1685 });
    expect(neverOfferedRecord(actor, name, descriptionHash(src.system.description.value + "<p>x</p>"))).toBeNull();
  });
  describe.each([[false], [true]])("through the real turn with a fresh adjacent corpse (live shape %s)", (live) => {
    it.each(NEVER)("%s: %s is never offered", async (actor, name) => {
      const w = corpseWorld({ actorName: actor, abilityName: name, corpses: [corpseToken("c", 2, 1, record(10_000 - 10))], live });
      if (live) liveShape(w);
      expect(await offers(w, name)).toEqual([]);
    });
  });
});

describe("the Enduring Zombie Hulk's Feast: the reviewed reason", () => {
  const x = LEFT_OUT_CORPSE_ABILITIES.find((r) => r.actor === "Enduring Zombie Hulk");
  it("pins the real hash and says why: damage to the victim, living helpless or unconscious victims, no corpse-only reading", () => {
    expect(x).toMatchObject({ name: "Feast", descriptionHash: "113363828f726e" });
    expect(descriptionHash(realItemSource("Enduring Zombie Hulk", "Feast").system.description.value)).toBe("113363828f726e");
    expect(x.reason).toMatch(/2d10\+13/);
    expect(x.reason).toMatch(/helpless|unconscious/);
    expect(x.reason).not.toMatch(/Zombie Horse|jaws/);
  });
  describe.each([[false], [true]])("through the real turn (live shape %s)", (live) => {
    it("is not offered next to a living unconscious victim, with or without a fresh corpse beside it", async () => {
      const foe = opponent("victim", 2, 1, { hp: 30 });
      withConditions(foe, ["unconscious"]);
      for (const corpses of [[], [corpseToken("c", 1, 2, record(10_000 - 10))]]) {
        const w = corpseWorld({ actorName: "Enduring Zombie Hulk", abilityName: "Feast", slug: "feast", corpses, live, foes: [foe] });
        if (live) liveShape(w);
        expect(await offers(w, "Feast")).toEqual([]);
      }
    });
  });
});

describe("the golden audit", () => {
  const row = (creature, ability) => golden.rows.find((r) => r.creature === creature && r.ability === ability);
  it("Carrion Eater is offered and out of the unmodeledTarget groups", () => {
    expect(row("Riftweasel", "Carrion Eater").family).toBe("selfHeal");
    expect(Object.values(UNMODELED_TARGET_GROUPS).flatMap((g) => g.abilities)).not.toContain("Carrion Eater");
    expect(SCREEN_ABILITY_TICKETS["Carrion Eater"]).toBeUndefined();
    expect(golden.abilityTickets["Carrion Eater"]).toBeUndefined();
  });
  it.each(NEVER)("%s: %s is recorded correctly never offered with its own reason", (actor, name) => {
    const r = row(actor, name);
    const x = LEFT_OUT_CORPSE_ABILITIES.find((y) => y.actor === actor && y.name === name);
    expect(r).toMatchObject({ family: null, shape: actor === "Enduring Zombie Hulk" ? "notSelfBuff" : "unmodeledTarget", blockedBy: x.reason, correctlyNeverOffered: true });
    expect(auditRow(SELF_SLICE.find((e) => e.actor === actor && e.name === name), [], null)).toMatchObject({ correctlyNeverOffered: true });
  });
  it("the five abilities carry a neverOffered reason, not a ticket", () => {
    for (const name of ["Feast", "Soak Cap", "Subsume", "Soul Gorge", "Soul Lock"]) {
      expect(isOwned(golden.abilityTickets[name]), name).toBe(true);
      expect(typeof golden.abilityTickets[name].neverOffered, name).toBe("string");
      expect(SCREEN_ABILITY_TICKETS[name], name).toEqual(golden.abilityTickets[name]); // the code's map is what regenerates the golden
      for (const x of LEFT_OUT_CORPSE_ABILITIES.filter((y) => y.name === name)) expect(golden.abilityTickets[name].neverOffered, `${name}: ${x.actor}`).toContain(x.reason);
    }
  });
  it("the Enduring Zombie Hulk's Feast (a fourth text, notSelfBuff) is recorded never offered, and Feast's ticket joins all four reasons", () => {
    expect(row("Enduring Zombie Hulk", "Feast")).toMatchObject({ family: null, shape: "notSelfBuff", correctlyNeverOffered: true });
    expect(golden.rows.filter((r) => r.ability === "Feast" && r.correctlyNeverOffered)).toHaveLength(4);
    for (const x of LEFT_OUT_CORPSE_ABILITIES.filter((y) => y.name === "Feast")) expect(golden.abilityTickets.Feast.neverOffered, x.actor).toContain(x.reason);
    expect(LEFT_OUT_CORPSE_ABILITIES.filter((y) => y.name === "Feast")).toHaveLength(4);
  });
});

describe("the pf2e data", () => {
  const check = checkPf2eDataDir();
  it.skipIf(check.missing)("the real Riftweasel item is the reviewed text at pf2e 8.7.2", () => {
    expect(check.ok, check.reason).toBe(true);
    const slicePath = realItemSource("Riftweasel", "Carrion Eater");
    expect(descriptionHash(slicePath.system.description.value)).toBe("074f9da3fe2398");
  });
});
