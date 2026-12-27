/**
 * #2728: shared module-level state of scripts/dungeon-combat.mjs that spans more than one band of the recursive group. A LEAF: it
 * imports nothing, and reads no `game` or `Hooks` at load.
 *
 * - The two depth counters say "the module is rolling a save / applying a condition itself right now" (the system-owned handlers
 *   ignore those: the module-owned path already offered the reactions). Each is changed by one single-operation enter/leave, never a
 *   get-then-set pair, so two concurrent awaits interleave safely (every site is `enter; try { await ... } finally { leave }`).
 *   `leave` never goes below 0; every call site is a balanced try/finally, so the clamp is unobservable and only guards a stray leave.
 * - The timed-strike test seam's CURRENT value. Its default references core functions (`pickTimedStrike`, `rollAndApplyStrikeAtVariant`)
 *   and stays in the core: this holds `null` until a test sets overrides, and the core reads `state ?? DEFAULT_TIMED_STRIKE_SEAM`.
 */
let moduleSaveRollDepth = 0;
let moduleConditionDepth = 0;
let timedStrikeSeamState = null;

export const enterModuleSaveRoll = () => { moduleSaveRollDepth++; };
export const leaveModuleSaveRoll = () => { if (moduleSaveRollDepth > 0) moduleSaveRollDepth--; };
export const isModuleSaveRolling = () => moduleSaveRollDepth > 0;

export const enterModuleCondition = () => { moduleConditionDepth++; };
export const leaveModuleCondition = () => { if (moduleConditionDepth > 0) moduleConditionDepth--; };
export const isModuleConditionApplying = () => moduleConditionDepth > 0;

export const getTimedStrikeSeamState = () => timedStrikeSeamState;
export const setTimedStrikeSeamState = (value) => { timedStrikeSeamState = value; };
