// #3735: Dance, Puppets, Dance! (Laruhao): "The dancing night parade can use either Seiya! Soiya! or the two-action version of Wasshoi! Wasshoi! as a
// reaction." The third kind of the ally reaction-grant table, `useAbility`: the troop's own planner picks the ability and the troop's normal executor runs it,
// charged to the troop's reaction, never its actions. Real pack items (Laruhao, the Dancing Night Parade) beside the live shapes (combat flags, Collection).
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { validateGrantTable, grantEntryFor, setGrantTable, grantAllies, allyReactionGrantEntries, executeAllyReactionGrant } from "../scripts/ally-reaction-grants.mjs";
import { buildNpcSelfVocabulary } from "../scripts/agent-candidates.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { grantSetup, realGrantCore, packItem, packActor, MODULE_ID } from "./helpers/ally-reaction-grants-fixture.mjs";

const RAW = JSON.parse(readFileSync(new URL("../data/npc-ally-reaction-grants.json", import.meta.url), "utf8"));
const { entries, problems } = validateGrantTable(RAW);
const DANCE = () => entries.find((e) => e.key === "ally-reaction|dance-puppets-dance");
beforeAll(() => setGrantTable(entries));
beforeEach(() => { vi.spyOn(console, "warn").mockImplementation(() => {}); vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => vi.restoreAllMocks());

const seiya = (id = "seiya") => ({ ...packItem("dancing-night-parade", "Seiya! Soiya!"), id });
const wasshoi = (id = "wass") => ({ ...packItem("dancing-night-parade", "Wasshoi! Wasshoi!"), id });
const NAME = "Dancing Night Parade";

describe("the entry (#3735)", () => {
  it("loads, is hash-pinned to the REAL Laruhao item and to each of the troop's two abilities", () => {
    expect(problems).toEqual([]);
    const e = DANCE();
    expect(e).toMatchObject({ name: "Dance, Puppets, Dance!", cost: 2, kind: "useAbility", hears: true, rangeFeet: null, statusBonus: null, allyName: NAME, noLanguageCheck: true });
    expect(e.descriptionHash).toBe(descriptionHash(packItem("laruhao", "Dance, Puppets, Dance!").system.description.value));
    expect(e.abilities).toEqual([
      { name: "Seiya! Soiya!", descriptionHash: descriptionHash(seiya().system.description.value) },
      { name: "Wasshoi! Wasshoi!", actions: 2, descriptionHash: descriptionHash(wasshoi().system.description.value) },
    ]);
  });
  it("matches the real item, and a changed text matches nothing", () => {
    const item = packItem("laruhao", "Dance, Puppets, Dance!");
    expect(grantEntryFor(item, entries)?.key).toBe("ally-reaction|dance-puppets-dance");
    item.system.description.value = item.system.description.value.replace("either", "neither");
    expect(grantEntryFor(item, entries)).toBeNull();
  });
  it("the validator rejects a useAbility entry with no allyName, no abilities, a bad ability pin or a range", () => {
    const good = () => structuredClone(DANCE());
    const bad = (mut) => { const e = good(); mut(e); return validateGrantTable({ entries: [e] }).problems.join("\n"); };
    expect(bad((e) => delete e.allyName)).toMatch(/allyName/);
    expect(bad((e) => delete e.abilities)).toMatch(/abilities/);
    expect(bad((e) => { e.abilities = []; })).toMatch(/abilities/);
    expect(bad((e) => { e.abilities[0].descriptionHash = "xyz"; })).toMatch(/descriptionHash/);
    expect(bad((e) => { e.abilities[1].actions = 4; })).toMatch(/actions/);
    expect(bad((e) => { e.rangeFeet = 30; })).toMatch(/rangeFeet/);
    expect(bad((e) => { e.maxAllies = 2; })).toMatch(/maxAllies/);
    expect(bad((e) => { e.extra = 1; })).toMatch(/unknown field/);
  });
  it("noLanguageCheck is a boolean and belongs to a useAbility entry only", () => {
    const bad = (mut, base = structuredClone(DANCE())) => { mut(base); return validateGrantTable({ entries: [base] }).problems.join("\n"); };
    expect(bad((e) => { e.noLanguageCheck = "yes"; })).toMatch(/noLanguageCheck/);
    expect(bad((e) => { e.noLanguageCheck = true; }, structuredClone(entries.find((e) => e.key === "ally-reaction|i-am-the-law")))).toMatch(/noLanguageCheck/);
    expect(bad((e) => { e.noLanguageCheck = true; }, structuredClone(entries.find((e) => e.key === "ally-reaction|bark-orders-laslunn") ?? entries.find((e) => e.kind === "step")))).toMatch(/noLanguageCheck/);
    expect(validateGrantTable({ entries: [{ ...structuredClone(DANCE()), noLanguageCheck: false }] }).problems).toEqual([]);
  });
  it("a strike or step entry may not carry allyName or abilities", () => {
    const law = structuredClone(entries.find((e) => e.key === "ally-reaction|i-am-the-law"));
    law.allyName = NAME;
    expect(validateGrantTable({ entries: [law] }).problems.join("\n")).toMatch(/allyName/);
  });
});

/** The board: Laruhao at gx 0, the troop beside a foe. `entriesFor(allyId)` scripts the troop's own ability vocabulary (what computeNpcSelfEntries gives it). */
function board({ troop = {}, extraAllies = [], entriesFor = () => [vanilla("seiya")], run = async () => ({ performed: true, text: "burst" }), spent = [] } = {}) {
  const s = grantSetup({
    which: "dance", live: true, spent, foes: [{ id: "foe", gx: 3 }],
    allies: [{ id: "troop", name: NAME, gx: 2, level: 19, items: [seiya(), wasshoi()], ...troop }, ...extraAllies],
  });
  const { core } = realGrantCore();
  const asked = [];
  const ran = [];
  core.allyAbilityEntries = vi.fn(async (combat, ally, actions) => { asked.push({ ally: ally.id, actions }); return entriesFor(ally.id); });
  core.rankAbilities = (entriesIn) => buildNpcSelfVocabulary({ npcSelfEntries: entriesIn });
  core.runAllyAbility = vi.fn(async (combat, ally, candidate) => { ran.push({ ally: ally.id, candidate }); return run(combat, ally, candidate); });
  return { ...s, core, asked, ran, entry: DANCE() };
}
const vanilla = (itemId, over = {}) => ({ family: "basicBurst", itemId, slug: itemId === "seiya" ? "seiya-soiya" : "wasshoi-wasshoi", name: itemId === "seiya" ? "Seiya! Soiya!" : "Wasshoi! Wasshoi!", cost: 2, tier: 2, targetId: "foe", affectedIds: ["foe"], traits: [], summary: "burst", ...over });
const offer = async (b, actions = 3) => allyReactionGrantEntries(b.combat, b.user, b.item, b.entry, actions, b.core);

describe("who is commanded (#3735)", () => {
  it("the troop of that exact name with a runnable named ability is offered once, naming it", async () => {
    const b = board();
    const out = await offer(b);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ itemId: b.item.id, name: "Dance, Puppets, Dance!", family: "allyReactionGrant", cost: 2, targetId: null, affectedIds: ["troop"] });
    expect(out[0].summary).toBe("Dance, Puppets, Dance!: Dancing Night Parade uses Seiya! Soiya! as a reaction");
    expect(b.asked).toEqual([{ ally: "troop", actions: 2 }, { ally: "troop", actions: 2 }]); // one build per named ability, at its stated cost
  });
  it("is not offered with fewer actions than its cost", async () => {
    expect(await offer(board(), 1)).toEqual([]);
  });
  it("a creature of another name, a defeated, Dying or Unconscious troop, a spent reaction and a deaf troop are skipped", async () => {
    for (const [label, b] of [
      ["other name", board({ troop: { name: "Dancing Night Parades" } })],
      ["defeated", board({ troop: { defeated: true } })],
      ["dying", board({ troop: { conditions: ["dying"] } })],
      ["unconscious", board({ troop: { conditions: ["unconscious"] } })],
      ["spent", board({ spent: ["troop"] })],
      ["deaf", board({ troop: { conditions: ["deafened"] } })],
      ["silenced leader", (() => { const b = board(); b.core.actorIsSilenced = () => true; return b; })()],
    ]) expect(await offer(b), label).toEqual([]);
  });
  it("a player-controlled troop is named on the card and never acted for", async () => {
    const b = board({ troop: { agent: false } });
    expect(await offer(b)).toEqual([]);
    const r = await executeAllyReactionGrant(b.combat, b.user, b.item, { affectedIds: ["troop"] }, b.core);
    expect(r.performed).toBe(false);
    expect(b.ran).toEqual([]);
  });
  it("two troops of that name both qualify and both act; a different creature beside them does not", async () => {
    const b = board({ extraAllies: [{ id: "troop2", name: NAME, gx: 2, level: 19, items: [seiya(), wasshoi()] }, { id: "other", name: "Goblin", gx: 2 }] });
    const out = await offer(b);
    expect(out[0].affectedIds.sort()).toEqual(["troop", "troop2"]);
  });
});

describe("the troop's own planner chooses (#3735)", () => {
  it("only the named abilities, each pinned by its own text, at the stated cost", async () => {
    const b = board({ entriesFor: () => [vanilla("wass", { cost: 3 }), { ...vanilla("other"), name: "Other Burst" }, vanilla("seiya")] });
    const out = await offer(b);
    expect(out[0].summary).toContain("uses Seiya! Soiya! as a reaction");
    const b2 = board({ entriesFor: () => [vanilla("wass", { cost: 3 })] });
    expect(await offer(b2)).toEqual([]); // Wasshoi! only as its two-action version
    const b3 = board({ entriesFor: () => [vanilla("wass", { cost: 2 })] });
    expect((await offer(b3))[0].summary).toContain("uses Wasshoi! Wasshoi! as a reaction");
  });
  it("the best-ranked ability wins (lower tier number first), and table order breaks a tie", async () => {
    const better = board({ entriesFor: () => [vanilla("seiya", { tier: 3 }), vanilla("wass", { cost: 2, tier: 1 })] });
    expect((await offer(better))[0].summary).toContain("Wasshoi! Wasshoi!");
    const tied = board({ entriesFor: () => [vanilla("wass", { cost: 2 }), vanilla("seiya")] });
    expect((await offer(tied))[0].summary).toContain("Seiya! Soiya!"); // table order: Seiya! is listed first
  });
  it("a changed text on one ability disables only that ability", async () => {
    const changed = seiya();
    changed.system.description.value = changed.system.description.value.replace("dc:41", "dc:40");
    const b = board({ troop: { items: [changed, wasshoi()] }, entriesFor: () => [vanilla("seiya"), vanilla("wass", { cost: 2 })] });
    expect((await offer(b))[0].summary).toContain("Wasshoi! Wasshoi!");
    const none = board({ troop: { items: [changed, wasshoi()] }, entriesFor: () => [vanilla("seiya")] });
    expect(await offer(none)).toEqual([]);
  });
  it("the troop declines (no offer) when nothing can run now", async () => {
    expect(await offer(board({ entriesFor: () => [] }))).toEqual([]);
  });
});

describe("running the command (#3735)", () => {
  const exec = (b, candidate = { affectedIds: ["troop"] }) => executeAllyReactionGrant(b.combat, b.user, b.item, candidate, b.core);
  it("runs the chosen ability through the troop's executor, spends the troop's reaction once, and says what happened", async () => {
    const b = board({ run: async () => ({ performed: true, text: "foe fails the will save", tone: "success" }) });
    const r = await exec(b);
    expect(r).toMatchObject({ performed: true });
    expect(r.text).toBe("Dancing Night Parade uses Seiya! Soiya! as a reaction: foe fails the will save; the troop obeys its own leader: no language check");
    expect(b.ran).toHaveLength(1);
    expect(b.ran[0].ally).toBe("troop");
    expect(b.ran[0].candidate).toMatchObject({ family: "basicBurst", itemId: "seiya", cost: 2 });
    expect(b.core.markReactionUsed).toHaveBeenCalledTimes(1);
    expect(b.reactionUsed()).toEqual({ troop: 1 });
  });
  it("spends nothing and says nothing performed when the ability declines to run", async () => {
    const b = board({ run: async () => ({ performed: false }) });
    expect(await exec(b)).toEqual({ performed: false });
    expect(b.core.markReactionUsed).not.toHaveBeenCalled();
  });
  it("a throwing run is a GM note and spends nothing", async () => {
    const b = board({ run: async () => { throw new Error("boom"); } });
    const r = await exec(b);
    expect(r.performed).toBe(false);
    expect(r.gmNote).toMatch(/Dancing Night Parade: .*failed/);
    expect(b.core.markReactionUsed).not.toHaveBeenCalled();
  });
  it("re-reads the board: a use that no longer holds (no runnable ability now) is not performed", async () => {
    let entriesNow = [vanilla("seiya")];
    const b = board({ entriesFor: () => entriesNow });
    entriesNow = [];
    expect(await exec(b)).toEqual({ performed: false });
  });
  it("only the troops the candidate names act", async () => {
    const b = board({ extraAllies: [{ id: "troop2", name: NAME, gx: 2, level: 19, items: [seiya(), wasshoi()] }] });
    await exec(b, { affectedIds: ["troop2"] });
    expect(b.ran.map((x) => x.ally)).toEqual(["troop2"]);
  });
  it("never touches the troop's own turn state: no flag but reactionUsed is written", async () => {
    const b = board();
    await exec(b);
    expect([...new Set(b.flagWrites)]).toEqual(["reactionUsed"]);
    expect(b.combat.getFlag(MODULE_ID, "agentTurnState")).toMatchObject({ actionsRemaining: 3, mapIncrement: 0 });
  });
  it("the recorded reaction is the live shape ({ id: round }), so the troop's own next reaction is spent", async () => {
    const b = board();
    await exec(b);
    expect(b.core.getReactionUsed(b.combat, "troop", b.combat.round)).toBe(true);
  });
});

describe("the leader commands its own named troop without a shared language (#3735, owner ruling)", () => {
  const exec = (b, candidate = { affectedIds: ["troop"] }) => executeAllyReactionGrant(b.combat, b.user, b.item, candidate, b.core);
  const LINE = "the troop obeys its own leader: no language check";
  const count = (text) => text.split(LINE).length - 1;
  it("uses the REAL pack languages: Laruhao speaks Senzar and Tien, the troop understands none", () => {
    expect(packActor("laruhao").system.details.languages.value).toEqual(["senzar", "tien"]);
    expect(packActor("dancing-night-parade").system.details.languages.value).toEqual([]);
    const b = board();
    expect(b.user.actor.system.details.languages.value).toEqual(["senzar", "tien"]);
    expect(b.allies[0].actor.system.details.languages.value).toEqual([]);
  });
  it("the troop with no language at all is offered and commanded, and the card says so once", async () => {
    const b = board({ extraAllies: [{ id: "troop2", name: NAME, gx: 2, level: 19, items: [seiya(), wasshoi()] }] });
    const out = await offer(b);
    expect(out[0].affectedIds.sort()).toEqual(["troop", "troop2"]);
    const r = await exec(b, { affectedIds: ["troop", "troop2"] });
    expect(r.performed).toBe(true);
    expect(b.ran.map((x) => x.ally).sort()).toEqual(["troop", "troop2"]);
    expect(count(r.text)).toBe(1);
  });
  it("a troop that shares a language is commanded normally, with no such line", async () => {
    const b = board({ troop: { languages: ["tien"] } });
    expect(await offer(b)).toHaveLength(1);
    const r = await exec(b);
    expect(r.performed).toBe(true);
    expect(r.text).not.toContain("no language check");
  });
  it("hearing is still required: a deafened troop, a silenced leader are not commanded, even with the flag", async () => {
    expect(await offer(board({ troop: { conditions: ["deafened"] } }))).toEqual([]);
    const silenced = board(); silenced.core.actorIsSilenced = () => true;
    expect(await offer(silenced)).toEqual([]);
    const unreadable = board(); unreadable.allies[0].actor.conditions = null; // an unreadable Deafened state excludes the troop
    expect(await offer(unreadable)).toEqual([]);
    const deaf = board({ troop: { conditions: ["deafened"] } });
    expect((await exec(deaf)).performed).toBe(false);
    expect(deaf.ran).toEqual([]);
  });
  it("only that entry's named troop: a different creature, even one beside the troop, is not commanded", async () => {
    const b = board({ extraAllies: [{ id: "other", name: "Dancing Night Parades", gx: 2, level: 19, items: [seiya(), wasshoi()] }] });
    const out = await offer(b);
    expect(out[0].affectedIds).toEqual(["troop"]);
    const lone = board({ troop: { name: "Another Troop" } });
    expect(await offer(lone)).toEqual([]);
  });
  it("without the flag the same board is strict (the skip is the entry's flag, not a general bypass)", async () => {
    const b = board();
    b.entry = { ...b.entry, noLanguageCheck: false };
    expect(await offer(b)).toEqual([]);
  });
  it("another linguistic ability's entry stays strict: I Am the Law! / Bark Orders reach no ally without a shared language", () => {
    for (const which of ["law", "laslunn"]) {
      const foes = [{ id: "foe", gx: which === "law" ? 4 : 9 }]; // a step entry declines when a foe is already in reach, a strike needs one in reach
      const shared = grantSetup({ which, live: true, foes, allies: [{ id: "ally", gx: 3, level: 1 }], userLanguages: ["common"] });
      const entry = entries.find((e) => e.name === (which === "law" ? "I Am the Law!" : "Bark Orders") && e.descriptionHash === (which === "law" ? "0d36ecd040b7a3" : "1477c74ff9c69a"));
      const { core } = realGrantCore();
      expect(grantAllies(shared.combat, shared.user, entry, core).map((a) => a.id), `${which} shared`).toEqual(["ally"]);
      const apart = grantSetup({ which, live: true, foes, allies: [{ id: "ally", gx: 3, level: 1, languages: [] }], userLanguages: ["common"] });
      expect(grantAllies(apart.combat, apart.user, entry, realGrantCore().core), `${which} no language`).toEqual([]);
    }
  });
});

describe("Wasshoi! Wasshoi! beside Seiya! Soiya! (#3735, #3840)", () => {
  it("the two-action Wasshoi! pin is the hash of the row the cost-scaled table now ships, held by this troop", () => {
    const table = JSON.parse(readFileSync(new URL("../data/npc-cost-scaled-area-saves.json", import.meta.url), "utf8"));
    const row = table.entries.find((e) => e.name === "Wasshoi! Wasshoi!");
    expect(row.heldBy).toContain(NAME);
    expect(row.costs.map((c) => c.actions)).toContain(2);
    expect(DANCE().abilities.find((a) => a.name === "Wasshoi! Wasshoi!")).toMatchObject({ actions: 2, descriptionHash: row.descriptionHash });
  });
  it("both real pack items reach the ranker as candidates at cost 2 and the best-ranked one is chosen", async () => {
    const b = board({ entriesFor: () => [vanilla("seiya", { tier: 2 }), vanilla("wass", { cost: 2, tier: 1 })] });
    const seen = [];
    const rank = b.core.rankAbilities;
    b.core.rankAbilities = (kept) => { seen.push(kept.map((e) => e.name)); return rank(kept); };
    const out = await offer(b);
    expect(seen).toEqual([["Seiya! Soiya!", "Wasshoi! Wasshoi!"]]);
    expect(out[0].summary).toContain("uses Wasshoi! Wasshoi!");
    expect(b.asked).toEqual([{ ally: "troop", actions: 2 }, { ally: "troop", actions: 2 }]);
  });
});
