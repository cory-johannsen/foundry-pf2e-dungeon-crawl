import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";

vi.mock("../scripts/dungeon-combat.mjs", () => ({
  isExcludedFromAutoPlay: () => true, isModuleCombat: () => true, partyActorIds: () => new Set(), isActiveGmClient: () => true,
}));
const { createRestrictionHandlers, readEnforcementMode } = await import("../scripts/action-restriction-install.mjs");

const shapes = JSON.parse(readFileSync(new URL("./fixtures/chat-message-shapes.json", import.meta.url), "utf8"));
const speaker = { scene: "s1", token: "t1", actor: "a1" };
const msg = (name, extra = {}) => ({ ...shapes[name], speaker, ...extra });
const flush = () => new Promise((r) => setTimeout(r, 0));

function world({ ai = false, ownTurn = true, restriction = {}, inCombat = true, excluded = true, throwOn, enforcementMode } = {}) {
  const effect = { id: "e1", update: vi.fn(async () => {}) };
  const actor = { id: "a1", name: "Valeros", itemTypes: { effect: [effect] }, deleteEmbeddedDocuments: vi.fn(async () => {}), testUserPermission: (u) => u.id === "p1" };
  const combatant = { id: "c1", tokenId: "t1", name: "Valeros", isDefeated: false, actor };
  const combat = { scene: { id: "s1" }, started: true, combatants: { find: (f) => [combatant].find(f) }, combatant: ownTurn ? combatant : { id: "other" } };
  const created = [];
  const ChatMessage = { create: vi.fn(async (d) => created.push(d)), getWhisperRecipients: () => [{ id: "gm1" }] };
  const state = { restriction: { effectId: "e1", save: "fortitude", dc: 20, abilityName: "Drown", restricts: ["action"], allowOnce: null, ...restriction } };
  const game = {
    user: { id: "p1", isGM: false }, combats: { contents: inCombat ? [combat] : [] },
    users: { filter: (f) => [{ id: "p1", isGM: false }, { id: "gm1", isGM: true }].filter(f) }, actors: { get: () => actor },
  };
  const deps = {
    game, ChatMessage, log: { error: vi.fn() },
    restrictionFor: () => { if (throwOn) throw new Error("boom"); return ai ? null : state.restriction; },
    isModuleCombat: () => true, isExcludedFromAutoPlay: () => excluded, partyActorIds: () => new Set(), isActiveGmClient: () => true,
    ...(enforcementMode ? { enforcementMode } : {}),
  };
  return { h: createRestrictionHandlers(deps), deps, effect, actor, created, ChatMessage };
}

describe("onPreCreate", () => {
  it("blocks a restricted human's Strike on their turn and posts both whispers", async () => {
    const w = world();
    expect(w.h.onPreCreate(msg("strike"))).toBe(false);
    await flush();
    expect(w.created).toHaveLength(3);
    expect(w.created[0].whisper).toEqual(["p1"]);
    expect(w.created[1].whisper).toEqual(["gm1"]);
    expect(w.created[1].content).toContain("Allow once");
  });
  it("allows damage, plain skill, initiative and no-roll messages", () => {
    const w = world();
    for (const n of ["damage", "plainSkill", "initiative", "noRoll", "flatCheck", "unknown"]) expect(w.h.onPreCreate(msg(n))).toBeUndefined();
  });
  it("allows the escape save", () => expect(world().h.onPreCreate(msg("fortitudeSave"))).toBeUndefined());
  it("ignores AI/non-restricted, excluded=false, non-combat, and others' turns", () => {
    expect(world({ ai: true }).h.onPreCreate(msg("strike"))).toBeUndefined();
    expect(world({ excluded: false }).h.onPreCreate(msg("strike"))).toBeUndefined();
    expect(world({ inCombat: false }).h.onPreCreate(msg("strike"))).toBeUndefined();
    expect(world({ ownTurn: false }).h.onPreCreate(msg("strike"))).toBeUndefined();
  });
  it("allows on an exception", () => {
    const w = world({ throwOn: true });
    expect(w.h.onPreCreate(msg("strike"))).toBeUndefined();
    expect(w.deps.log.error).toHaveBeenCalled();
  });
  it("allowOnce lets exactly one through, consuming it, and the next re-prompts", async () => {
    const w = world({ restriction: { allowOnce: { kind: "action" } } });
    expect(w.h.onPreCreate(msg("strike"))).toBeUndefined();
    expect(w.effect.update).toHaveBeenCalledWith({ "flags.pf2e-dungeon-crawl.saveOutcome.allowOnce": null });
    const w2 = world();
    expect(w2.h.onPreCreate(msg("strike"))).toBe(false);
  });
});

// #1198: strict (block) vs advisory (warn) enforcement.
describe("readEnforcementMode", () => {
  it("is warn only for the exact string warn", () => {
    expect(readEnforcementMode("warn")).toBe("warn");
    for (const v of ["block", "WARN", "", undefined, null, 1, {}, true]) expect(readEnforcementMode(v)).toBe("block");
  });
});

describe("onPreCreate enforcement mode (#1198)", () => {
  it("advisory: a disallowed Strike is allowed and posts exactly two button-less whispers", async () => {
    const w = world({ enforcementMode: () => "warn" });
    expect(w.h.onPreCreate(msg("strike"))).toBeUndefined();
    await flush();
    expect(w.created).toHaveLength(2);
    expect(w.created[0].whisper).toEqual(["p1"]);
    expect(w.created[0].content).toContain("advisory");
    expect(w.created[0].content).toContain("Drown");
    expect(w.created[1].whisper).toEqual(["gm1"]);
    expect(w.created[1].content).toContain("Valeros");
    expect(w.created[1].content).toContain("Drown");
    expect(w.created[1].content).toContain("advisory");
    expect(w.created[1].flags["pf2e-dungeon-crawl"].restrictionLog).toMatchObject({ kind: "advisory", actorId: "a1", ability: "Drown" });
    for (const c of w.created) {
      expect(c.content).not.toContain("data-restrict-allow");
      expect(c.content).not.toContain("Allow once");
      expect(c.content).not.toContain("pf2edc-restrict-override");
    }
  });
  it('advisory: the GM whisper is a restrictionLog line of kind "advisory" with the actor, action and ability, and no buttons', async () => {
    const w = world({ enforcementMode: () => "warn" });
    w.h.onPreCreate(msg("strike"));
    await flush();
    const l = logs(w);
    expect(l).toHaveLength(1);
    expect(l[0].flags["pf2e-dungeon-crawl"].restrictionLog.kind).toBe("advisory");
    for (const t of ["Valeros", "Drown"]) expect(l[0].content).toContain(t);
    expect(l[0].content).not.toContain("<button");
  });
  it("strict (explicit block) is unchanged", async () => {
    const w = world({ enforcementMode: () => "block" });
    expect(w.h.onPreCreate(msg("strike"))).toBe(false);
    await flush();
    expect(w.created).toHaveLength(3);
    expect(w.created[1].content).toContain("Allow once");
  });
  it("an absent enforcementMode dep is strict", () => {
    expect(world().h.onPreCreate(msg("strike"))).toBe(false);
  });
  it("a throwing enforcementMode dep is strict", () => {
    const w = world({ enforcementMode: () => { throw new Error("no setting"); } });
    expect(w.h.onPreCreate(msg("strike"))).toBe(false);
  });
  it("advisory: allowed rolls post nothing in either mode", async () => {
    for (const mode of ["warn", "block"]) {
      const w = world({ enforcementMode: () => mode });
      for (const n of ["damage", "plainSkill", "initiative", "noRoll", "fortitudeSave"]) expect(w.h.onPreCreate(msg(n))).toBeUndefined();
      await flush();
      expect(w.created).toHaveLength(0);
    }
  });
  it("advisory: a failing ChatMessage.create is logged and the roll is still allowed", async () => {
    const w = world({ enforcementMode: () => "warn" });
    w.ChatMessage.create.mockRejectedValue(new Error("nope"));
    expect(w.h.onPreCreate(msg("strike"))).toBeUndefined();
    await flush();
    expect(w.deps.log.error).toHaveBeenCalled();
  });
  it("advisory: the escape save success still clears the restriction", async () => {
    const w = world({ enforcementMode: () => "warn" });
    await w.h.onCreate(msg("fortitudeSave", { flags: { pf2e: { context: { ...shapes.fortitudeSave.flags.pf2e.context, outcome: "success" } } } }));
    expect(w.actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["e1"]);
  });
  it("the mode is read live: flipping mid-turn changes the next roll", () => {
    let mode = "warn";
    const w = world({ enforcementMode: () => mode });
    expect(w.h.onPreCreate(msg("strike"))).toBeUndefined();
    mode = "block";
    expect(w.h.onPreCreate(msg("strike"))).toBe(false);
  });
});

describe("onCreate (escape save)", () => {
  const save = (outcome) => msg("fortitudeSave", { flags: { pf2e: { context: { ...shapes.fortitudeSave.flags.pf2e.context, outcome } } } });
  it("a success deletes the marker and tells the player", async () => {
    const w = world();
    await w.h.onCreate(save("success"));
    expect(w.actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["e1"]);
    expect(w.created[0].whisper).toEqual(["p1"]);
  });
  it("a failure keeps the restriction", async () => {
    const w = world();
    await w.h.onCreate(save("failure"));
    expect(w.actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("a different save does not clear it", async () => {
    const w = world();
    await w.h.onCreate(msg("reflexSave", { flags: { pf2e: { context: { ...shapes.reflexSave.flags.pf2e.context, outcome: "success" } } } }));
    expect(w.actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
});

// #1199: GM log of restriction-gate decisions.
const logs = (w) => w.created.filter((c) => c.flags?.["pf2e-dungeon-crawl"]?.restrictionLog);
describe("restriction log (#1199)", () => {
  it("blocked: a block posts the player whisper, the GM card and exactly one GM log line", async () => {
    const w = world();
    expect(w.h.onPreCreate(msg("strike"))).toBe(false);
    await flush();
    expect(w.created).toHaveLength(3);
    const l = logs(w);
    expect(l).toHaveLength(1);
    expect(l[0].whisper).toEqual(["gm1"]);
    expect(l[0].flags["pf2e-dungeon-crawl"].restrictionLog).toMatchObject({ kind: "blocked", actorId: "a1", ability: "Drown" });
    expect(l[0].content).toContain("Valeros");
    expect(l[0].content).toContain("blocked");
  });
  it("spent: an allowOnce roll goes through and logs one went-through line", async () => {
    const w = world({ restriction: { allowOnce: { kind: "action" } } });
    expect(w.h.onPreCreate(msg("strike"))).toBeUndefined();
    await flush();
    expect(w.created).toHaveLength(1);
    expect(logs(w)[0].flags["pf2e-dungeon-crawl"].restrictionLog.kind).toBe("spent");
    expect(logs(w)[0].content).toContain("went through");
    expect(logs(w)[0].whisper).toEqual(["gm1"]);
  });
  it("after the override is spent the next disallowed roll logs blocked", async () => {
    const w = world();
    expect(w.h.onPreCreate(msg("strike"))).toBe(false);
    await flush();
    expect(logs(w)[0].flags["pf2e-dungeon-crawl"].restrictionLog.kind).toBe("blocked");
    expect(logs(w)[0].content).not.toContain("went through");
  });
  it("names and labels are escaped", async () => {
    globalThis.foundry = { utils: { escapeHTML: (v) => v.replace(/</g, "&lt;").replace(/>/g, "&gt;") } };
    const w = world();
    try {
    w.h.postRestrictionLog("blocked", { actorId: "a1", actorName: "<b>Val</b>", ability: "<i>X</i>", label: "<u>L</u>" });
    await flush();
    const l = logs(w).at(-1);
    expect(l.content).toContain("&lt;b&gt;");
    expect(l.content).not.toContain("<b>");
    expect(l.content).not.toContain("<i>");
    expect(l.content).not.toContain("<u>");
    } finally { delete globalThis.foundry; }
  });
  it("a rejecting ChatMessage.create still returns the same decision", async () => {
    const w = world();
    w.ChatMessage.create.mockRejectedValue(new Error("nope"));
    expect(w.h.onPreCreate(msg("strike"))).toBe(false);
    await flush();
    expect(w.deps.log.error).toHaveBeenCalled();
    const w2 = world({ restriction: { allowOnce: { kind: "action" } } });
    w2.ChatMessage.create.mockRejectedValue(new Error("nope"));
    expect(w2.h.onPreCreate(msg("strike"))).toBeUndefined();
    await flush();
    expect(w2.deps.log.error).toHaveBeenCalled();
  });
  it("a throwing gmIds does not change the decision or throw", async () => {
    const w = world({ restriction: { allowOnce: { kind: "action" } } });
    w.ChatMessage.getWhisperRecipients = () => { throw new Error("no gms"); };
    expect(w.h.onPreCreate(msg("strike"))).toBeUndefined();
    await flush();
    expect(w.deps.log.error).toHaveBeenCalled();
  });
  it("no log for an unrestricted roll, an AI actor, or a non-disallowed roll", async () => {
    const w = world();
    w.h.onPreCreate(msg("damage"));
    const ai = world({ ai: true });
    ai.h.onPreCreate(msg("strike"));
    const nc = world({ inCombat: false });
    nc.h.onPreCreate(msg("strike"));
    await flush();
    for (const x of [w, ai, nc]) expect(x.created).toHaveLength(0);
  });
});

describe("override card buttons (#1199)", () => {
  function card(w) {
    const handlers = {};
    const mkBtn = (key) => ({ disabled: false, addEventListener: (_e, cb) => { handlers[key] = cb; } });
    const allow = mkBtn("allow");
    const keep = mkBtn("keep");
    const root = {
      dataset: { actorId: "a1", effectId: "e1", kind: "strike", ability: "Drown", label: "Strike", actorName: "Valeros" },
      querySelector: (sel) => (sel === "[data-restrict-allow]" ? allow : sel === "[data-restrict-keep]" ? keep : null),
      querySelectorAll: () => [allow, keep],
    };
    w.deps.game.user = { id: "gm1", name: "Gamma", isGM: true };
    w.h.bindOverrideCard({}, { querySelector: (sel) => (sel === ".pf2edc-restrict-override" ? root : null) });
    return { handlers, allow, keep };
  }
  it("allow once click logs one granted line", async () => {
    const w = world();
    const c = card(w);
    await c.handlers.allow();
    await flush();
    expect(w.effect.update).toHaveBeenCalledWith({ "flags.pf2e-dungeon-crawl.saveOutcome.allowOnce": { kind: "strike" } });
    const l = logs(w);
    expect(l).toHaveLength(1);
    expect(l[0].flags["pf2e-dungeon-crawl"].restrictionLog.kind).toBe("granted");
    for (const t of ["Gamma", "strike", "Valeros"]) expect(l[0].content).toContain(t);
    expect(c.allow.disabled).toBe(true);
  });
  it("keep blocked click logs one kept line", async () => {
    const w = world();
    const c = card(w);
    await c.handlers.keep();
    await flush();
    const l = logs(w);
    expect(l).toHaveLength(1);
    expect(l[0].flags["pf2e-dungeon-crawl"].restrictionLog.kind).toBe("kept");
    expect(l[0].content).toContain("Gamma");
    expect(l[0].content).toContain("Valeros");
    expect(l[0].content).toContain("Strike");
  });
  it("a second click on the same button logs nothing more", async () => {
    const w = world();
    const c = card(w);
    await Promise.all([c.handlers.allow(), c.handlers.allow()]);
    await c.handlers.keep();
    await flush();
    expect(logs(w)).toHaveLength(1);
    expect(w.effect.update).toHaveBeenCalledTimes(1);
  });
  it("a failing post leaves the buttons disabled and the update done", async () => {
    const w = world();
    w.ChatMessage.create.mockRejectedValue(new Error("nope"));
    const c = card(w);
    await c.handlers.allow();
    await flush();
    expect(w.effect.update).toHaveBeenCalled();
    expect(c.allow.disabled).toBe(true);
    expect(c.keep.disabled).toBe(true);
    expect(w.deps.log.error).toHaveBeenCalled();
  });
  it("the override card carries data-ability, data-label and data-actor-name, escaped", async () => {
    globalThis.foundry = { utils: { escapeHTML: (v) => v.replace(/</g, "&lt;").replace(/>/g, "&gt;") } };
    try {
      const w = world({ restriction: { abilityName: "<i>Drown</i>" } });
      w.h.onPreCreate(msg("strike"));
      await flush();
      const html = w.created[1].content;
      expect(html).toContain('data-ability="&lt;i&gt;Drown&lt;/i&gt;"');
      expect(html).toContain("data-label=");
      expect(html).toContain('data-actor-name="Valeros"');
    } finally { delete globalThis.foundry; }
  });
});
