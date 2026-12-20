import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { handleReactorDamagedActorUpdate, collectDamagedOptions } from "../scripts/dungeon-combat.mjs";
import { messageTargets } from "../scripts/ostovite-chariot.mjs";

// #1402: the `reactorDamaged` emitter (updateActor, active GM) and its Strikes:
// Retaliating Strike (carnivorous blob) and Vengeful Throw (sedacthy marauder),
// over the REAL pf2e 8.7.2 reaction text (tests/fixtures/npc-other-reaction-audit.json).

const GRID = 100;
const afterEventRows = JSON.parse(readFileSync(new URL("./fixtures/npc-other-reaction-audit.json", import.meta.url), "utf8")).afterEventReactions.rows;
const realHtml = (reaction, creature) => afterEventRows.find((r) => r.reaction === reaction && r.creature === creature).html;

let combatSeq = 0;
let messageSeq = 0; // real chat message ids are unique across the world; the consumed-message set is module-level

function installFoundryStubs({ gm = true } = {}) {
  globalThis.foundry = { utils: { randomID: () => "rid", escapeHTML: (s) => String(s) } };
  globalThis.ChatMessage = {
    calls: [],
    create: async (data) => {
      ChatMessage.calls.push(data);
      return { id: `msg${ChatMessage.calls.length}`, ...data };
    },
    getWhisperRecipients: () => [{ id: "gm1" }],
  };
  globalThis.game = {
    user: { id: "gm1", isGM: gm, flags: { pf2e: { settings: {} } }, update: async () => {} },
    users: { activeGM: gm ? { isSelf: true } : { isSelf: false } },
    i18n: { format: (k, d) => `${k}|${JSON.stringify(d)}`, localize: (k) => k },
    messages: { contents: [], get(id) { return this.contents.find((m) => m.id === id) ?? null; } },
    combats: { contents: [], get(id) { return this.contents.find((c) => c.id === id) ?? null; } },
    settings: { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : "") },
    pf2e: { Modifier: class { constructor(d) { Object.assign(this, d); } } },
  };
}

function strikeAction({ slug = "pseudopod", label = "Pseudopod", ranged = false, increment = null, outcome = "failure" } = {}) {
  const rollCalls = [];
  return {
    type: "strike",
    ready: true,
    slug,
    label,
    traits: ranged ? [{ name: "thrown-20" }] : [],
    item: { slug, isRanged: ranged, system: { attackEffects: { value: [] }, ...(increment ? { range: increment } : {}) } },
    rollCalls,
    variants: [
      {
        roll: async (args) => {
          rollCalls.push(args);
          game.messages.contents.push({
            id: `atk${game.messages.contents.length}`,
            flags: { pf2e: { context: { type: "attack-roll", action: "strike", outcome, dc: { value: 20 }, options: ranged ? ["ranged"] : ["melee"] } } },
            rolls: [{ total: 5, dice: [{ faces: 20, results: [{ result: 3, active: true }] }] }],
          });
        },
      },
    ],
    damage: async () => ({ total: 6 }),
    critical: async () => ({ total: 12 }),
  };
}

function reactionItem(id, name, html) {
  return { id, type: "action", name, system: { actionType: { value: "reaction" }, rules: [], description: { value: html } } };
}

function npc({ id, gx, gy = 0, disposition = -1, items = [], strikes = [], agentControlled = true, hp = 30 }) {
  const flags = { agentControlled };
  return {
    id,
    name: id,
    tokenId: `${id}-token`,
    isDefeated: false,
    token: { id: `${id}-token`, x: gx * GRID, y: gy * GRID, width: 1, height: 1, disposition, move: async function (c) { Object.assign(this, c); } },
    getFlag: (_m, key) => flags[key],
    actor: {
      id: `${id}-actor`,
      uuid: `Actor.${id}`,
      type: "npc",
      items,
      attributes: { shield: null },
      system: { actions: strikes, attributes: { hp: { value: hp, max: 40 } }, movement: { speeds: { land: { value: 30 } } } },
      applyDamage: async () => {},
    },
  };
}

function makeCombat(combatants, { gridDistance = 5, round = 1 } = {}) {
  const flags = { dungeonSlot: 1 };
  const combat = {
    id: `combat${++combatSeq}`,
    round,
    turn: 0,
    started: true,
    combatants: Object.assign([...combatants], { get: (id) => combatants.find((c) => c.id === id) }),
    combatant: null,
    scene: { id: "scene1", grid: { size: GRID, distance: gridDistance }, tokens: [] },
    getFlag: (_m, key) => flags[key],
    setFlag: async (_m, key, value) => {
      flags[key] = value;
    },
    flags,
  };
  for (const c of combatants) c.parent = combat;
  game.combats.contents.push(combat);
  return combat;
}

/** A damage-roll chat message from `from` aimed at `reactor`. */
function damageMessage(from, reactor, { id = `dmg${++messageSeq}`, timestamp = Date.now() } = {}) {
  const message = {
    id,
    timestamp,
    speaker: { scene: "scene1", token: from.tokenId },
    flags: { pf2e: { context: { type: "damage-roll", target: { actor: `Actor.${reactor.actor.id}`, token: `Scene.scene1.Token.${reactor.tokenId}` } } } },
  };
  game.messages.contents.push(message);
  return message;
}

/** Applies an HP drop to `reactor` the way the hooks see it. */
function hpDrop(reactor, to, from = reactor.actor.system.attributes.hp.value) {
  reactor.actor.system.attributes.hp.value = to;
  return { changes: { system: { attributes: { hp: { value: to } } } }, options: { pf2edcHpBefore: from } };
}

const drop = (reactor, to, from) => {
  const { changes, options } = hpDrop(reactor, to, from);
  return handleReactorDamagedActorUpdate(reactor.actor, changes, options);
};

const RETALIATING = realHtml("Retaliating Strike", "Carnivorous Blob");
const VENGEFUL = realHtml("Vengeful Throw", "Sedacthy Marauder");

const blobSetup = ({ damagerAt = 1, others = [], hp = 30 } = {}) => {
  const pseudopod = strikeAction();
  const blob = npc({ id: "blob", gx: 0, disposition: 1, items: [reactionItem("blob-r", "Retaliating Strike", RETALIATING)], strikes: [pseudopod], hp });
  const damager = npc({ id: "hero", gx: damagerAt, disposition: -1 });
  const combat = makeCombat([blob, damager, ...others]);
  return { pseudopod, blob, damager, combat };
};
const targetedId = (strike) => strike.rollCalls[0].target.document.id;

describe("#1402 messageTargets is exported for the damager lookup", () => {
  it("matches a message aimed at the actor", () => {
    expect(typeof messageTargets).toBe("function");
    expect(messageTargets({ flags: { pf2e: { context: { target: { actor: "Actor.a1" } } } } }, "a1", [])).toBe(true);
    expect(messageTargets({ flags: { pf2e: { context: { target: { actor: "Actor.a2" } } } } }, "a1", [])).toBe(false);
  });
});

describe("#1402 Retaliating Strike (carnivorous blob): reactorDamaged -> pseudopod Strike", () => {
  beforeEach(() => installFoundryStubs());

  it("an adjacent damager is the target", async () => {
    const other = npc({ id: "other", gx: 0, gy: 1, disposition: -1 });
    const { pseudopod, blob, damager, combat } = blobSetup({ others: [other] });
    damageMessage(damager, blob);
    const out = await drop(blob, 20, 30);
    expect(out.emitted).toBe(true);
    expect(pseudopod.rollCalls).toHaveLength(1);
    expect(targetedId(pseudopod)).toBe("hero-token");
    expect(combat.flags.reactionUsed).toEqual({ blob: 1 });
  });

  it("#2020: a hit absorbed entirely by temp HP (hp.value unchanged, damageTaken > 0) triggers the reaction; a temp edit without damageTaken does not", async () => {
    const { pseudopod, blob, damager } = blobSetup({});
    damageMessage(damager, blob);
    const temp = { system: { attributes: { hp: { temp: 2 } } } };
    expect((await handleReactorDamagedActorUpdate(blob.actor, temp, {})).emitted).toBe(false);
    const out = await handleReactorDamagedActorUpdate(blob.actor, temp, { damageTaken: 10 });
    expect(out.emitted).toBe(true);
    expect(pseudopod.rollCalls).toHaveLength(1);
  });

  it("a far damager with another creature adjacent targets the adjacent one", async () => {
    const other = npc({ id: "other", gx: 0, gy: 1, disposition: -1 });
    const { pseudopod, blob, damager } = blobSetup({ damagerAt: 6, others: [other] });
    damageMessage(damager, blob);
    await drop(blob, 20, 30);
    expect(pseudopod.rollCalls).toHaveLength(1);
    expect(targetedId(pseudopod)).toBe("other-token");
  });

  it("with no readable source it targets any adjacent opponent", async () => {
    const { pseudopod, blob } = blobSetup({ damagerAt: 1 });
    await drop(blob, 20, 30);
    expect(pseudopod.rollCalls).toHaveLength(1);
    expect(targetedId(pseudopod)).toBe("hero-token");
  });

  it("with no adjacent creature it does not run and spends no reaction", async () => {
    const { pseudopod, blob, damager, combat } = blobSetup({ damagerAt: 6 });
    damageMessage(damager, blob);
    const out = await drop(blob, 20, 30);
    expect(out.emitted).toBe(false);
    expect(pseudopod.rollCalls).toHaveLength(0);
    expect(combat.flags.reactionUsed).toBeUndefined();
  });

  it("a damaging ally is not a target: an adjacent opponent is struck instead", async () => {
    const ally = npc({ id: "ally", gx: 0, gy: 1, disposition: 1 });
    const { pseudopod, blob, combat } = blobSetup({ damagerAt: 1, others: [ally] });
    combat.combatants.push(ally);
    damageMessage(ally, blob);
    await drop(blob, 20, 30);
    expect(targetedId(pseudopod)).toBe("hero-token");
  });

  it("HP unchanged or increased: nothing", async () => {
    const { pseudopod, blob } = blobSetup();
    expect((await drop(blob, 30, 30)).emitted).toBe(false);
    expect((await drop(blob, 35, 30)).emitted).toBe(false);
    expect(pseudopod.rollCalls).toHaveLength(0);
  });

  it("a creature dropped to 0 HP does not react", async () => {
    const { pseudopod, blob } = blobSetup();
    await drop(blob, 0, 30);
    expect(pseudopod.rollCalls).toHaveLength(0);
  });

  it("a change with no HP value is ignored", async () => {
    const { pseudopod, blob } = blobSetup();
    const out = await handleReactorDamagedActorUpdate(blob.actor, { name: "x" }, {});
    expect(out.emitted).toBe(false);
    expect(pseudopod.rollCalls).toHaveLength(0);
  });

  it("a non-GM client does nothing", async () => {
    installFoundryStubs({ gm: false });
    const { pseudopod, blob } = blobSetup();
    const out = await drop(blob, 20, 30);
    expect(out.emitted).toBe(false);
    expect(pseudopod.rollCalls).toHaveLength(0);
  });

  it("a spent reaction does nothing", async () => {
    const { pseudopod, blob, combat } = blobSetup();
    combat.flags.reactionUsed = { blob: 1 };
    await drop(blob, 20, 30);
    expect(pseudopod.rollCalls).toHaveLength(0);
  });

  it("a player-controlled or non-combatant actor does nothing and never throws", async () => {
    const { pseudopod, blob } = blobSetup();
    expect((await handleReactorDamagedActorUpdate({ id: "stranger", system: { attributes: { hp: { value: 1 } } } }, { system: { attributes: { hp: { value: 1 } } } }, { pf2edcHpBefore: 9 })).emitted).toBe(false);
    expect((await handleReactorDamagedActorUpdate(null, null, null)).emitted).toBe(false);
    blob.getFlag = () => false;
    await drop(blob, 20, 30);
    expect(pseudopod.rollCalls).toHaveLength(0);
  });

  it("a second delivery of the same update runs once", async () => {
    const { pseudopod, blob, damager, combat } = blobSetup();
    damageMessage(damager, blob);
    const first = await drop(blob, 20, 30);
    combat.flags.reactionUsed = undefined; // even with the reaction free again
    const second = await handleReactorDamagedActorUpdate(blob.actor, { system: { attributes: { hp: { value: 20 } } } }, { pf2edcHpBefore: 30 });
    expect(first.emitted).toBe(true);
    expect(second.emitted).toBe(false);
    expect(second.reason).toBe("duplicate");
    expect(pseudopod.rollCalls).toHaveLength(1);
  });

  it("a damage message is consumed: the next drop has no source and falls back to any adjacent creature", async () => {
    const other = npc({ id: "other", gx: 0, gy: 1, disposition: -1 });
    const { pseudopod, blob, damager, combat } = blobSetup({ damagerAt: 6, others: [other] });
    damageMessage(damager, blob);
    await drop(blob, 20, 30); // damager far -> adjacent "other"
    combat.flags.reactionUsed = undefined;
    other.token.x = 5 * GRID; // other moves away, damager comes adjacent
    damager.token.x = 1 * GRID;
    await drop(blob, 10, 20);
    expect(pseudopod.rollCalls).toHaveLength(2);
    // the old message must not be reused as the source; the adjacent damager is simply "any adjacent"
    expect(targetedId({ rollCalls: [pseudopod.rollCalls[1]] })).toBe("hero-token");
  });

  it("a stale damage message (older than the hint window) is not a source", async () => {
    const other = npc({ id: "other", gx: 0, gy: 1, disposition: -1 });
    const { pseudopod, blob, damager } = blobSetup({ damagerAt: 1, others: [other] });
    damageMessage(damager, blob, { timestamp: Date.now() - 60_000 });
    const opts = collectDamagedOptions(blob.parent, blob, null);
    expect(opts).toHaveLength(1);
    await drop(blob, 20, 30);
    expect(pseudopod.rollCalls).toHaveLength(1);
  });
});

describe("#1402 Vengeful Throw (sedacthy marauder): a ranged spear Strike at a damager 20 ft or further", () => {
  beforeEach(() => installFoundryStubs());
  const setup = (squares, { gridDistance = 5 } = {}) => {
    const melee = strikeAction({ slug: "spear", label: "Spear" });
    const thrown = strikeAction({ slug: "spear", label: "Spear", ranged: true, increment: 20 });
    const marauder = npc({ id: "marauder", gx: 0, disposition: 1, items: [reactionItem("m-r", "Vengeful Throw", VENGEFUL)], strikes: [melee, thrown] });
    const damager = npc({ id: "hero", gx: squares, disposition: -1 });
    const combat = makeCombat([marauder, damager], { gridDistance });
    return { melee, thrown, marauder, damager, combat };
  };

  it("at exactly 20 ft it throws the spear (the thrown Strike, not the melee Spear)", async () => {
    const { melee, thrown, marauder, damager, combat } = setup(4);
    damageMessage(damager, marauder);
    const out = await drop(marauder, 20, 30);
    expect(out.emitted).toBe(true);
    expect(thrown.rollCalls).toHaveLength(1);
    expect(melee.rollCalls).toHaveLength(0);
    expect(targetedId(thrown)).toBe("hero-token");
    expect(combat.flags.reactionUsed).toEqual({ marauder: 1 });
  });

  it("at 15 ft it does not run", async () => {
    const { thrown, marauder, damager, combat } = setup(3);
    damageMessage(damager, marauder);
    await drop(marauder, 20, 30);
    expect(thrown.rollCalls).toHaveLength(0);
    expect(combat.flags.reactionUsed).toBeUndefined();
  });

  it("20 ft is offered and 19 ft is not (1 ft squares)", () => {
    for (const [squares, offered] of [[20, 1], [19, 0]]) {
      installFoundryStubs();
      const { marauder, damager, combat } = setup(squares, { gridDistance: 1 });
      expect(collectDamagedOptions(combat, marauder, damager), `${squares} ft`).toHaveLength(offered);
    }
  });

  it("with no readable source it does not run (and never falls back to the adjacent creature)", async () => {
    const { thrown, melee, marauder, combat } = setup(1);
    const out = await drop(marauder, 20, 30);
    expect(out.emitted).toBe(false);
    expect(thrown.rollCalls).toHaveLength(0);
    expect(melee.rollCalls).toHaveLength(0);
    expect(combat.flags.reactionUsed).toBeUndefined();
  });

  // #3154 (refs #3135): an unlinked damager's damage roll (or a base-actor roll from a script) carries speaker.actor and no speaker.token.
  it.each([[{ scene: "scene1", token: null }], [{}]])("a damage message from an unlinked damager (speaker %j) is still the source", async (extra) => {
    const { thrown, marauder, damager, combat } = setup(4);
    const m = damageMessage(damager, marauder);
    m.speaker = { ...extra, actor: damager.actor.id, alias: "hero" };
    const out = await drop(marauder, 20, 30);
    expect(out.emitted).toBe(true);
    expect(targetedId(thrown)).toBe("hero-token");
    expect(combat.flags.reactionUsed).toEqual({ marauder: 1 });
  });
  it("the unlinked damager's message is consumed with its attack: the next drop has no source", async () => {
    const { thrown, marauder, damager } = setup(4);
    const atk = damageMessage(damager, marauder);
    const dmg = damageMessage(damager, marauder);
    for (const m of [atk, dmg]) m.speaker = { scene: "scene1", actor: damager.actor.id, token: null };
    await drop(marauder, 20, 30);
    expect(thrown.rollCalls).toHaveLength(1);
    marauder.parent.flags.reactionUsed = undefined;
    const out = await drop(marauder, 10, 20);
    expect(out.emitted).toBe(false);
    expect(thrown.rollCalls).toHaveLength(1);
  });
  it("consuming one unlinked damager's message leaves another unlinked damager's message unused", async () => {
    const { thrown, marauder, damager } = setup(4);
    const second = npc({ id: "hero2", gx: 5, disposition: -1 });
    marauder.parent.combatants.push(second);
    const older = damageMessage(damager, marauder);
    const newer = damageMessage(second, marauder);
    older.speaker = { scene: "scene1", actor: damager.actor.id, token: null };
    newer.speaker = { scene: "scene1", actor: second.actor.id, token: null };
    await drop(marauder, 20, 30); // newest message: hero2
    expect(targetedId(thrown)).toBe("hero2-token");
    marauder.parent.flags.reactionUsed = undefined;
    const out = await drop(marauder, 10, 20); // hero's older message is still unused
    expect(out.emitted).toBe(true);
    expect(targetedId({ rollCalls: [thrown.rollCalls[1]] })).toBe("hero-token");
  });
  it.each([
    ["an unknown token", (d) => ({ scene: "scene1", actor: d.actor.id, token: "elsewhere" }), false],
    ["two combatants of the actor and no token", (d) => ({ scene: "scene1", actor: d.actor.id }), true],
    ["no actor", () => ({ scene: "scene1", actor: null, token: null }), false],
  ])("no source when the speaker has %s", async (_n, make, twinned) => {
    const { thrown, marauder, damager, combat } = setup(4);
    if (twinned) {
      const twin = npc({ id: "twin", gx: 4, gy: 3, disposition: -1 });
      twin.actor.id = damager.actor.id;
      combat.combatants.push(twin);
    }
    const m = damageMessage(damager, marauder);
    m.speaker = make(damager);
    const out = await drop(marauder, 20, 30);
    expect(out.emitted).toBe(false);
    expect(thrown.rollCalls).toHaveLength(0);
  });

  it("takes no range-increment penalty in the second increment (30 ft: +2 offsets the -2)", async () => {
    const { thrown, marauder, damager } = setup(6);
    damageMessage(damager, marauder);
    await drop(marauder, 20, 30);
    expect(thrown.rollCalls[0].modifiers).toHaveLength(1);
    expect(thrown.rollCalls[0].modifiers[0]).toMatchObject({ modifier: 2, type: "untyped" });
  });

  // #1402 live failure: the live thrown Spear is a melee-type item whose range is `{ increment: 20 }` (the
  // pack item has `range: null` and a `thrown-20` trait); the mock above used a bare number, which hid it.
  it("takes no range-increment penalty when the live item's range is { increment: 20 } (25 ft: +2)", async () => {
    const { thrown, marauder, damager } = setup(5);
    thrown.item.system.range = { increment: 20 };
    damageMessage(damager, marauder);
    await drop(marauder, 20, 30);
    expect(thrown.rollCalls[0].modifiers).toHaveLength(1);
    expect(thrown.rollCalls[0].modifiers[0]).toMatchObject({ modifier: 2, type: "untyped", label: expect.stringContaining("no range increment penalty") });
  });

  it("takes no range-increment penalty when only the thrown-20 trait names the increment (25 ft: +2)", async () => {
    const { thrown, marauder, damager } = setup(5);
    thrown.item.system.range = null;
    thrown.item.system.traits = { value: ["thrown-20"] };
    damageMessage(damager, marauder);
    await drop(marauder, 20, 30);
    expect(thrown.rollCalls[0].modifiers).toHaveLength(1);
    expect(thrown.rollCalls[0].modifiers[0]).toMatchObject({ modifier: 2, type: "untyped" });
  });

  it("a marauder with only its melee Spear (no thrown Strike) does not run", async () => {
    const { melee, marauder, damager } = setup(4);
    marauder.actor.system.actions = [melee];
    damageMessage(damager, marauder);
    const out = await drop(marauder, 20, 30);
    expect(out.emitted).toBe(false);
    expect(melee.rollCalls).toHaveLength(0);
  });
});

describe("#1402 the updateActor hook calls the emitter beside Crumble", () => {
  it("module.mjs wires handleReactorDamagedActorUpdate in the updateActor hook after handleCrumbleActorUpdate", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src).toMatch(/handleReactorDamagedActorUpdate,/);
    const crumble = src.indexOf("await handleCrumbleActorUpdate(actor, changes, options);");
    const damaged = src.indexOf("await handleReactorDamagedActorUpdate(actor, changes, options);");
    expect(crumble).toBeGreaterThan(0);
    expect(damaged).toBeGreaterThan(crumble);
  });
});
