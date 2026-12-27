/**
 * #3329: what this client knows about the module's applyDamage wrapper (reaction-intercept.mjs), kept OUT of the function's own properties.
 * The wrapper is marked `__pf2edcWrapped` on the function it installs, but another module's libWrapper registration can sit on top of
 * `CONFIG.Actor.documentClass.prototype.applyDamage` afterwards, and then the property read finds libWrapper's outer function (live: its
 * String starts "/* WARNING: libWrapper wrappers present! *\/") with no marker, while our wrapper still runs inside the chain.
 * So the installer records that it installed, and the wrapper counts every `pf2edcIwr` key it receives; a caller that sent the key can
 * check the count moved. No imports, so any module can read it without a cycle.
 */
/** #3329: the module-owned, one-shot applyDamage arg key carrying IWR adjustments; defined here (no imports) so any caller can name it without a cycle. */
export const IWR_ARGS_KEY = "pf2edcIwr";

let installed = false;
let keysSeen = 0;

/** Called by `installApplyDamageWrapper` once its wrapper is in place. */
export function markDamageWrapperInstalled() {
  installed = true;
}

/** Whether this client's installer put the wrapper in place (the marker on the outer function is NOT consulted: libWrapper may hide it). */
export function isDamageWrapperInstalled() {
  return installed;
}

/** Called by the wrapper each time an applyDamage call arrives carrying the one-shot `pf2edcIwr` key. */
export function noteIwrKeySeen() {
  keysSeen += 1;
}

/** How many calls carrying the key the wrapper has seen. */
export const iwrKeysSeen = () => keysSeen;

/** Test seam: forgets everything. */
export function resetDamageWrapperState() {
  installed = false;
  keysSeen = 0;
}
