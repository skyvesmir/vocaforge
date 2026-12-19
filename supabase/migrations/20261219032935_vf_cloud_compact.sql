-- Only complete patches are read from this append-only table. Keep the compact
-- wire representation for new rows. Existing JSONB rows retain their original
-- textual rendering and byte budget. Projection and account stay JSONB.
-- This requires an exclusive rewrite. Run with writers stopped, in one
-- transaction with enough free space for the new table, indexes and WAL.
alter table vf_cloud.event
  drop constraint event_patch_check,
  alter column patch type json using patch::json,
  alter column patch_bytes type integer using octet_length(patch::text),
  add constraint event_patch_check check (jsonb_typeof(patch::jsonb) = 'object');
