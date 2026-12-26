// #3735: every silent no-offer exit of Dance, Puppets, Dance! writes one console.info line (offer-trace.mjs), and the trace never changes the outcome.
// Live shapes: the troop is an unlinked-token style actor (grantSetup live: true), the entries the troop's builder gives pass through the REAL buildNpcSelfVocabulary.
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { validateGrantTable, setGrantTable, grantEntryFor, allyReactionGrantEntries, executeAllyReactionGrant } from "../scripts/ally-reaction-grants.mjs";
import { buildNpcSelfVocabulary } from "../scripts/agent-candidates.mjs";
import { traceOffer, resetOfferTrace } from "../scripts/offer-trace.mjs";
import { grantSetup, realGrantCore, packItem, packActor } from "./helpers/ally-reaction-grants-fixture.mjs";

const RAW = JSON.parse(readFileSync(new URL("../data/npc-ally-reaction-grants.json", import.meta.url), "utf8"));
const { entries } = validateGrantTable(RAW);
const DANCE = () => entries.find((e) => e.key === "ally-reaction|dance-puppets-dance");
const NAME = "Dancing Night Parade";
let info;
beforeAll(() => setGrantTable(entries));
beforeEach(() => {
  resetOfferTrace();
  info = vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); setGrantTable(entries); });

const lines = (gate) => info.mock.calls.map((c) => String(c[0])).filter((l) => l.includes(`#3735 offer-trace ${gate}`));
const seiya = () => ({ ...packItem("dancing-night-parade", "Seiya! Soiya!"), id: "seiya" });
const wasshoi = () => ({ ...packItem("dancing-night-parade", "Wasshoi! Wasshoi!"), id: "wass" });
const vanilla = (itemId, over = {}) => ({ family: "basicBurst", itemId, slug: "seiya-soiya", name: "Seiya! Soiya!", cost: 2, tier: 2, targetId: "foe", affectedIds: ["foe"], traits: [], summary: "burst", ...over });
function board({ troop = {}, entriesFor = () => [vanilla("seiya")], run = async () => ({ performed: true, text: "burst" }), spent = [], rank = true } = {}) {
  const s = grantSetup({ which: "dance", live: true, spent, foes: [{ id: "foe", gx: 3 }], allies: [{ id: "troop", name: NAME, gx: 2, level: 19, items: [seiya(), wasshoi()], ...troop }] });
  const { core } = realGrantCore();
  core.allyAbilityEntries = vi.fn(async (combat, ally) => entriesFor(ally.id));
  core.rankAbilities = rank ? (e) => buildNpcSelfVocabulary({ npcSelfEntries: e }) : () => [];
  core.runAllyAbility = vi.fn(async (combat, ally, candidate) => run(combat, ally, candidate));
  return { ...s, core, entry: DANCE() };
}
const offer = (b, actions = 3) => allyReactionGrantEntries(b.combat, b.user, b.item, b.entry, actions, b.core);

describe("one trace line per silent exit (#3735)", () => {
  it("table-not-loaded: an empty table", () => {
    setGrantTable([]);
    expect(grantEntryFor(packItem("laruhao", "Dance, Puppets, Dance!"))).toBeNull();
    expect(lines("table-not-loaded")).toHaveLength(1);
  });
  it("item-hash-mismatch: names the expected and the actual hash", () => {
    const item = packItem("laruhao", "Dance, Puppets, Dance!");
    item.system.description.value = item.system.description.value.replace("either", "neither");
    expect(grantEntryFor(item, entries)).toBeNull();
    expect(lines("item-hash-mismatch")[0]).toContain("expected=02b4e988af6001");
  });
  it("troop-name-mismatch: expected and the names seen (combatant and actor)", async () => {
    const b = board({ troop: { name: "Dancing Night Parades" } });
    expect(await offer(b)).toEqual([]);
    const l = lines("troop-name-mismatch");
    expect(l).toHaveLength(1);
    expect(l[0]).toContain("expected='Dancing Night Parade'");
    expect(l[0]).toContain("Dancing Night Parades");
    expect(l[0]).toContain("leader combatant=");
  });
  it("troop-dying-or-unconscious", async () => {
    expect(await offer(board({ troop: { conditions: ["dying"] } }))).toEqual([]);
    expect(lines("troop-dying-or-unconscious")).toHaveLength(1);
  });
  it("reaction-used", async () => {
    expect(await offer(board({ spent: ["troop"] }))).toEqual([]);
    expect(lines("reaction-used")).toHaveLength(1);
  });
  it("not-heard (the strict path): a deafened troop is not commanded even though the command skips the language check", async () => {
    expect(packActor("dancing-night-parade").system.details.languages.value).toEqual([]);
    const b = board({ troop: { conditions: ["deafened"] } });
    expect(await offer(b)).toEqual([]);
    const l = lines("not-heard");
    expect(l).toHaveLength(1);
    expect(l[0]).toContain("troopLanguages=[]");
    expect(l[0]).toContain("troopDeafened=true");
    expect(l[0]).toContain("distance=");
  });
  it("not-heard stays for a row without the flag: the pack troop has NO languages and the strict check fails it", async () => {
    const b = board();
    b.entry = { ...b.entry, noLanguageCheck: undefined };
    expect(await offer(b)).toEqual([]);
    expect(lines("not-heard")[0]).toContain("troopLanguages=[]");
  });
  it("ability-not-pinned (a changed text) and no-ability-pinned (neither ability matches)", async () => {
    const changed = seiya();
    changed.system.description.value = changed.system.description.value.replace("dc:41", "dc:40");
    const b = board({ troop: { items: [changed, wasshoi()] }, entriesFor: () => [vanilla("seiya")] });
    expect(await offer(b)).toEqual([]);
    expect(lines("ability-not-pinned:Seiya! Soiya!")[0]).toContain("expected hash=15f8aa7efca6b4");
    const none = board({ troop: { items: [] } });
    expect(await offer(none)).toEqual([]);
    expect(lines("ability-not-pinned:Wasshoi! Wasshoi!")[0]).toContain("no item named");
    expect(lines("no-ability-pinned")).toHaveLength(1);
  });
  it("no-ready-entry: the stated cost and what the troop's own builder did offer", async () => {
    const b = board({ entriesFor: () => [vanilla("seiya", { cost: 1 })] });
    expect(await offer(b)).toEqual([]);
    const l = lines("no-ready-entry:Seiya! Soiya!");
    expect(l[0]).toContain("stated cost=2");
    expect(l[0]).toContain("Seiya! Soiya!(item seiya, cost 1)");
    expect(lines("no-troop-can-act")).toHaveLength(1);
  });
  it("no-best: the ranking returned nothing", async () => {
    expect(await offer(board({ rank: false }))).toEqual([]);
    expect(lines("no-best")).toHaveLength(1);
  });
  it("not-agent-controlled", async () => {
    expect(await offer(board({ troop: { agent: false } }))).toEqual([]);
    expect(lines("not-agent-controlled")).toHaveLength(1);
  });
  it("cost-over-actions", async () => {
    expect(await offer(board(), 1)).toEqual([]);
    expect(lines("cost-over-actions")[0]).toContain("cost=2 actionsRemaining=1");
  });
  it("leader-unusable: a leader with no token", async () => {
    const b = board();
    const noToken = { ...b.user, token: null };
    expect(await allyReactionGrantEntries(b.combat, noToken, b.item, b.entry, 3, b.core)).toEqual([]);
    expect(lines("leader-unusable")).toHaveLength(1);
  });
  it("execute-no-troop, execute-not-performed and execute-entry-missing", async () => {
    const b = board();
    expect((await executeAllyReactionGrant(b.combat, b.user, b.item, { affectedIds: ["nobody"] }, b.core)).performed).toBe(false);
    expect(lines("execute-no-troop")[0]).toContain('"nobody"');
    const declined = board({ run: async () => ({ performed: false }) });
    expect((await executeAllyReactionGrant(declined.combat, declined.user, declined.item, { affectedIds: ["troop"] }, declined.core)).performed).toBe(false);
    expect(lines("execute-not-performed")[0]).toContain("candidate fields:");
    const changed = board();
    changed.item.system.description.value = changed.item.system.description.value.replace("either", "neither");
    expect((await executeAllyReactionGrant(changed.combat, changed.user, changed.item, {}, changed.core)).performed).toBe(false);
    expect(lines("execute-entry-missing")).toHaveLength(1);
  });
  it("projection-dropped: the command is offered but the vocabulary cap cuts it", () => {
    const filler = Array.from({ length: 9 }, (_, i) => ({ family: "selfBuff", itemId: `f${i}`, slug: `f${i}`, name: `Filler ${i}`, cost: 1, tier: 1, traits: [], summary: "x", affectedIds: [] }));
    const grant = { family: "allyReactionGrant", itemId: "dance", slug: "dance", name: "Dance, Puppets, Dance!", cost: 2, tier: 3, traits: [], summary: "x", affectedIds: ["troop"] };
    const out = buildNpcSelfVocabulary({ npcSelfEntries: [...filler, grant] });
    expect(out.some((e) => e.itemId === "dance")).toBe(false);
    expect(lines("projection-dropped")[0]).toContain("Dance, Puppets, Dance!");
  });
});

describe("the trace is deduped and changes nothing (#3735)", () => {
  it("a repeated reason for the same leader and troop is written once; another troop or reason is a new line", () => {
    const leader = { id: "L", name: "Laruhao", actor: { name: "Laruhao" }, token: { name: "Laruhao" } };
    const t1 = { id: "T1", name: "Parade", actor: { name: "Dancing Night Parade" }, token: { name: "Parade 1" } };
    const t2 = { ...t1, id: "T2" };
    traceOffer("reaction-used", leader, t1, "a");
    traceOffer("reaction-used", leader, t1, "b");
    traceOffer("reaction-used", leader, t2, "a");
    traceOffer("not-heard", leader, t1, "a");
    expect(info).toHaveBeenCalledTimes(3);
    expect(String(info.mock.calls[0][0])).toContain("actor='Dancing Night Parade' token='Parade 1'");
    resetOfferTrace();
    traceOffer("reaction-used", leader, t1, "a");
    expect(info).toHaveBeenCalledTimes(4);
  });
  it("a throwing detail is swallowed and an offer made with the trace on equals the offer made with it silenced", async () => {
    expect(() => traceOffer("x", null, null, () => { throw new Error("boom"); })).not.toThrow();
    const noisy = await offer(board());
    expect(noisy).toHaveLength(1);
    expect(noisy[0].affectedIds).toEqual(["troop"]);
    expect(lines("not-heard")).toHaveLength(0); // a successful offer traces nothing
    info.mockClear();
    expect(await offer(board({ troop: { conditions: ["dying"] } }))).toEqual([]);
    expect(await offer(board({ troop: { conditions: ["dying"] } }))).toEqual([]);
    expect(lines("troop-dying-or-unconscious")).toHaveLength(1); // the second identical stop (same leader, same troop) is deduped
  });
});
