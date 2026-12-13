import { vi } from "vitest";

/**
 * #2388: load a module the way Foundry does (top to bottom, once) with a recording `Hooks`, and return the
 * registrations it made at load: `[{ kind: "on" | "once" | "call", event }]`, in order. A cluster PR that moves
 * code which registers hooks asserts the same list before and after (see `tests/combat-module-load-helper.test.mjs`
 * and the extraction recipe). The previous `Hooks` is restored afterwards.
 */
export async function hooksRegisteredOnLoad(specifier) {
  const registrations = [];
  const record = (kind) => (event) => {
    registrations.push({ kind, event });
    return registrations.length;
  };
  const previous = globalThis.Hooks;
  globalThis.Hooks = { on: record("on"), once: record("once"), callAll: record("call"), call: record("call"), off: () => {} };
  try {
    vi.resetModules();
    await import(/* @vite-ignore */ specifier);
  } finally {
    if (previous === undefined) delete globalThis.Hooks;
    else globalThis.Hooks = previous;
  }
  return registrations;
}
