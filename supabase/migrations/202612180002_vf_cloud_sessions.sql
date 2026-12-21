-- Active session counters stay in the private projection. They are cleared
-- by a restore and never included in a backup or replication event.
alter table vf_cloud.projection drop constraint projection_kind_check;
alter table vf_cloud.projection add constraint projection_kind_check check (kind between 1 and 5);
