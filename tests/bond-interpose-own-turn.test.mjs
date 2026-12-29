import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { computeNpcSelfEntries } from "../scripts/dungeon-combat.mjs";
import { validateAllySingleTable, setAllySingleTable } from "../scripts/npc-ally-single-table.mjs";
import { _resetHashGateMisses } from "../scripts/hash-gate-miss.mjs";
import { allySingleEntryFor } from "../scripts/npc-ally-single-table.mjs";
import { bondEntryFor } from "../scripts/bond-lifecycle.mjs";
import { buildNpcSelfVocabulary, buildCandidateList } from "../scripts/agent-candidates.mjs";
import { bondedCandidateFilter } from "../scripts/bond-lifecycle.mjs";
import { installGlobals, makeCombatant, makeCombat, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";

// #4163: a bonded, hidden guardian is offered Interpose on its own turn. Setup copied from interpose-target.test.mjs (#1673). Interpose through the vocabulary builder and the executor: the target is the bond record's token only,
// range and line of sight do not matter, the effect is the compendium's +2 circumstance AC from the guardian as origin.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-interpose-slice.json");
const { entries } = validateAllySingleTable(load("data/npc-ally-single-effects.json"));
const [CHAKANAJ, TATTOO, THORN] = slice.entries;
const EFFECT_ID = slice.effects[0].id;
const slugOf = (n) => n.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  const e = slice.effects[0];
  const doc = {
    slug: slugOf(e.name), name: e.name, system: { rules: e.system.rules, duration: e.system.duration },
    toObject() { return { _id: "orig", name: this.name, type: "effect", system: { rules: structuredClone(e.system.rules), duration: { ...e.system.duration } } }; },
  };
  globalThis.fromUuid = vi.fn(async (uuid) => (uuid === `Compendium.pf2e.bestiary-effects.Item.${EFFECT_ID}` ? doc : null));
  setAllySingleTable(entries);
});
afterEach(() => setAllySingleTable(null));

function realItem(f, id = "ip1") {
  const item = structuredClone(f.item);
  return { ...item, id, slug: null, uuid: `Actor.npc.Item.${id}`, getOriginData: () => ({ rollOptions: [] }), update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) };
}

/** A combatant whose token also carries its actor and combatant, as a real TokenDocument does. */
function member(id, gx, gy, { disposition = -1, effects = [], defeated = false, statuses = [] } = {}) {
  const c = makeCombatant({ id, gx, gy, disposition });
  c.isDefeated = defeated;
  c.token.id = `tok-${id}`;
  c.token.uuid = `Scene.s.Token.tok-${id}`;
  c.token.actor = c.actor;
  c.token.combatant = c;
  c.tokenId = c.token.id;
  c.actor.statuses = new Set(statuses);
  c.actor.itemTypes.effect = effects;
  c.actor.conditions = [];
  c.actor.flags = {};
  c.actor.uuid = `Actor.${id}`;
  c.actor.unsetFlag = vi.fn(async () => {});
  return c;
}
const bond = (c, record) => { c.actor.getFlag = (m, k) => (m === MODULE_ID && k === "bond" ? record : undefined); };

function setup(f, record, { host, others = [], self = {} } = {}) {
  const item = realItem(f);
  const npc = member("npc", 5, 1, self);
  npc.actor.itemTypes.action = [item];
  npc.actor.items = [item];
  bond(npc, record);
  const members = [host, ...others].filter(Boolean);
  const combat = makeCombat(npc, members, { picks: [], actionsRemaining: 3, width: 40 });
  combat.turns = [npc, ...members];
  combat.scene.tokens = [npc.token, ...members.map((m) => m.token)];
  return { npc, combat, item };
}
const offered = (ctx) => computeNpcSelfEntries(ctx.combat, ctx.npc, 3);
const run = (ctx, targetId) => executeNpcSelfCandidate(ctx.combat, ctx.npc, { type: "npcSelf", family: "allyEffectSingle", itemId: ctx.item.id, targetId });
const created = (c) => c.actor.createEmbeddedDocuments.mock.calls.flatMap(([, docs]) => docs);


/** The real chain on the guardian's own turn: vocabulary builder -> buildCandidateList -> the bonded filter combat-agent-turn applies. */
async function candidatesFor(ctx) {
  const entries = await computeNpcSelfEntries(ctx.combat, ctx.npc, 3);
  const npcSelfVocabulary = buildNpcSelfVocabulary({ npcSelfEntries: entries });
  const picks = npcSelfVocabulary.map((v) => ({ type: "npcSelf", slug: v.slug, targetId: v.targetId, itemId: v.itemId }));
  const list = buildCandidateList({
    opponents: [], readyActions: [], npcSelfVocabulary, maneuverPicks: picks,
    turnState: { actionsRemaining: 3, mapIncrement: 0 },
  });
  return { entries, vocab: npcSelfVocabulary, candidates: bondedCandidateFilter(list, ctx.npc.actor, ctx.combat.scene) };
}

describe("#4163: Interpose on a bonded guardian's own turn (live shape: hidden token on its host's square)", () => {
  const bonded = { hostTokenId: "tok-host", state: "bonded" };
  it("is in the candidate list after the bonded filter (Tattoo and Thorn Guardian, Chakanaj)", async () => {
    for (const f of [TATTOO, THORN, CHAKANAJ]) {
      const host = member("host", 5, 1); // the host's own square: distance 0
      const ctx = setup(f, bonded, { host });
      ctx.npc.token.hidden = true;
      const r = await candidatesFor(ctx);
      expect(r.entries.map((e) => e.name), "the vocabulary has it before the filter").toEqual(["Interpose"]);
      expect(r.candidates.map((c) => c.name ?? c.type), f.actors[0]).toEqual(["Interpose", "endTurn"]);
      expect(r.candidates[0]).toMatchObject({ type: "npcSelf", family: "allyEffectSingle", targetId: "host" });
    }
  });
  it("still drops every other self ability while bonded (only release, Interpose and End Turn stay)", async () => {
    const list = [
      { id: "a", type: "npcSelf", family: "allyEffectSingle", slug: "command", name: "Command" },
      { id: "b", type: "npcSelf", family: "allyEffectSingle", slug: "interpose", name: "Interpose" },
      { id: "c", type: "npcSelf", family: "selfEffectAction", slug: "interpose", name: "Something" },
      { id: "m", type: "move" }, { id: "end", type: "endTurn" },
    ];
    const ctx = setup(TATTOO, bonded, { host: member("host", 5, 1) });
    expect(bondedCandidateFilter(list, ctx.npc.actor, ctx.combat.scene).map((c) => c.id)).toEqual(["b", "end"]);
  });
  it("a free guardian is unfiltered (the same list back)", async () => {
    const ctx = setup(TATTOO, { hostTokenId: "tok-host", state: "free" }, { host: member("host", 5, 1) });
    const list = [{ id: "m", type: "move" }];
    expect(bondedCandidateFilter(list, ctx.npc.actor, ctx.combat.scene)).toBe(list);
  });
});

describe("#4163: a reviewed-row hash miss is loud, not silent", () => {
  beforeEach(() => _resetHashGateMisses());
  const changed = () => { const c = structuredClone(TATTOO); c.item.system.description.value = c.item.system.description.value.replace("+2", "+3"); return c.item; };
  it("allySingleEntryFor warns once (per name and hash) naming the item and the rows it matched by name only", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const item = { ...changed(), name: "Interpose" };
    expect(allySingleEntryFor(item, entries)).toBeNull();
    expect(allySingleEntryFor(item, entries)).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toMatch(/#4163.*Interpose.*ally-single\|interpose-tattoo-guardian/s);
    warn.mockRestore();
  });
  it("is quiet when the hash matches or no row has the name", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(allySingleEntryFor(structuredClone(TATTOO).item, entries)).not.toBeNull();
    expect(allySingleEntryFor({ name: "No Such Ability Anywhere", system: { description: { value: "x" } } }, entries)).toBeNull();
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
  it("the bond table's gate is loud the same way", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const table = [{ key: "bond|fly-free", name: "Fly Free", descriptionHash: "aaaaaaaaaaaaaa" }];
    expect(bondEntryFor({ name: "Fly Free", system: { description: { value: "changed" } } }, table)).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toMatch(/#4163.*Fly Free.*bond\|fly-free/s);
    warn.mockRestore();
  });
});
