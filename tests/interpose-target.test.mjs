import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { computeNpcSelfEntries, executeNpcSelfCandidate } from "../scripts/dungeon-combat.mjs";
import { validateAllySingleTable, setAllySingleTable } from "../scripts/npc-ally-single-table.mjs";
import { installGlobals, makeCombatant, makeCombat, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";

// #1673: Interpose through the vocabulary builder and the executor: the target is the bond record's token only,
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

describe("who Interpose is offered for", () => {
  it("the Tattoo Guardian bonded to a host far beyond any range: one entry, for the host only, not an adjacent bystander", async () => {
    const host = member("host", 30, 1);
    const bystander = member("bystander", 6, 1);
    const ctx = setup(TATTOO, { hostTokenId: "tok-host", state: "bonded" }, { host, others: [bystander] });
    const es = await offered(ctx);
    expect(es).toHaveLength(1);
    expect(es[0]).toMatchObject({ name: "Interpose", family: "allyEffectSingle", cost: 1, targetId: "host", affectedIds: ["host"] });
  });
  it("is not offered with no record, a malformed record, a gone host or a host on another scene; nothing throws", async () => {
    const host = member("host", 6, 1);
    for (const record of [undefined, "bonded", { hostTokenId: "tok-host" }, { hostTokenId: "tok-gone", state: "bonded" }]) {
      const ctx = setup(TATTOO, record, { host });
      expect(await offered(ctx), JSON.stringify(record)).toEqual([]);
    }
    const ctx = setup(TATTOO, { hostTokenId: "tok-host", state: "bonded" }, { host });
    ctx.combat.scene.tokens = [ctx.npc.token]; // the host token is not on this scene
    expect(await offered(ctx)).toEqual([]);
  });
  it("is not offered when the host is defeated, dead, or no longer a combatant", async () => {
    const record = { hostTokenId: "tok-host", state: "bonded" };
    expect(await offered(setup(TATTOO, record, { host: member("host", 6, 1, { defeated: true }) }))).toEqual([]);
    expect(await offered(setup(TATTOO, record, { host: member("host", 6, 1, { statuses: ["dead"] }) }))).toEqual([]);
    const ctx = setup(TATTOO, record, { host: member("host", 6, 1) });
    ctx.combat.combatants = [ctx.npc];
    expect(await offered(ctx)).toEqual([]);
  });
  it("the Chakanaj needs the bonded state: free and adjacent is not offered; the Tattoo and Thorn Guardian free and adjacent are, free and two squares away are not", async () => {
    const free = { hostTokenId: "tok-host", state: "free" };
    expect(await offered(setup(CHAKANAJ, free, { host: member("host", 6, 1) }))).toEqual([]);
    expect(await offered(setup(CHAKANAJ, { ...free, state: "bonded" }, { host: member("host", 6, 1) }))).toHaveLength(1);
    for (const f of [TATTOO, THORN]) {
      expect(await offered(setup(f, free, { host: member("host", 6, 2) })), f.actors[0]).toHaveLength(1);
      expect(await offered(setup(f, free, { host: member("host", 7, 1) })), f.actors[0]).toHaveLength(0);
    }
  });
  it("a large ward whose edge is adjacent counts as adjacent", async () => {
    const host = member("host", 6, 2);
    host.token.width = 2;
    host.token.height = 2;
    expect(await offered(setup(THORN, { hostTokenId: "tok-host", state: "free" }, { host }))).toHaveLength(1);
  });
  it("is not offered while the host already carries the Interpose effect (a repeat does not stack)", async () => {
    const ctx = setup(TATTOO, { hostTokenId: "tok-host", state: "bonded" }, { host: member("host", 30, 1, { effects: [{ slug: "effect-interpose", name: "Effect: Interpose", system: { context: { origin: { item: "Actor.npc.Item.ip1" } } } }] }) });
    expect(await offered(ctx)).toEqual([]);
  });
  it("a changed text is not offered", async () => {
    const changed = structuredClone(TATTOO);
    changed.item.system.description.value = changed.item.system.description.value.replace("+2", "+3");
    expect(await offered(setup(changed, { hostTokenId: "tok-host", state: "bonded" }, { host: member("host", 6, 1) }))).toEqual([]);
  });
});

describe("executing Interpose", () => {
  it("creates the compendium effect on the host only, with the guardian as origin, and spends the action", async () => {
    const host = member("host", 30, 1);
    const other = member("other", 6, 1);
    const ctx = setup(TATTOO, { hostTokenId: "tok-host", state: "bonded" }, { host, others: [other] });
    const r = await run(ctx, "host");
    expect(r).toMatchObject({ performed: true, tone: "success" });
    expect(other.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(ctx.npc.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    const [doc] = created(host);
    expect(doc.name).toBe("Effect: Interpose");
    expect(doc.system.rules).toEqual([{ key: "FlatModifier", selector: "ac", type: "circumstance", value: 2 }]);
    expect(doc.system.duration).toMatchObject({ unit: "rounds", value: 1, expiry: "turn-start" });
    expect(doc.system.context.origin).toMatchObject({ actor: "Actor.npc", item: "Actor.npc.Item.ip1" });
    expect(doc.system.context.target).toMatchObject({ actor: "Actor.host" });
    expect(doc.flags[MODULE_ID].agentSelfEffect).toBe(true);
    expect(ctx.item.toMessage).toHaveBeenCalledTimes(1);
  });
  it("re-checks the record at execution: a host gone since the offer spends nothing", async () => {
    const host = member("host", 30, 1);
    const ctx = setup(TATTOO, { hostTokenId: "tok-host", state: "bonded" }, { host });
    ctx.combat.scene.tokens = [ctx.npc.token];
    expect((await run(ctx, "host")).performed).toBe(false);
    expect(host.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(ctx.item.toMessage).not.toHaveBeenCalled();
  });
  it("re-checks the requirement at execution: a free ward that moved away spends nothing; a named target other than the record's is refused", async () => {
    const host = member("host", 6, 1);
    const other = member("other", 6, 2);
    const ctx = setup(TATTOO, { hostTokenId: "tok-host", state: "free" }, { host, others: [other] });
    expect((await run(ctx, "other")).performed).toBe(false);
    host.token.x = 700;
    expect((await run(ctx, "host")).performed).toBe(false);
    expect(created(host)).toHaveLength(0);
    expect(created(other)).toHaveLength(0);
  });
  it("a repeat use does not stack: the second attempt, with the effect on the host, performs nothing", async () => {
    const host = member("host", 30, 1);
    const ctx = setup(THORN, { hostTokenId: "tok-host", state: "bonded" }, { host });
    expect((await run(ctx, "host")).performed).toBe(true);
    host.actor.itemTypes.effect = [{ slug: "effect-interpose", name: "Effect: Interpose", system: { context: { origin: { item: "Actor.npc.Item.ip1" } } } }];
    host.actor.createEmbeddedDocuments.mockClear();
    expect((await run(ctx, "host")).performed).toBe(false);
    expect(host.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
});
