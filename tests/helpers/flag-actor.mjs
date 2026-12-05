// A stub actor whose `sustaining` flag store `update` writes (including the
// `-=slug` delete path), for #1102's tests.
const MODULE_ID = 'pf2e-dungeon-crawl';

export function flagActor(initial = {}, extra = {}) {
  const store = { ...initial };
  return {
    store,
    ...extra,
    getFlag: (scope, key) => (scope === MODULE_ID ? store[key] : undefined),
    update: async (data) => {
      for (const [path, value] of Object.entries(data)) {
        const m = new RegExp(`^flags\\.${MODULE_ID}\\.sustaining\\.(-=)?(.+)$`).exec(path);
        if (!m) continue;
        store.sustaining ??= {};
        if (m[1]) delete store.sustaining[m[2]];
        else store.sustaining[m[2]] = structuredClone(value);
      }
    },
  };
}
