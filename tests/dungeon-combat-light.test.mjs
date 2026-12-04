import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { getPendingAgentTurn, applyAgentDecision, rollAndApplyStrike } from "../scripts/dungeon-combat.mjs";
import { flatCheckDcFor } from "../scripts/light-model.mjs";

// #1424: light / darkness feed the module's OWN actions: AI targeting, the
// DC 5 / DC 11 flat checks on module-run Strikes, and light facts on
// movement candidates. Players' own rolls are never intercepted.

const G = 100;
let flatTotal;
let rollCtor;
let evalImpl;

beforeEach(() => {
  globalThis.CONST = {
    WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 },
    WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 },
    WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 },
  };
  globalThis.foundry = { utils: {} };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.game = {
    user: { isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} },
    i18n: { format: (k, d) => `${k} ${JSON.stringify(d ?? {})}`, localize: (k) => k },
    messages: { contents: [] },
    combats: { contents: [], has: () => false },
    modules: { get: () => ({ version: "0" }) },
    settings: { get: vi.fn(() => true) },
  };
  flatTotal = 20;
  rollCtor = vi.fn();
  evalImpl = null;
  globalThis.Roll = class {
    constructor(formula) {
      rollCtor(formula);
      this.formula = formula;
    }
    async evaluate() {
      if (evalImpl) return evalImpl();
      this.total = flatTotal;
      return this;
    }
    async toMessage() {}
  };
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "debug").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

function claw() {
  return {
    type: "strike",
    ready: true,
    slug: "claw",
    label: "Claw",
    traits: [],
    variants: [{ roll: vi.fn(async () => {}) }],
    damage: vi.fn(async () => null),
    critical: vi.fn(async () => null),
    item: { slug: "claw", isRanged: false, system: {} },
  };
}

function mk(id, gx, gy, disposition, { type = "character", senses = [], strike = null } = {}) {
  const flags = { agentControlled: true };
  return {
    id,
    name: id,
    isDefeated: false,
    token: {
      x: gx * G,
      y: gy * G,
      disposition,
      width: 1,
      height: 1,
      elevation: 0,
      light: { bright: 0, dim: 0 },
      update: vi.fn(async function (c) {
        Object.assign(this, c);
      }),
      move: vi.fn(async function ({ x, y }) {
        Object.assign(this, { x, y });
      }),
      actor: null,
    },
    getFlag: (_m, k) => flags[k],
    actor: {
      type,
      conditions: [],
      items: [],
      system: {
        actions: [strike ?? claw()],
        attributes: { hp: { value: 20, max: 20 } },
        movement: { speeds: { land: { value: 30 } } },
        perception: { senses },
      },
    },
  };
}

function mkCombat(combatants, current, { darkness = 0, lights = [], detection } = {}) {
  const flags = { dungeonSlot: "slot-1", reactionUsed: {}, detection };
  for (const c of combatants) c.token.actor = c.actor;
  return {
    id: "c1",
    round: 1,
    turn: 0,
    combatant: current,
    combatants,
    flags,
    getFlag: (_m, k) => flags[k],
    setFlag: async () => {},
    scene: {
      id: "s",
      grid: { size: G, distance: 5 },
      width: 10 * G,
      height: 3 * G,
      environment: { darknessLevel: darkness },
      lights,
      tokens: [],
      walls: { contents: [] },
      regions: [],
    },
  };
}
const setting = (on) => {
  globalThis.game.settings.get = vi.fn((_m, key) => (key === "lightAffectsVisibility" ? on : undefined));
};
const notes = () => globalThis.ChatMessage.create.mock.calls.map(([m]) => m.content ?? "").join("\n");

describe("flatCheckDcFor", () => {
  it("concealed 5, hidden 11, clear none", () => {
    expect(flatCheckDcFor("concealed")).toBe(5);
    expect(flatCheckDcFor("hidden")).toBe(11);
    expect(flatCheckDcFor("clear")).toBeNull();
    expect(flatCheckDcFor(undefined)).toBeNull();
  });
});

describe("module-run Strikes roll the concealed / hidden flat check (#1424)", () => {
  // Scene darkness 0.5 is dim light: a human NPC sees the PC as concealed.
  const setup = (opts = {}) => {
    const c1 = claw();
    const me = mk("atk", 0, 0, -1, { type: "npc", strike: c1 });
    const pc = mk("pc", 1, 0, 1);
    return { c1, me, pc, combat: mkCombat([me, pc], me, opts) };
  };

  it("a failed DC 5 flat check against a concealed target misses: no Strike roll, no damage, said in chat", async () => {
    const { c1, combat } = setup({ darkness: 0.5 });
    flatTotal = 4;
    await applyAgentDecision(combat, "atk", "strike:claw:pc");
    expect(rollCtor).toHaveBeenCalledWith("1d20");
    expect(c1.variants[0].roll).not.toHaveBeenCalled();
    expect(c1.damage).not.toHaveBeenCalled();
    expect(notes()).toMatch(/DC 5/);
    expect(notes()).toMatch(/concealed/i);
  });

  it("a passed DC 5 flat check lets the Strike proceed", async () => {
    const { c1, combat } = setup({ darkness: 0.5 });
    flatTotal = 5;
    await applyAgentDecision(combat, "atk", "strike:claw:pc");
    expect(c1.variants[0].roll).toHaveBeenCalledTimes(1);
  });

  it("a hidden target needs a DC 11 flat check (10 misses, 11 hits)", async () => {
    const { c1, me, pc, combat } = setup({ darkness: 1 });
    flatTotal = 10;
    await rollAndApplyStrike(combat, me, pc);
    expect(c1.variants[0].roll).not.toHaveBeenCalled();
    expect(notes()).toMatch(/DC 11/);
    flatTotal = 11;
    await rollAndApplyStrike(combat, me, pc);
    expect(c1.variants[0].roll).toHaveBeenCalledTimes(1);
  });

  it("a clear target rolls no flat check at all", async () => {
    const { c1, me, pc, combat } = setup({ darkness: 0 });
    await rollAndApplyStrike(combat, me, pc);
    expect(rollCtor).not.toHaveBeenCalled();
    expect(c1.variants[0].roll).toHaveBeenCalledTimes(1);
  });

  it("an attacker with darkvision attacking into darkness rolls no flat check", async () => {
    const c1 = claw();
    const me = mk("atk", 0, 0, -1, { type: "npc", strike: c1, senses: [{ type: "darkvision", acuity: "precise" }] });
    const pc = mk("pc", 1, 0, 1);
    const combat = mkCombat([me, pc], me, { darkness: 1 });
    await rollAndApplyStrike(combat, me, pc);
    expect(rollCtor).not.toHaveBeenCalled();
    expect(c1.variants[0].roll).toHaveBeenCalledTimes(1);
  });

  it("a flat-check roll that errors is reported to the GM and the attack proceeds", async () => {
    const { c1, me, pc, combat } = setup({ darkness: 0.5 });
    evalImpl = () => {
      throw new Error("dice broke");
    };
    await rollAndApplyStrike(combat, me, pc);
    expect(c1.variants[0].roll).toHaveBeenCalledTimes(1);
    const gm = globalThis.ChatMessage.create.mock.calls.map(([m]) => m).find((m) => (m.whisper ?? []).includes("gm1"));
    expect(gm).toBeTruthy();
  });

  it("applies nothing with the lightAffectsVisibility setting off", async () => {
    setting(false);
    const { c1, me, pc, combat } = setup({ darkness: 1 });
    await rollAndApplyStrike(combat, me, pc);
    expect(rollCtor).not.toHaveBeenCalled();
    expect(c1.variants[0].roll).toHaveBeenCalledTimes(1);
  });
});

describe("AI targeting and the detection matrix (#1424)", () => {
  it("a target hidden to the acting NPC by darkness is dropped; a darkvision NPC keeps it", async () => {
    const human = mk("h", 0, 0, -1, { type: "npc" });
    const seer = mk("d", 0, 1, -1, { type: "npc", senses: [{ type: "darkvision", acuity: "precise" }] });
    const pc = mk("pc", 1, 0, 1);
    const combat = mkCombat([human, seer, pc], human, { darkness: 1 });
    expect((await getPendingAgentTurn(combat)).context.opponents).toEqual([]);
    combat.combatant = seer;
    expect((await getPendingAgentTurn(combat)).context.opponents.map((o) => o.id)).toEqual(["pc"]);
  });

  it("a torch next to the PC lights it, so the human NPC still targets it", async () => {
    const human = mk("h", 0, 0, -1, { type: "npc" });
    const pc = mk("pc", 1, 0, 1);
    const torch = { id: "t", x: 150, y: 50, hidden: false, config: { bright: 10, dim: 20, luminosity: 0.5, negative: false }, flags: {} };
    const combat = mkCombat([human, pc], human, { darkness: 1, lights: [torch] });
    expect((await getPendingAgentTurn(combat)).context.opponents.map((o) => o.id)).toEqual(["pc"]);
  });

  it("a concealed target stays targetable (only a flat check applies)", async () => {
    const human = mk("h", 0, 0, -1, { type: "npc" });
    const pc = mk("pc", 1, 0, 1);
    const combat = mkCombat([human, pc], human, { darkness: 0.5 });
    expect((await getPendingAgentTurn(combat)).context.opponents.map((o) => o.id)).toEqual(["pc"]);
  });

  it("with the setting off nothing is dropped", async () => {
    setting(false);
    const human = mk("h", 0, 0, -1, { type: "npc" });
    const pc = mk("pc", 1, 0, 1);
    const combat = mkCombat([human, pc], human, { darkness: 1 });
    expect((await getPendingAgentTurn(combat)).context.opponents.map((o) => o.id)).toEqual(["pc"]);
  });

  it("the matrix's own states are unchanged when the light is clear", async () => {
    const human = mk("h", 0, 0, -1, { type: "npc" });
    const sneak = mk("s", 1, 0, 1);
    const combat = mkCombat([human, sneak], human, { darkness: 0, detection: { s: { h: "undetected" } } });
    expect((await getPendingAgentTurn(combat)).context.opponents).toEqual([]);
  });
});

describe("movement candidates carry light facts (#1424)", () => {
  const stride = (turn, id) => turn.candidates.find((c) => c.id === id);

  it("carry the mover's light, each target's light and both views, with a suffix when non-trivial", async () => {
    const seer = mk("d", 0, 0, -1, { type: "npc", senses: [{ type: "darkvision", acuity: "precise" }] });
    const pc = mk("pc", 4, 0, 1);
    const combat = mkCombat([seer, pc], seer, { darkness: 1 });
    const turn = await getPendingAgentTurn(combat);
    const approach = stride(turn, "stride:approach:pc");
    expect(approach).toMatchObject({ light: "dark", magical: false, foeLight: "dark", myViewOfFoe: "clear", foeViewOfMe: "hidden" });
    expect(approach.summary).toBe("Move toward pc (you are in darkness; target is in darkness; the target sees you as hidden)");
  });

  it("carry nothing with the setting off", async () => {
    setting(false);
    const seer = mk("d", 0, 0, -1, { type: "npc", senses: [{ type: "darkvision", acuity: "precise" }] });
    const pc = mk("pc", 4, 0, 1);
    const turn = await getPendingAgentTurn(mkCombat([seer, pc], seer, { darkness: 1 }));
    const approach = stride(turn, "stride:approach:pc");
    expect(approach).not.toHaveProperty("light");
    expect(approach).not.toHaveProperty("foeLight");
    expect(approach.summary).toBe("Move toward pc");
  });

  it("a bright, clear scene keeps the facts but no suffix", async () => {
    const seer = mk("d", 0, 0, -1, { type: "npc" });
    const pc = mk("pc", 4, 0, 1);
    const turn = await getPendingAgentTurn(mkCombat([seer, pc], seer, { darkness: 0 }));
    const approach = stride(turn, "stride:approach:pc");
    expect(approach).toMatchObject({ light: "bright", foeLight: "bright", myViewOfFoe: "clear", foeViewOfMe: "clear" });
    expect(approach.summary).toBe("Move toward pc");
  });
});
