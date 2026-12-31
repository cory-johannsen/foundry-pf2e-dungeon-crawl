import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { collectOtherDeathReactionOptions, evaluateOtherDeathReactors } from "../scripts/combat-leaves-2.mjs";
import { setTriggerTable, validateTriggerTable, noteDamageSource, clearDamageSources } from "../scripts/npc-trigger-abilities.mjs";

// #4514: the shared per-reactor evaluator behind collectOtherDeathReactionOptions: one verdict per row with the first failing gate and the facts.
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

beforeEach(() => { installStubs(); setTriggerTable(tableEntries); clearDamageSources(); });
afterEach(() => { setTriggerTable(null); clearDamageSources(); });

const verdictsOf = (combat, subject, trigger, extra = {}) => evaluateOtherDeathReactors(combat, subject, trigger, { triggerTable: tableEntries, ...extra });
const gate = (vs, id) => vs.find((v) => v.defId === id)?.firstFailingGate;
const sentinel = (extra = {}) => mk({ id: "sent", items: [freeItem("Thus Always to Tyrants")], level: 10, x: 100, ...extra });
const victim = (extra = {}) => mk({ id: "vic", level: 10, hp: 0, disposition: 1, ...extra });

describe("the evaluator and the collector agree (#4514)", () => {
  it("every offered verdict's option is exactly what the collector returns, for Lifedrinker and Thus Always to Tyrants", () => {
    const balor = mk({ id: "balor", items: [freeItem("Lifedrinker")], level: 15, hp: 50, x: 100 });
    const s = sentinel(), v = victim({ level: 15 });
    const combat = makeCombat([hero(), balor, s, v]);
    noteDamageSource(v.actor.id, { attackerCombatantId: "sent", damageTypes: [], kind: "strike" });
    const collected = collectOtherDeathReactionOptions(combat, v, "died");
    // the collector consumed the note; the evaluator takes the killer as a parameter
    const verdicts = verdictsOf(combat, v, "died", { killerId: "sent" });
    const offered = verdicts.filter((x) => x.offered);
    expect(offered.map((x) => x.option)).toEqual(collected);
    expect(offered.map((x) => x.defId)).toEqual(["thus-always-to-tyrants"]);
    expect(gate(verdicts, "lifedrinker")).toBe("subject:killedByReactor");
  });
});

describe("one failing gate per kind (#4514)", () => {
  const run = (combat, v, extra) => verdictsOf(combat, v, "died", { killerId: "sent", ...extra });
  it("a defeated reactor, an unflagged reactor and a creature with no row give a reactor-level verdict", () => {
    const dead = sentinel(); dead.isDefeated = true;
    const combat = makeCombat([hero(), dead, victim()]);
    expect(run(combat, combat.combatants[2]).find((x) => x.reactor === dead)).toMatchObject({ ability: null, offered: false, firstFailingGate: "defeated" });
    const plain = sentinel({ agent: false });
    const c2 = makeCombat([hero(), plain, victim()]);
    expect(run(c2, c2.combatants[2]).find((x) => x.reactor === plain)).toMatchObject({ ability: null, firstFailingGate: "not agentControlled" });
    const none = mk({ id: "none", level: 10, x: 100 });
    const c3 = makeCombat([hero(), none, victim()]);
    expect(run(c3, c3.combatants[2]).find((x) => x.reactor === none)).toMatchObject({ ability: null, firstFailingGate: "no row for this trigger" });
  });
  it("each subject clause is named: relation (an ally), killedByReactor (another killer), levelAtLeastReactor", () => {
    const s = sentinel(), ally = victim({ disposition: -1 });
    const c1 = makeCombat([hero(), s, ally]);
    expect(gate(run(c1, ally), "thus-always-to-tyrants")).toBe("subject:relation");
    const s2 = sentinel(), other = victim();
    const c2 = makeCombat([hero(), s2, other]);
    expect(gate(verdictsOf(c2, other, "died", { killerId: "hero" }), "thus-always-to-tyrants")).toBe("subject:killedByReactor");
    const s3 = sentinel(), low = victim({ level: 9 });
    const c3 = makeCombat([hero(), s3, low]);
    expect(gate(run(c3, low), "thus-always-to-tyrants")).toBe("subject:levelAtLeastReactor");
  });
  it("a row on the subject itself is judged by its self relation: a non-self row never answers the subject", () => {
    const s = sentinel({ disposition: 1 });
    const combat = makeCombat([hero(), s]);
    expect(gate(run(combat, s), "thus-always-to-tyrants")).toBe("self relation");
  });
  it("a changed item text is `kind:killAura table hash mismatch`; a spent non-free row is `reaction spent` while a free row ignores it", () => {
    const item = freeItem("Thus Always to Tyrants");
    item.system.description.value = item.system.description.value.replace("+1 status bonus", "+2 status bonus");
    const s = sentinel({ items: [item] }), v = victim();
    const combat = makeCombat([hero(), s, v]);
    expect(gate(run(combat, v), "thus-always-to-tyrants")).toBe("kind:killAura table hash mismatch");
    const s2 = sentinel(), v2 = victim();
    const c2 = makeCombat([hero(), s2, v2]);
    c2.flags.reactionUsed = { sent: c2.round };
    expect(run(c2, v2).find((x) => x.defId === "thus-always-to-tyrants").offered).toBe(true); // free: the spent reaction is ignored
  });
  it("a reactor that throws becomes an `error:` verdict and the others still print", () => {
    const bad = sentinel(); Object.defineProperty(bad.actor, "items", { get() { throw new Error("boom"); } });
    const ok = sentinel({ id: "ok" }), v = victim();
    const combat = makeCombat([hero(), bad, ok, v]);
    const vs = run(combat, v, {});
    expect(vs.find((x) => x.reactor === bad).firstFailingGate).toMatch(/^error: boom/);
    expect(vs.some((x) => x.reactor === ok && x.defId === "thus-always-to-tyrants")).toBe(true);
  });
  it("an unknown killer reports `unknown`, never a plain fail, and the facts carry it", () => {
    const s = sentinel(), v = victim();
    const combat = makeCombat([hero(), s, v]);
    const x = verdictsOf(combat, v, "died", { killerKnown: false }).find((y) => y.defId === "thus-always-to-tyrants");
    expect(x.offered).toBe(false);
    expect(x.facts.killedByReactor).toBe("unknown");
    expect(x.firstFailingGate).toBe("subject:killedByReactor (killer unknown)");
  });
  it("does not read or clear the killer note", async () => {
    const { takeDamageSource } = await import("../scripts/npc-trigger-abilities.mjs");
    const s = sentinel(), v = victim();
    const combat = makeCombat([hero(), s, v]);
    noteDamageSource(v.actor.id, { attackerCombatantId: "sent", damageTypes: [], kind: "save" });
    verdictsOf(combat, v, "died", { killerId: "sent" });
    expect(takeDamageSource(v.actor.id)).toMatchObject({ attackerCombatantId: "sent" });
  });
  it("LIVE SHAPE: a 2-segment troop reactor sharing the base actor id, and a Set-valued traits actor beside the Array shape", () => {
    const s = sentinel(), v = victim();
    s.actor.system.traits.value = ["humanoid", "troop"]; s.actor.traits = new Set(["humanoid", "troop"]);
    const flags = { pf2e: { troop: { id: "tr", linked: false } } };
    s.token.flags = flags;
    s.tokens = [s.token, s.token, { ...s.token, id: "sent-t-s2", y: GRID, flags, actor: s.actor }];
    const combat = makeCombat([hero(), s, v]);
    const x = verdictsOf(combat, v, "died", { killerId: "sent" }).find((y) => y.defId === "thus-always-to-tyrants");
    expect(x.offered).toBe(true);
    expect(x.facts).toMatchObject({ killedByReactor: true, sameSide: false, subjectLevel: 10, reactorLevel: 10, agentControlled: true });
  });
});
