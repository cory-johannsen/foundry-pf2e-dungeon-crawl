import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  ART_MODULE_ID,
  OLD_ART_PREFIX,
  ART_PREFIX,
  isArtModuleActive,
  creatureArtUrl,
  warnArtModuleMissing,
  resetArtModuleWarning,
} from "../scripts/art-module.mjs";
import { creatureArtPath } from "../scripts/creature-art.mjs";

const gameWith = (active) => ({
  modules: { get: (id) => (id === ART_MODULE_ID && active !== undefined ? { active } : undefined) },
  i18n: { format: (k, d) => `${k}:${d.id}`, localize: (k) => k },
});

describe("art module constants (#1992)", () => {
  it("names the art module and its prefixes", () => {
    expect(ART_MODULE_ID).toBe("pf2e-dungeon-crawl-art");
    expect(OLD_ART_PREFIX).toBe("modules/pf2e-dungeon-crawl/assets/creature-art/");
    expect(ART_PREFIX).toBe("modules/pf2e-dungeon-crawl-art/assets/creature-art/");
  });
  it("creatureArtPath returns the full art-module path", () => {
    expect(creatureArtPath("shared/x.webp")).toBe(`${ART_PREFIX}shared/x.webp`);
  });
});

describe("isArtModuleActive", () => {
  it("is true only when the module exists and is active", () => {
    expect(isArtModuleActive(gameWith(true))).toBe(true);
    expect(isArtModuleActive(gameWith(false))).toBe(false);
    expect(isArtModuleActive(gameWith(undefined))).toBe(false);
    expect(isArtModuleActive(undefined)).toBe(false);
  });
});

describe("creatureArtUrl", () => {
  let ui;
  beforeEach(() => {
    resetArtModuleWarning();
    ui = { notifications: { warn: vi.fn() } };
    globalThis.ui = ui;
  });
  it("returns the path when active and does not warn", () => {
    expect(creatureArtUrl("shared/x.webp", gameWith(true))).toBe(`${ART_PREFIX}shared/x.webp`);
    expect(ui.notifications.warn).not.toHaveBeenCalled();
  });
  it("returns null and warns exactly once when inactive", () => {
    const g = gameWith(false);
    expect(creatureArtUrl("a.webp", g)).toBeNull();
    expect(creatureArtUrl("b.webp", g)).toBeNull();
    expect(creatureArtUrl("c.webp", gameWith(undefined))).toBeNull();
    expect(ui.notifications.warn).toHaveBeenCalledTimes(1);
  });
  it("warnArtModuleMissing names the module", () => {
    warnArtModuleMissing(gameWith(false), ui);
    expect(ui.notifications.warn.mock.calls[0][0]).toContain(ART_MODULE_ID);
  });
});
