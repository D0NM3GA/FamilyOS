-- The change record (owner's call, 2026-12): every change anywhere has a record, with what it
-- was before and after. See ChangeRecord in schema.prisma and lib/audit/tables.ts.

-- CreateTable
CREATE TABLE "change_record" (
    "id" BIGSERIAL NOT NULL,
    "at" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),
    "txId" BIGINT NOT NULL DEFAULT txid_current(),
    "tableName" TEXT NOT NULL,
    "rowId" TEXT,
    "op" TEXT NOT NULL,
    "householdId" TEXT,
    "actorId" TEXT,
    "userId" TEXT,
    "via" TEXT,
    "before" JSONB,
    "after" JSONB,

    CONSTRAINT "change_record_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "change_record_tableName_rowId_at_idx" ON "change_record"("tableName", "rowId", "at");

-- CreateIndex
CREATE INDEX "change_record_householdId_at_idx" ON "change_record"("householdId", "at");

-- CreateIndex
CREATE INDEX "change_record_actorId_at_idx" ON "change_record"("actorId", "at");

-- One tag of the statement's trailing SQL comment, which the app adds to every statement
-- (lib/audit/context.ts, through Prisma's SQL commenter): /*actor='…',user='…',via='…'*/. Only
-- the comment at the very end counts, and only id-like values, so text inside the statement
-- can't pose as a tag.
CREATE FUNCTION change_record_tag(query TEXT, tag TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE AS $$
  SELECT substring(substring(query FROM '/\*([^*]*)\*/\s*;?\s*$') FROM '(?:^|,)' || tag || '=''([A-Za-z0-9._-]{1,64})''')
$$;

-- The trigger: one row per changed row, in the same transaction. SECURITY DEFINER, so it writes
-- as the table's owner: the app's own login can't write the record itself. Its arguments are the
-- columns that only ever show as "(hidden)".
CREATE FUNCTION record_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  hidden TEXT[] := COALESCE(TG_ARGV, ARRAY[]::TEXT[]);
  full_old JSONB;
  full_new JSONB;
  old_row JSONB;
  new_row JSONB;
  before_row JSONB;
  after_row JSONB;
  k TEXT;
  q TEXT := current_query();
BEGIN
  IF TG_OP <> 'INSERT' THEN full_old := to_jsonb(OLD); old_row := full_old - hidden; END IF;
  IF TG_OP <> 'DELETE' THEN full_new := to_jsonb(NEW); new_row := full_new - hidden; END IF;

  IF TG_OP = 'UPDATE' THEN
    before_row := '{}'::jsonb;
    after_row := '{}'::jsonb;
    FOR k IN SELECT jsonb_object_keys(new_row) LOOP
      -- updatedAt moves on every save; on its own it isn't a change.
      IF k <> 'updatedAt' AND (old_row -> k) IS DISTINCT FROM (new_row -> k) THEN
        before_row := before_row || jsonb_build_object(k, old_row -> k);
        after_row := after_row || jsonb_build_object(k, new_row -> k);
      END IF;
    END LOOP;
    FOREACH k IN ARRAY hidden LOOP
      IF (full_old -> k) IS DISTINCT FROM (full_new -> k) THEN
        before_row := before_row || jsonb_build_object(k, '(hidden)');
        after_row := after_row || jsonb_build_object(k, '(hidden)');
      END IF;
    END LOOP;
    IF after_row = '{}'::jsonb THEN RETURN NULL; END IF;
  ELSE
    before_row := old_row;
    after_row := new_row;
    FOREACH k IN ARRAY hidden LOOP
      IF before_row ? k AND before_row -> k <> 'null'::jsonb THEN before_row := before_row || jsonb_build_object(k, '(hidden)'); END IF;
      IF after_row ? k AND after_row -> k <> 'null'::jsonb THEN after_row := after_row || jsonb_build_object(k, '(hidden)'); END IF;
    END LOOP;
  END IF;

  INSERT INTO "change_record" ("tableName", "rowId", "op", "householdId", "actorId", "userId", "via", "before", "after")
  VALUES (
    TG_TABLE_NAME,
    COALESCE(new_row ->> 'id', old_row ->> 'id'),
    lower(TG_OP),
    COALESCE(new_row ->> 'householdId', old_row ->> 'householdId'),
    change_record_tag(q, 'actor'),
    change_record_tag(q, 'user'),
    change_record_tag(q, 'via'),
    before_row,
    after_row
  );
  RETURN NULL;
END
$$;

-- Puts the trigger on one table. A migration that makes a table calls it too:
--   SELECT attach_change_record('"new_table"', ARRAY['secretColumn']);
-- lib/audit/change-record.db.test.ts fails while a table has none and isn't on the
-- housekeeping list.
CREATE FUNCTION attach_change_record(tbl REGCLASS, hidden TEXT[] DEFAULT ARRAY[]::TEXT[]) RETURNS VOID
LANGUAGE plpgsql AS $$
DECLARE
  args TEXT := (SELECT string_agg(quote_literal(h), ', ') FROM unnest(hidden) AS h);
BEGIN
  EXECUTE format('DROP TRIGGER IF EXISTS record_change ON %s', tbl);
  EXECUTE format('CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON %s FOR EACH ROW EXECUTE FUNCTION record_change(%s)', tbl, COALESCE(args, ''));
END
$$;

REVOKE ALL ON FUNCTION record_change() FROM PUBLIC;
REVOKE ALL ON FUNCTION attach_change_record(REGCLASS, TEXT[]) FROM PUBLIC;

-- Every table but the housekeeping ones (lib/audit/tables.ts says why each is left out), with
-- each table's secrets hidden.
DO $$
DECLARE
  t TEXT;
  skip TEXT[] := ARRAY[
    '_prisma_migrations', 'change_record',
    'session', 'verification', 'rate_limit', 'system_heartbeat',
    'reminder_sent', 'fin_alert_sent', 'jar_chat_alert_sent',
    'outlook_event', 'calendar_event_link', 'school_feed_event'
  ];
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = current_schema() AND tablename <> ALL (skip) LOOP
    PERFORM attach_change_record(quote_ident(t)::regclass, CASE t
      WHEN 'person' THEN ARRAY['pinHash', 'photo']
      WHEN 'account' THEN ARRAY['accessToken', 'refreshToken', 'idToken', 'password']
      WHEN 'invite' THEN ARRAY['tokenHash']
      WHEN 'passkey' THEN ARRAY['publicKey']
      WHEN 'push_subscription' THEN ARRAY['endpoint', 'p256dh', 'auth']
      WHEN 'jar_connection' THEN ARRAY['encryptedValue']
      WHEN 'school_feed' THEN ARRAY['encryptedValue']
      WHEN 'server_secret' THEN ARRAY['encryptedValue']
      WHEN 'privacy_charge' THEN ARRAY['token', 'cardToken']
      ELSE ARRAY[]::TEXT[]
    END);
  END LOOP;
END
$$;
