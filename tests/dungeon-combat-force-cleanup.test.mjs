import { describe, it, expect, vi, beforeEach } from "vitest";
import { clearForceDecorations } from "../scripts/dungeon-combat.mjs";

const MOD = "pf2e-dungeon-crawl";
const tok = (flags, name = "Ghoul (Undead)", extra = {}) => ({
  name,
  flags: flags ? { [MOD]: flags } : {},
  update: vi.fn(async () => {}),
  ...extra,
});
const combatOf = (tokens) => ({ combatants: tokens.map((token) => ({ token })) });

beforeEach(() => {
  globalThis.game = { user: { isGM: true }, users: { activeGM: { isSelf: true } } };
});

describe("clearForceDecorations (#1083)", () => {
  it("restores name and disables the ring when no ringBefore flag", async () => {
    const t = tok({ forceId: "u", originalName: "Ghoul" });
    await clearForceDecorations(combatOf([t]));
    const arg = t.update.mock.calls[0][0];
    expect(arg).toEqual({ name: "Ghoul", "ring.enabled": false });
    expect(arg).not.toHaveProperty("ring.colors.ring");
    expect(arg).not.toHaveProperty("texture.tint");
  });

  it("restores a prototype ring from ringBefore", async () => {
    const t = tok({ forceId: "u", originalName: "G", ringBefore: { enabled: true, ring: "#123456" } });
    await clearForceDecorations(combatOf([t]));
    expect(t.update).toHaveBeenCalledWith({ name: "G", "ring.enabled": true, "ring.colors.ring": "#123456" });
  });

  it("restores the prior ring subject scale (#1328)", async () => {
    const t = tok({ forceId: "u", originalName: "G", ringBefore: { enabled: false, ring: null, subjectScale: 1 } });
    await clearForceDecorations(combatOf([t]));
    expect(t.update).toHaveBeenCalledWith({ name: "G", "ring.enabled": false, "ring.colors.ring": null, "ring.subject.scale": 1 });
  });

  it("disables with a null color when ringBefore was empty", async () => {
    const t = tok({ forceId: "u", originalName: "G", ringBefore: {} });
    await clearForceDecorations(combatOf([t]));
    expect(t.update).toHaveBeenCalledWith({ name: "G", "ring.enabled": false, "ring.colors.ring": null });
  });

  it("also clears a legacy texture.tint", async () => {
    const t = tok({ forceId: "u", originalName: "G" }, "G", { texture: { tint: "#ff6b6b" } });
    await clearForceDecorations(combatOf([t]));
    expect(t.update).toHaveBeenCalledWith({ name: "G", "ring.enabled": false, "texture.tint": null });
  });

  it("falls back to the current name when originalName is missing", async () => {
    const t = tok({ forceId: "u" }, "Ghoul (Undead)");
    await clearForceDecorations(combatOf([t]));
    expect(t.update).toHaveBeenCalledWith({ name: "Ghoul (Undead)", "ring.enabled": false });
  });

  it("is a no-op for legacy tokens without a forceId", async () => {
    const t = tok(null);
    await clearForceDecorations(combatOf([t]));
    expect(t.update).not.toHaveBeenCalled();
  });

  it("skips tokens already deleted", async () => {
    const t = tok({ forceId: "u", originalName: "Ghoul" });
    t.id = "t1";
    const c = { ...combatOf([t, { ...tok(null), flags: undefined }]), scene: { tokens: { get: () => undefined } } };
    await clearForceDecorations(c);
    expect(t.update).not.toHaveBeenCalled();
    await clearForceDecorations({ combatants: [{ token: null }] });
  });

  it("swallows update errors and continues", async () => {
    const bad = tok({ forceId: "u", originalName: "A" });
    bad.update = vi.fn(async () => { throw new Error("boom"); });
    const good = tok({ forceId: "u", originalName: "B" });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(clearForceDecorations(combatOf([bad, good]))).resolves.toBeUndefined();
    expect(good.update).toHaveBeenCalled();
    spy.mockRestore();
  });

  it("does nothing on a non-active-GM client", async () => {
    globalThis.game.users.activeGM.isSelf = false;
    const t = tok({ forceId: "u", originalName: "Ghoul" });
    await clearForceDecorations(combatOf([t]));
    expect(t.update).not.toHaveBeenCalled();
  });
});
