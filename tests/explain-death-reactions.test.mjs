import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { explainDeathReactions } from "../scripts/explain-death-reactions.mjs";
import { evaluateOtherDeathReactors } from "../scripts/combat-leaves-2.mjs";
import { otherDeathHandled } from "../scripts/combat-primitives.mjs";
import { setTriggerTable, validateTriggerTable, noteDamageSource, takeDamageSource, clearDamageSources, matchTriggerEntry, getTriggerTable, frequencySpent, emanationFeet } from "../scripts/npc-trigger-abilities.mjs";

// #4514: the read-only hook behind module.api.explainDeathReactions.
const GRID = 100;
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-trigger-slice.json");
const tableEntries = validateTriggerTable(load("data/npc-trigger-abilities.json")).entries;
const sliceItem = (name) => slice.entries.find((e) => e.name === name).item;
// --- combat harness -------------------------------------------------------
let combatCounter = 0;
function installStubs(worldTime = 1000) {
  globalThis.foundry = { utils: { randomID: () => "rid", escapeHTML: (s) => s } };
  globalThis.ChatMessage = { calls: [], create: async (d) => (ChatMessage.calls.push(d), { id: "m", ...d }), getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.game = {
    user: { id: "gm1", isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} },
    users: { activeGM: { isSelf: true } },
    time: { worldTime },
    i18n: { format: (k, d) => `${k}|${JSON.stringify(d)}`, localize: (k) => k },
    messages: { contents: [], get() { return null; } },
    combats: { contents: [], find(fn) { return this.contents.find(fn); }, filter(fn) { return this.contents.filter(fn); }, has() { return false; }, get() { return null; } },
    settings: { get: (_m, key) => ({ movementStepDelayMs: 0, agentServiceUrl: "", dungeonRuns: {} })[key] },
    actors: { party: { members: [{ id: "pc-actor" }] } },
    pf2e: { Modifier: class {} },
  };
}
const freeItem = (name) => structuredClone(sliceItem(name));
const reactionItem = (name, html = "") => ({ type: "action", name, system: { actionType: { value: "reaction" }, rules: [], description: { value: html } } });
const ferocityItem = () => reactionItem("Ferocity", "<p>@Localize[PF2E.NPC.Abilities.Glossary.Ferocity]</p>");

function mk({ id, items = [], hp = 30, max = 100, level = 10, traits = [], disposition = -1, agent = true, x = 0, type = "npc" } = {}) {
  const flags = {};
  const actorFlags = {};
  const c = {
    id, name: id, tokenId: `${id}-t`, isDefeated: false, toggles: 0,
    token: { id: `${id}-t`, x, y: 0, width: 1, height: 1, disposition, move: async function (p) { Object.assign(this, p); } },
    getFlag: (_m, k) => (k === "agentControlled" ? agent : flags[k]),
    toggleDefeated: async () => { c.toggles++; c.isDefeated = !c.isDefeated; },
  };
  c.actor = {
    id: `${id}-actor`, type, name: id, items, traits: new Set(traits),
    system: { actions: [], attributes: { hp: { value: hp, max } }, details: { level: { value: level } }, traits: { value: traits }, movement: { speeds: { land: { value: 30 } } } },
    updates: [], increased: [],
    update: async (u) => { c.actor.updates.push(u); for (const [p, v] of Object.entries(u)) { const keys = p.split("."); let o = c.actor; for (const k of keys.slice(0, -1)) o = o[k] ??= {}; o[keys.at(-1)] = v; } },
    getFlag: (_m, k) => actorFlags[k] ?? (k.includes(".") ? k.split(".").reduce((o, p) => o?.[p], actorFlags) : undefined),
    setFlag: async (_m, k, v) => { actorFlags[k] = v; },
    getCondition: () => null,
    increaseCondition: async (s) => c.actor.increased.push(s),
    actorFlags,
  };
  return c;
}
function makeCombat(combatants, round = 1) {
  const flags = { dungeonSlot: 1 };
  const combat = {
    id: `c${++combatCounter}`, round, turn: 0, started: true,
    combatants: Object.assign([...combatants], { get: (id) => combatants.find((c) => c.id === id) }),
    scene: { id: "s", grid: { size: GRID, distance: 5 }, tokens: [] },
    getFlag: (_m, k) => flags[k], setFlag: async (_m, k, v) => { flags[k] = v; }, flags,
  };
  game.combats.contents.push(combat);
  for (const c of combatants) c.parent = combat;
  return combat;
}
const hero = (extra = {}) => mk({ id: "hero", disposition: 1, agent: false, type: "character", items: [], x: 900, ...extra });

beforeEach(() => { installStubs(); setTriggerTable(tableEntries); clearDamageSources(); otherDeathHandled.clear(); });
afterEach(() => { setTriggerTable(null); clearDamageSources(); otherDeathHandled.clear(); });

const liveGame = () => ({ get combat() { return globalThis.game.combat; }, combats: { get: (id) => globalThis.game.combats.contents.find((c) => c.id === id) ?? null } });
const deps = () => ({ game: liveGame(), evaluate: evaluateOtherDeathReactors, isHandled: (k) => otherDeathHandled.has(k), frequencySpent, emanationFeet, matchTriggerEntry, getTriggerTable });
const sentinel = (extra = {}) => mk({ id: "sent", items: [freeItem("Thus Always to Tyrants")], level: 10, x: 100, ...extra });
const victim = (extra = {}) => mk({ id: "vic", level: 10, hp: 0, disposition: 1, ...extra });
const text = (res, trigger = "died") => res.triggers[trigger].rows.join("\n");

describe("explainDeathReactions names the failing gate and the executor stage (#4514)", () => {
  it("offered row, then the gates: agentControlled, killer, level, table hash", async () => {
    const s = sentinel(), v = victim();
    const combat = makeCombat([hero(), s, v]);
    const ok = await explainDeathReactions({ combatId: combat.id, subjectId: "vic", killerId: "sent", trigger: "died" }, deps());
    expect(text(ok)).toMatch(/sent \/ Thus Always to Tyrants: offered/);
    const other = await explainDeathReactions({ combatId: combat.id, subjectId: "vic", killerId: "hero", trigger: "died" }, deps());
    expect(text(other)).toMatch(/sent \/ Thus Always to Tyrants: not offered at subject:killedByReactor/);
    s.getFlag = () => false;
    expect(text(await explainDeathReactions({ combatId: combat.id, subjectId: "vic", killerId: "sent", trigger: "died" }, deps()))).toMatch(/sent: not offered at not agentControlled/);
  });
  it("executor rows: the handled key and a spent frequency", async () => {
    const item = freeItem("Thus Always to Tyrants");
    item.system.frequency = { max: 1, per: "PT1H", value: 0 };
    const s = sentinel({ items: [item] }), v = victim();
    const combat = makeCombat([hero(), s, v]);
    otherDeathHandled.add(`${combat.id}:vic:${combat.round}:died`);
    const res = await explainDeathReactions({ combatId: combat.id, subjectId: "vic", killerId: "sent", trigger: "died" }, deps());
    const ex = res.triggers.died.executor.join("\n");
    expect(ex).toMatch(/executor: already handled this round \(key /);
    expect(ex).toMatch(/executor: Thus Always to Tyrants frequency spent/);
  });
  it("an offered aura whose emanation size cannot be read says so (the live run would perform nothing)", async () => {
    const s = sentinel(), v = victim();
    const combat = makeCombat([hero(), s, v]);
    const res = await explainDeathReactions({ combatId: combat.id, subjectId: "vic", killerId: "sent", trigger: "died" }, { ...deps(), emanationFeet: () => null });
    expect(res.triggers.died.executor.join("\n")).toMatch(/executor: Thus Always to Tyrants emanation size unreadable/);
    const ok = await explainDeathReactions({ combatId: combat.id, subjectId: "vic", killerId: "sent", trigger: "died" }, deps());
    expect(ok.triggers.died.executor.join("\n")).not.toMatch(/emanation size/);
  });
  it("omitted killerId prints killer: unknown; a killerId with reducedToZero is ignored; both triggers by default", async () => {
    const s = sentinel(), v = victim({ hp: 5 });
    const combat = makeCombat([hero(), s, v]);
    const res = await explainDeathReactions({ combatId: combat.id, subjectId: "vic" }, deps());
    expect(res.killer).toBe("unknown");
    expect(Object.keys(res.triggers).sort()).toEqual(["died", "reducedToZero"]);
    expect(text(res)).toMatch(/killer unknown/);
    const rz = await explainDeathReactions({ combatId: combat.id, subjectId: "vic", killerId: "sent", trigger: "reducedToZero" }, deps());
    expect(Object.keys(rz.triggers)).toEqual(["reducedToZero"]);
  });
  it("passes the evaluator killerKnown false only for an unnamed died killer; reducedToZero is always judged with the killer as known", async () => {
    const s = sentinel(), v = victim({ hp: 5 });
    const combat = makeCombat([hero(), s, v]);
    const calls = [];
    const d = { ...deps(), evaluate: (...a) => (calls.push([a[2], a[3].killerKnown]), evaluateOtherDeathReactors(...a)) };
    await explainDeathReactions({ combatId: combat.id, subjectId: "vic" }, d);
    expect(calls).toEqual([["died", false], ["reducedToZero", true]]);
  });
  it("writes nothing and leaves a pending killer note intact", async () => {
    const s = sentinel(), v = victim();
    const combat = makeCombat([hero(), s, v]);
    const spies = [];
    for (const c of combat.combatants) for (const k of ["update", "setFlag", "unsetFlag", "toggleDefeated"]) { c[k] = vi.fn(); spies.push(c[k]); }
    combat.setFlag = vi.fn(); spies.push(combat.setFlag);
    globalThis.ChatMessage = { create: vi.fn() }; spies.push(globalThis.ChatMessage.create);
    noteDamageSource(v.actor.id, { attackerCombatantId: "sent", damageTypes: [], kind: "save" });
    await explainDeathReactions({ combatId: combat.id, subjectId: "vic", killerId: "sent" }, deps());
    for (const sp of spies) expect(sp).not.toHaveBeenCalled();
    expect(takeDamageSource(v.actor.id)).toMatchObject({ attackerCombatantId: "sent" });
  });
  it("errors, never throws: unknown combat, unknown subject, subject with no token, bad trigger, no subjectId", async () => {
    const s = sentinel(), v = victim();
    const combat = makeCombat([hero(), s, v]);
    expect(await explainDeathReactions({ combatId: "nope", subjectId: "vic" }, deps())).toEqual({ error: expect.stringMatching(/combat/) });
    expect(await explainDeathReactions({ combatId: combat.id, subjectId: "nobody" }, deps())).toEqual({ error: expect.stringMatching(/subject/) });
    expect(await explainDeathReactions({ combatId: combat.id }, deps())).toEqual({ error: expect.stringMatching(/subjectId/) });
    expect(await explainDeathReactions({ combatId: combat.id, subjectId: "vic", trigger: "bogus" }, deps())).toEqual({ error: expect.stringMatching(/trigger/) });
    v.token = null;
    expect(await explainDeathReactions({ combatId: combat.id, subjectId: "vic" }, deps())).toEqual({ error: expect.stringMatching(/token/) });
  });
  it("the result is plain JSON and the active combat is used when combatId is omitted", async () => {
    const s = sentinel(), v = victim();
    const combat = makeCombat([hero(), s, v]);
    globalThis.game.combat = combat;
    const res = await explainDeathReactions({ subjectId: "vic", killerId: "sent" }, deps());
    expect(JSON.parse(JSON.stringify(res))).toEqual(res);
    expect(res.combatId).toBe(combat.id);
  });
  it("is registered on module.api in the same style as explainNpcAbilityGates", () => {
    const mod = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(mod).toMatch(/import \{ explainDeathReactions \} from "\.\/explain-death-reactions\.mjs"/);
    expect(mod).toMatch(/explainDeathReactions: \(opts\) =>/);
  });
});
