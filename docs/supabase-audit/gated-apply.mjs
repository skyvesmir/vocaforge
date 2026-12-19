// Print the complete gated 10 transaction for inspection. Never connect to a DB.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const read = name => readFileSync(new URL(name, import.meta.url), 'utf8');
let sql = read('10-apply.sql');
function insertBefore(marker, addition) {
  assert.equal(sql.split(marker).length, 2, 'review changed 10-apply.sql at ' + marker);
  sql = sql.replace(marker, () => addition + '\n' + marker);
}
assert.deepEqual(sql.match(/^(?:BEGIN|COMMIT|ROLLBACK);/gm), ['BEGIN;', 'COMMIT;']);
insertBefore('CREATE SCHEMA vocaforge_sync_admin;', `
DO $freeze$
DECLARE t regclass;
BEGIN
  IF EXISTS (TABLE vf_release.gate) THEN RAISE EXCEPTION 'freeze first'; END IF;
  FOREACH t IN ARRAY ARRAY['public.user_data'::regclass, 'public.card_states'::regclass,
                            'public.review_logs'::regclass, 'public.daily_stats'::regclass] LOOP
    IF NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid = t AND tgname = 'vf_release_write'
        AND tgfoid = 'vf_release.check_write()'::regprocedure AND tgenabled = 'O') THEN
      RAISE EXCEPTION 'missing freeze on %', t;
    END IF;
    EXECUTE format('DROP POLICY vf_release_read ON %s', t);
  END LOOP;
END;
$freeze$;`);
insertBefore('  IF uid IS NULL OR uid IS DISTINCT FROM p_expected_user THEN', `
  LOCK TABLE public.user_data IN ROW EXCLUSIVE MODE;
  PERFORM vf_release.allowed();`);
insertBefore("NOTIFY pgrst, 'reload schema';", `
DO $restore_gate$
DECLARE t regclass;
BEGIN
  FOREACH t IN ARRAY ARRAY['public.user_data'::regclass, 'public.card_states'::regclass,
                            'public.review_logs'::regclass, 'public.daily_stats'::regclass] LOOP
    EXECUTE format('CREATE POLICY vf_release_read ON %s AS RESTRICTIVE FOR ALL
      USING ((SELECT vf_release.allowed())) WITH CHECK ((SELECT vf_release.allowed()))', t);
  END LOOP;
END;
$restore_gate$;`);
process.stdout.write(sql);
