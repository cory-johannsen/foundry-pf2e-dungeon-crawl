import { describe, it, expect, beforeEach } from "vitest";
import {
  collectAllyProtectionOptions,
  collectAllyGrabOptions,
  resolveReactions,
} from "../scripts/dungeon-combat.mjs";
import { reactionItemsFor, REACTION_DEFS, REACTION_TRIGGERS } from "../scripts/npc-reactions.mjs";

const GRID = 100;

function installFoundryStubs() {
  globalThis.foundry = { utils: { randomID: () => "rid" } };
  globalThis.ChatMessage = { create: async (d) => d, getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.game = {
    user: { id: "gm1", isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} },
    users: { activeGM: { isSelf: true } },
    i18n: { format: (key, data) => `${key}|${JSON.stringify(data)}`, localize: (key) => key },
    messages: { contents: [], get() { return null; } },
    combats: { contents: [], get(id) { return this.contents.find((c) => c.id === id) ?? null; } },
    settings: { get: (_m, key) => ({ movementStepDelayMs: 0, agentServiceUrl: "", dungeonRuns: {} })[key] },
    actors: { party: { members: [{ id: "pc-actor" }] } },
    packs: { get: () => null },
  };
}

const actionItem = (name) => ({ type: "action", name, system: { actionType: { value: "reaction" }, rules: [] } });

function creature({ id, x = 0, y = 0, disposition, type = "character", items = [], agentControlled = true, level = 5, conditions = [], hp = 30 }) {
  const flags = { agentControlled };
  return {
    id,
    name: id,
    isDefeated: false,
    token: { id: `${id}-token`, uuid: `Token.${id}`, x, y, width: 1, height: 1, disposition },
    getFlag: (_m, key) => flags[key],
    actor: {
      id: `${id}-actor`,
      type,
      level,
      items,
      conditions: conditions.map((slug) => ({ slug })),
      hasCondition: (slug) => conditions.includes(slug),
      system: { details: { level: { value: level } }, attributes: { hp: { value: hp } } },
    },
  };
}

function makeCombat(combatants) {
  const flags = { dungeonSlot: 1 };
  const combat = {
    id: "combat1",
    round: 1,
    turn: 0,
    started: true,
    combatants: Object.assign([...combatants], { get: (id) => combatants.find((c) => c.id === id) }),
    combatant: null,
    scene: { id: "scene1", grid: { size: GRID, distance: 5 }, tokens: [] },
    getFlag: (_m, key) => flags[key],
    setFlag: async (_m, key, value) => { flags[key] = value; },
    flags,
  };
  game.combats.contents.push(combat);
  return combat;
}

const orcAt = (x = 100, y = 0) => creature({ id: "orc", x, y, disposition: -1, type: "npc", agentControlled: false });
const champion = (names, o = {}) => creature({ id: "champ", x: 0, y: 0, disposition: 1, items: names.map(actionItem), ...o });
const ally = (o = {}) => creature({ id: "ally", x: 100, y: 100, disposition: 1, ...o });

describe("#1030 registry rows", () => {
  it("registers the three rows with the documented shape", () => {
    const byId = Object.fromEntries(REACTION_DEFS.map((d) => [d.id, d]));
    expect(byId["glimpse-of-redemption"]).toMatchObject({ triggers: ["enemyDamagesAlly"], kind: "allyProtectChoice", enemyChoice: "glimpse", priority: 7 });
    expect(byId["iron-command"]).toMatchObject({ triggers: ["enemyDamagesSelf"], kind: "selfChoice", enemyChoice: "ironCommand", priority: 6 });
    expect(byId["liberating-step"]).toMatchObject({ triggers: ["enemyDamagesAlly", "enemyGrabsAlly"], kind: "allyFree", priority: 4 });
    for (const id of ["glimpse-of-redemption", "iron-command", "liberating-step"]) {
      for (const t of byId[id].triggers) expect(REACTION_TRIGGERS).toContain(t);
      expect(Object.isFrozen(byId[id])).toBe(true);
    }
  });

  it("reactionItemsFor finds the rows by the compendium item names", () => {
    const actor = { items: ["Glimpse of Redemption", "Iron Command", "Liberating Step"].map(actionItem) };
    expect(reactionItemsFor(actor).map((r) => r.def.id).sort()).toEqual(["glimpse-of-redemption", "iron-command", "liberating-step"]);
  });

  it("Liberating Step's policy needs a freeable ally", () => {
    const def = REACTION_DEFS.find((d) => d.id === "liberating-step");
    expect(def.policy({ allyFreeable: false })).toBe(false);
    expect(def.policy({})).toBe(false);
    expect(def.policy({ allyFreeable: true })).toBe(true);
  });
});

describe("#1030 collectAllyProtectionOptions", () => {
  beforeEach(installFoundryStubs);

  it("offers Glimpse for an ally in the aura, none out of it", () => {
    const orc = orcAt();
    const champ = champion(["Glimpse of Redemption"]);
    const near = collectAllyProtectionOptions(makeCombat([orc, champ, ally()]), orc, ally());
    expect(near.map((o) => o.def.id)).toEqual(["glimpse-of-redemption"]);
    const far = collectAllyProtectionOptions(makeCombat([orc, champion(["Glimpse of Redemption"]), ally({ x: 800 })]), orc, ally({ x: 800 }));
    expect(far).toHaveLength(0);
  });

  it.each([
    ["defeated", (c) => { c.isDefeated = true; }],
    ["downed", (c) => { c.actor.conditions = [{ slug: "dying" }]; c.actor.hasCondition = (s) => s === "dying"; c.actor.system.attributes.hp.value = 0; }],
    ["human-controlled", (c) => { c.getFlag = () => false; }],
    ["an NPC", (c) => { c.actor.type = "npc"; }],
  ])("a %s champion offers nothing", (_label, mutate) => {
    const orc = orcAt();
    const champ = champion(["Glimpse of Redemption"]);
    mutate(champ);
    const a = ally();
    expect(collectAllyProtectionOptions(makeCombat([orc, champ, a]), orc, a)).toHaveLength(0);
  });

  it("a champion whose reaction is used offers nothing", () => {
    const orc = orcAt();
    const champ = champion(["Glimpse of Redemption"]);
    const a = ally();
    const combat = makeCombat([orc, champ, a]);
    combat.flags.reactionUsed = { champ: 1 };
    expect(collectAllyProtectionOptions(combat, orc, a)).toHaveLength(0);
  });

  it("offers Iron Command when the champion itself is damaged and the enemy is in the aura", () => {
    const orc = orcAt();
    const champ = champion(["Iron Command"]);
    const opts = collectAllyProtectionOptions(makeCombat([orc, champ]), orc, champ);
    expect(opts.map((o) => o.def.id)).toEqual(["iron-command"]);
    expect(opts[0].reactor).toBe(champ);
  });

  it("does not offer Iron Command when the enemy is outside the aura", () => {
    const orc = orcAt(800, 0);
    const champ = champion(["Iron Command"]);
    expect(collectAllyProtectionOptions(makeCombat([orc, champ]), orc, champ)).toHaveLength(0);
  });

  it("does not offer Iron Command when an ally (not the champion) is damaged", () => {
    const orc = orcAt();
    const champ = champion(["Iron Command"]);
    const a = ally();
    expect(collectAllyProtectionOptions(makeCombat([orc, champ, a]), orc, a)).toHaveLength(0);
  });

  it("does not offer ally rows to the damaged champion itself", () => {
    const orc = orcAt();
    const champ = champion(["Glimpse of Redemption", "Retributive Strike", "Liberating Step"]);
    expect(collectAllyProtectionOptions(makeCombat([orc, champ]), orc, champ)).toHaveLength(0);
  });

  it("carries allyFreeable and trigger on every option", () => {
    const orc = orcAt();
    const champ = champion(["Liberating Step", "Glimpse of Redemption"]);
    const held = ally({ conditions: ["grabbed"] });
    const opts = collectAllyProtectionOptions(makeCombat([orc, champ, held]), orc, held);
    expect(opts).toHaveLength(2);
    for (const o of opts) expect(o.ctx).toMatchObject({ allyFreeable: true, trigger: "damage" });
    const free = ally();
    const opts2 = collectAllyProtectionOptions(makeCombat([orc, champion(["Liberating Step"]), free]), orc, free);
    expect(opts2[0].ctx).toMatchObject({ allyFreeable: false, trigger: "damage" });
  });

  it.each(["grabbed", "restrained", "immobilized", "paralyzed"])("allyFreeable is true when the ally is %s", (slug) => {
    const orc = orcAt();
    const held = ally({ conditions: [slug] });
    const opts = collectAllyProtectionOptions(makeCombat([orc, champion(["Liberating Step"]), held]), orc, held);
    expect(opts[0].ctx.allyFreeable).toBe(true);
  });

  it("existing Retributive Strike / Flash of Grandeur options are unchanged", () => {
    const orc = orcAt();
    const champ = champion(["Retributive Strike", "Flash of Grandeur"]);
    const a = ally();
    const opts = collectAllyProtectionOptions(makeCombat([orc, champ, a]), orc, a);
    expect(opts.map((o) => o.def.id).sort()).toEqual(["flash-of-grandeur", "retributive-strike"]);
  });
});

describe("#1030 collectAllyGrabOptions", () => {
  beforeEach(installFoundryStubs);

  it("offers only Liberating Step, as freeable, with a grab trigger", () => {
    const orc = orcAt();
    const champ = champion(["Liberating Step", "Glimpse of Redemption", "Retributive Strike", "Iron Command"]);
    const a = ally();
    const opts = collectAllyGrabOptions(makeCombat([orc, champ, a]), orc, a);
    expect(opts.map((o) => o.def.id)).toEqual(["liberating-step"]);
    expect(opts[0].ctx).toMatchObject({ allyFreeable: true, trigger: "grab" });
  });

  it("requires the ally in the aura", () => {
    const orc = orcAt();
    const a = ally({ x: 800 });
    expect(collectAllyGrabOptions(makeCombat([orc, champion(["Liberating Step"]), a]), orc, a)).toHaveLength(0);
  });
});

describe("#1030 priority", () => {
  beforeEach(installFoundryStubs);

  it("resolveReactions picks Glimpse of Redemption ahead of Retributive Strike", async () => {
    const orc = orcAt();
    const champ = champion(["Retributive Strike", "Glimpse of Redemption"]);
    const a = ally();
    const combat = makeCombat([orc, champ, a]);
    const options = collectAllyProtectionOptions(combat, orc, a);
    expect(options).toHaveLength(2);
    const ran = [];
    await resolveReactions(combat, { trigger: "enemyDamagesAlly", mover: orc, options }, async (chosen) => {
      ran.push(chosen.def.id);
      return {};
    });
    expect(ran).toEqual(["glimpse-of-redemption"]);
  });
});
