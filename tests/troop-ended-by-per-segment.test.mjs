import { readFileSync } from "node:fs";
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { setEndedByTable, endedByOf, freeEndedBy } from "../scripts/npc-ended-by.mjs";
import { endedBoard } from "./helpers/ended-by-fixture.mjs";

// #4393: an ended-by CONE (Web Burst, Cone of Chalk) catches every segment of a troop in the cone, one save each (NPC Core p. 231, Troop Defenses).
// Through the real decision path with the real cone placements and templates, a troop foe with two segment tokens.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const TABLES = { "npc-ended-by-abilities": load("data/npc-ended-by-abilities.json"), "npc-grab-save-abilities": load("data/npc-grab-save-abilities.json") };
let api;
beforeAll(async () => {
  globalThis.fetch = vi.fn(async (url) => {
    const hit = Object.entries(TABLES).find(([k]) => String(url).includes(k));
    return { ok: true, json: async () => (hit ? hit[1] : { version: 1, entries: [] }) };
  });
  api = await import("../scripts/dungeon-combat.mjs");
});
beforeEach(() => setEndedByTable(null));
afterEach(() => { setEndedByTable(null); vi.restoreAllMocks(); });

/** `foe` turned into a live-shaped two-segment troop: its own token plus a second segment token on the scene; each segment has its own actor and its own Reflex save. */
function troopFoe(s, id, secondGx, secondGy = 1) {
  const c = s.byId(id);
  const lead = c.token;
  lead.id ??= `${id}-seg1`;
  lead.width = 1; lead.height = 1;
  lead.flags = { pf2e: { troop: { id: "tr", linked: false } } };
  const actor2 = { ...c.actor, id: c.actor.id, uuid: "Actor.a2", token: null, itemTypes: { ...c.actor.itemTypes, effect: [], condition: [] } };
  const conds = new Map();
  actor2.getCondition = (slug) => conds.get(slug) ?? null;
  actor2.increaseCondition = vi.fn(async (slug, { value = 1 } = {}) => { conds.set(slug, { id: `c2-${slug}`, slug, value }); actor2.itemTypes.condition = [...conds.values()]; });
  actor2.saves = { reflex: { dc: { value: 20 }, roll: vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: "failure" } } } }); s.saved.push({ target: id, stat: "reflex", dc: null, seg: 2 }); return { total: 20, dice: [{ total: 10 }], degreeOfSuccess: 1 }; }) } };
  actor2.createEmbeddedDocuments = vi.fn(async (_t, docs) => docs.map((d, i) => { // the copy lands on this segment's actor as a live effect document (#4448)
    const doc = { ...d, id: `e2-${i}`, type: "effect", flags: structuredClone(d.flags ?? {}), getFlag(m, k) { return this.flags?.[m]?.[k]; }, async setFlag(m, k, v) { this.flags[m] = { ...(this.flags[m] ?? {}), [k]: v }; } };
    actor2.itemTypes.effect = [...actor2.itemTypes.effect, doc];
    return doc;
  }));
  actor2.deleteEmbeddedDocuments = vi.fn(async () => []);
  c.actor.token = { id: lead.id };
  const second = { ...lead, id: `${id}-seg2`, x: secondGx * 100, y: secondGy * 100, actor: actor2, flags: { pf2e: { troop: { id: "tr", linked: false } } } };
  c.actor.system.traits = { ...c.actor.system.traits, value: ["troop"] };
  actor2.system = c.actor.system;
  c.actor.type = "npc"; actor2.type = "npc";
  actor2.token = { id: second.id };
  c.actor.otherSegments = [actor2]; actor2.otherSegments = [c.actor];
  c.flags = { pf2e: { troop: "tr" } };
  Object.defineProperty(c, "tokens", { get: () => [lead, lead, second] });
  s.combat.scene.tokens = [...(Array.isArray(s.combat.scene.tokens) ? s.combat.scene.tokens : []), lead, second];
  return { c, lead, second, actor2 };
}

describe("Web Burst against a troop (#4393)", () => {
  it("a two-segment troop in the cone saves once per segment, each on its own actor, with the condition on each failing segment", async () => {
    const s = endedBoard({ ability: "web", live: true, foes: [{ id: "foe", gx: 3, type: "npc" }], degrees: { foe: "failure" }, picks: [{ type: "npcSelf", slug: "web-burst", targetId: "foe", rationale: "r" }] });
    const t = troopFoe(s, "foe", 4);
    await api.getPendingAgentTurn(s.combat);
    await api.applyAgentDecision(s.combat, "src", `npcSelf:${s.item.id}:foe`, "r");
    expect(s.saved.filter((x) => x.target === "foe")).toHaveLength(2); // one save per segment
    expect(s.byId("foe").actor.getCondition("immobilized")).toBeTruthy();
    expect(t.actor2.getCondition("immobilized")).toBeTruthy();
    expect(s.created.map((c) => endedByOf(c.doc)).filter(Boolean)).toHaveLength(1); // one record for the troop
    expect(t.actor2.createEmbeddedDocuments).toHaveBeenCalledTimes(1); // the troop's record is made once (and copied to the other segment), not once per failing segment
    expect(JSON.stringify(s.combat.getFlag("pf2e-dungeon-crawl", "agentLog").at(-1))).toMatch(/segment 1 of 2: .*segment 2 of 2: /s); // each result line names its segment
  });
  it("freeing the troop's ended-by effect (an Escape) takes the condition off EVERY segment that got it, not only the one holding the record", async () => {
    const s = endedBoard({ ability: "web", live: true, foes: [{ id: "foe", gx: 3, type: "npc" }], degrees: { foe: "failure" }, picks: [{ type: "npcSelf", slug: "web-burst", targetId: "foe", rationale: "r" }] });
    const t = troopFoe(s, "foe", 4);
    t.actor2.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => { t.actor2.itemTypes.condition = t.actor2.itemTypes.condition.filter((c) => !ids.includes(c.id)); t.actor2.getCondition = () => null; return ids; });
    await api.getPendingAgentTurn(s.combat);
    await api.applyAgentDecision(s.combat, "src", `npcSelf:${s.item.id}:foe`, "r");
    const holder = s.byId("foe").actor;
    const effect = holder.itemTypes.effect.find((e) => endedByOf(e));
    expect(t.actor2.getCondition("immobilized")).toBeTruthy();
    await freeEndedBy(holder, effect);
    expect(holder.getCondition("immobilized")).toBeNull();
    expect(t.actor2.getCondition("immobilized")).toBeNull();
  });
  it("#4448, live shape: both segments' effect copies and conditions are freed by ONE Escape rolled on EITHER segment (the segments share the base actor id)", async () => {
    for (const from of ["lead", "second"]) {
      const s = endedBoard({ ability: "web", live: true, foes: [{ id: "foe", gx: 3, type: "npc" }], degrees: { foe: "failure" }, picks: [{ type: "npcSelf", slug: "web-burst", targetId: "foe", rationale: "r" }] });
      const t = troopFoe(s, "foe", 4);
      t.actor2.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => { t.actor2.itemTypes.condition = t.actor2.itemTypes.condition.filter((c) => !ids.includes(c.id)); t.actor2.itemTypes.effect = t.actor2.itemTypes.effect.filter((e) => !ids.includes(e.id)); if (!t.actor2.itemTypes.condition.length) t.actor2.getCondition = () => null; return ids; });
      await api.getPendingAgentTurn(s.combat);
      await api.applyAgentDecision(s.combat, "src", `npcSelf:${s.item.id}:foe`, "r");
      const holder = from === "lead" ? s.byId("foe").actor : t.actor2;
      const effect = holder.itemTypes.effect.find((e) => endedByOf(e));
      expect(endedByOf(t.actor2.itemTypes.effect.find((e) => endedByOf(e)))).toBeTruthy(); // the other segment holds its own copy
      const other = { id: "other-src", type: "effect", flags: { "pf2e-dungeon-crawl": { endedBy: { key: "ended-by|some-other-ability|x", source: { combatantId: "someone" }, escape: { dc: 20 } } } } }; // another source's hold on the segment
      t.actor2.itemTypes.effect = [...t.actor2.itemTypes.effect, other];
      await freeEndedBy(holder, effect);
      expect(s.byId("foe").actor.getCondition("immobilized")).toBeNull();
      expect(t.actor2.getCondition("immobilized")).toBeNull();
      expect(t.actor2.itemTypes.effect.filter((e) => endedByOf(e)).map((e) => e.id)).toEqual(["other-src"]); // another source's effect is NOT freed // its copy of the effect is gone too
    }
  });
});
