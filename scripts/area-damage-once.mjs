// #4485: ONE damage roll per area cast or trigger (owner ruling 2026-12-30). An import-free leaf: `onceRoll(make)` returns a function that calls `make` on its first invocation only and hands every
// later caller the same result, so a route can move its roll out of the per-target loop and still roll lazily (no roll when nobody needs one). A `make` that throws gives `null` to everyone
// and is not retried; the caller owns the hand-resolution line.
export function onceRoll(make) {
  let pending = null;
  return () => {
    if (!pending) {
      pending = Promise.resolve()
        .then(make)
        .then((roll) => roll ?? null, () => null);
    }
    return pending;
  };
}
