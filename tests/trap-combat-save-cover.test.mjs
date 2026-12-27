import { describe, it, expect, vi, beforeEach } from "vitest";
import { triggerTrap, setTrapSaveCover } from "../scripts/trap-combat.mjs";

// #1452: an area trap's Reflex save is an area-effect save, so the roll carries
// the `area-effect` option (effect-cover.json's reflex FlatModifier predicate)
// and goes through the registered cover wrapper (dungeon-combat's
// withSaveCover, injected because trap-combat cannot import it). A
// single-triggerer trap (no area) and a non-Reflex save are untouched.
const AREA_DESC = `<p><strong>Effect</strong> Steam erupts, dealing @Damage[3d6[fire]] (@Check[reflex|dc:24|basic]) to all creatures within 15 feet.</p>`;
const SINGLE_DESC = `<p><strong>Effect</strong> The trap deals @Damage[3d12[electricity]] damage to the triggering creature (@Check[reflex|dc:22|basic] save).</p>`;
const WILL_AREA_DESC = `<p><strong>Effect</strong> Each creature within 15 feet must succeed at a @Check[will|dc:23|basic] save; it deals @Damage[3d6[mental]].</p>`;

const actor = (id) => ({
  id, name: id,
  saves: { reflex: { roll: vi.fn(async () => ({ degreeOfSuccess: 2 })) }, will: { roll: vi.fn(async () => ({ degreeOfSuccess: 2 })) } },
  applyDamage: vi.fn(async () => {}),
});
const tokenDoc = (a, gx, id = `tok-${a.id}`) => ({ id, actor: a, x: gx * 100, y: 0, width: 1, height: 1, object: { id: `obj-${id}` } });
const hazard = (desc) => ({
  id: "h", name: "Trap", system: { actions: [] }, getFlag: () => undefined, setFlag: vi.fn(),
  items: [{ type: "action", name: "Steam", system: { description: { value: desc } } }],
});

beforeEach(() => {
  globalThis.game = { user: { update: vi.fn(async () => {}), flags: {} }, messages: { contents: [] }, i18n: { format: (k) => k } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: vi.fn(() => []), getSpeaker: vi.fn(() => ({})) };
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1 } };
  class DamageRoll { constructor(f) { this.formula = f; this.total = 5; this.toMessage = vi.fn(async () => {}); } async evaluate() { return this; } alter() { return this; } }
  globalThis.CONFIG = { Dice: { rolls: [DamageRoll] } };
  setTrapSaveCover(null);
});

const scene = (toks) => ({ grid: { size: 100, distance: 5 }, tokens: toks, walls: { contents: [] } });

describe("triggerTrap area Reflex save cover (#1452)", () => {
  it("area reflex: roll carries area-effect and runs inside the cover wrapper with the hazard origin", async () => {
    const a = actor("a");
    const hz = tokenDoc({ id: "hz" }, 0, "hz");
    const at = tokenDoc(a, 1);
    const wrapper = vi.fn(async (_ctx, roll) => roll());
    setTrapSaveCover(wrapper);
    await triggerTrap(hazard(AREA_DESC), { actor: a, token: {} }, { hazardToken: hz, scene: scene([hz, at]) });
    expect(wrapper).toHaveBeenCalledOnce();
    const ctx = wrapper.mock.calls[0][0];
    expect(ctx.hazardToken).toBe(hz);
    expect(ctx.target.actor).toBe(a);
    expect(a.saves.reflex.roll.mock.calls[0][0].extraRollOptions).toContain("area-effect");
  });
  it("single-triggerer trap: no wrapper, no area-effect", async () => {
    const a = actor("a");
    const hz = tokenDoc({ id: "hz" }, 0, "hz");
    const wrapper = vi.fn(async (_ctx, roll) => roll());
    setTrapSaveCover(wrapper);
    await triggerTrap(hazard(SINGLE_DESC), { actor: a, token: {} }, { hazardToken: hz, scene: scene([hz, tokenDoc(a, 0)]) });
    expect(wrapper).not.toHaveBeenCalled();
    expect(a.saves.reflex.roll.mock.calls[0][0].extraRollOptions).not.toContain("area-effect");
  });
  it("area non-reflex save (#4005): carries area-effect like the inline link would, but gets no cover (cover is Reflex-only)", async () => {
    const a = actor("a");
    const hz = tokenDoc({ id: "hz" }, 0, "hz");
    const wrapper = vi.fn(async (_ctx, roll) => roll());
    setTrapSaveCover(wrapper);
    await triggerTrap(hazard(WILL_AREA_DESC), { actor: a, token: {} }, { hazardToken: hz, scene: scene([hz, tokenDoc(a, 1)]) });
    expect(wrapper).not.toHaveBeenCalled();
    expect(a.saves.will.roll.mock.calls[0][0].extraRollOptions).toContain("area-effect");
  });
  it("no wrapper registered: still rolls (with area-effect)", async () => {
    const a = actor("a");
    const hz = tokenDoc({ id: "hz" }, 0, "hz");
    await triggerTrap(hazard(AREA_DESC), { actor: a, token: {} }, { hazardToken: hz, scene: scene([hz, tokenDoc(a, 1)]) });
    expect(a.saves.reflex.roll).toHaveBeenCalledOnce();
  });
});
