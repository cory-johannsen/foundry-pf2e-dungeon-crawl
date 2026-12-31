// #4403: per-pack folder-keyword tables for the sound proposer: { <moduleId>: { <slotKey>: [<folder keyword>, ...] } }.
// Keywords are matched case-insensitively against the decoded folder path with `_ - .` and spaces folded to one space.
// Data only: each pack's run adds its own entry (see docs/sound-override-runbook.md).
export const PACK_TABLES = {};
