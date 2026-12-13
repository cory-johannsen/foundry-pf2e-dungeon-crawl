# Sound index tag list (#2788) plan

Fast-tracked (owner waived spec and plan). Header of `local/sound-index/sound-index.md` lists every slot key from `SLOT_DEFAULTS`, grouped by key prefix.

- [x] 1. Write `tests/sound-index-tag-list.test.mjs` (derived list, fake table, unknown prefix, free-tag line, parse pin, CLI wiring); capture the red
- [x] 2. `groupSlotKeys` / `renderHeader(slotKeys)` in `tools/lib/sound-index.mjs`; `renderIndex({ slotKeys })` defaults to the real table
- [x] 3. Parser skips only the worked example, header lines never start with `- `
- [x] 4. CLI passes its `slotKeys` to `renderIndex`
- [x] 5. Targeted tests green
- [x] 6. Mutation checks (hard-coded list, dropped key, dropped unknown group, no free-tag line, `- ` line)
- [x] 7. Size check of the real header
- [x] 8. Commit
