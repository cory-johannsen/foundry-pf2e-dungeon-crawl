// #2137: a document whose flag writes behave like Foundry's: setFlag and a dotted-key update MERGE objects recursively,
// arrays are replaced, and a `-=key: null` entry deletes that key.
const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);

/** Foundry's mergeObject with performDeletions (insertKeys/insertValues on; `-=key` deletes, missing key is a no-op). */
export function mergeInto(target, source) {
  for (const [k, v] of Object.entries(source)) {
    if (k.startsWith("-=")) { delete target[k.slice(2)]; continue; }
    if (isObj(v)) {
      if (!isObj(target[k])) target[k] = {};
      mergeInto(target[k], v);
    } else {
      target[k] = Array.isArray(v) ? structuredClone(v) : v;
    }
  }
  return target;
}

/** `{ flags, getFlag, setFlag, unsetFlag, update }`; `flags` is `{ [scope]: { ... } }` and is mutated in place. */
export function mergingFlagStore(initial = {}) {
  const flags = structuredClone(initial);
  return {
    flags,
    getFlag: (scope, key) => flags[scope]?.[key],
    async setFlag(scope, key, value) { mergeInto(flags, { [scope]: { [key]: value } }); },
    async unsetFlag(scope, key) { if (flags[scope]) delete flags[scope][key]; },
    async update(changes) {
      for (const [path, value] of Object.entries(changes)) {
        if (!path.startsWith("flags.")) continue;
        const [scope, ...rest] = path.slice(6).split(".");
        const nested = rest.reduceRight((acc, key) => ({ [key]: acc }), value);
        mergeInto(flags, { [scope]: nested });
      }
    },
  };
}
