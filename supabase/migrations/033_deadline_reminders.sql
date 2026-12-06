-- Migration 033: deadline reminders, and the push receipt sweep
--
-- deadline_approaching: every 15 minutes, pg_cron runs
-- send_deadline_reminders(). An open decision whose deadline falls within
-- the next 24 hours gets one reminder, sent only to the people who still
-- have to act on it (documents/ROUND_LOGIC.md, "How it actually works"):
--
--   vote          the partner (the creator never votes in vote mode)
--   poll, 1 or 2  each partner with no vote in the current round yet
--   poll, 3       the partner, if they have not voted (the creator waits)
--
-- "Once per decision" is decisions.deadline_reminder_sent. Moving the
-- deadline re-arms it, so a new deadline gets its own reminder.
--
-- A decision made with less than a day to go gets no reminder: the
-- new_decision push went out moments ago, and a second one a quarter of an
-- hour later would only nag. (Rule: created_at <= deadline - 24 hours.)
--
-- Open means: not completed, not archived, not deleted, deadline still ahead.
--
-- The receipt sweep: every 15 minutes, push_check_receipts() asks the edge
-- function to read Expo's receipts for its stored tickets (031) and delete
-- tokens that no longer reach a device. It only calls when there is a ticket
-- old enough to have a receipt.
--
-- pg_cron: enabled here if available (Supabase ships it), and the two jobs
-- are (re)scheduled by name, so running this twice keeps one of each. If
-- pg_cron cannot be enabled the migration still applies and says so; the
-- functions can be scheduled later with the two cron.schedule calls at the
-- bottom. Like 032, everything is a quiet no-op until the Vault secrets exist,
-- and until then no reminder is marked sent (push_configured), so decisions
-- that fall due before setup still get theirs afterwards.
--
-- Only real members of the decision's couple are reminded (032's in_couple).
--
-- Idempotent: safe to run twice.

ALTER TABLE public.decisions
  ADD COLUMN IF NOT EXISTS deadline_reminder_sent BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN public.decisions.deadline_reminder_sent IS
  'The deadline_approaching push has gone out for the current deadline. Reset when the deadline changes.';

-- A partial index for the cron scan: only open, un-reminded decisions with a deadline.
CREATE INDEX IF NOT EXISTS idx_decisions_deadline_due
  ON public.decisions (deadline)
  WHERE deadline IS NOT NULL AND deadline_reminder_sent = false
    AND status IS DISTINCT FROM 'completed' AND deleted_at IS NULL AND archived_at IS NULL;

-- ---------------------------------------------------------------------------
-- A moved deadline gets its own reminder.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rearm_deadline_reminder()
RETURNS trigger AS $$
BEGIN
  IF NEW.deadline IS DISTINCT FROM OLD.deadline THEN
    NEW.deadline_reminder_sent := false;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = '';

DROP TRIGGER IF EXISTS decisions_rearm_deadline_reminder ON public.decisions;
CREATE TRIGGER decisions_rearm_deadline_reminder
  BEFORE UPDATE OF deadline ON public.decisions
  FOR EACH ROW EXECUTE FUNCTION public.rearm_deadline_reminder();

-- ---------------------------------------------------------------------------
-- send_deadline_reminders: one pass. Returns how many pushes it queued.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.send_deadline_reminders()
RETURNS integer AS $$
DECLARE
  d record;
  v_partner uuid;
  v_round integer;
  v_sent integer := 0;
BEGIN
  -- Not set up yet: leave every flag alone, so nothing is marked as reminded
  -- that was never sent.
  IF NOT public.push_configured() THEN
    RETURN 0;
  END IF;

  FOR d IN
    SELECT id, couple_id, creator_id, title, type, current_round
    FROM public.decisions
    WHERE deadline IS NOT NULL
      AND deadline_reminder_sent = false
      AND status IS DISTINCT FROM 'completed'
      AND deleted_at IS NULL
      AND archived_at IS NULL
      AND deadline > now()
      AND deadline <= now() + interval '24 hours'
      AND created_at <= deadline - interval '24 hours'
    ORDER BY deadline
    FOR UPDATE SKIP LOCKED
  LOOP
    BEGIN
      UPDATE public.decisions SET deadline_reminder_sent = true WHERE id = d.id;

      -- Only real members of the couple (032's in_couple) are ever reminded.
      CONTINUE WHEN NOT public.in_couple(d.couple_id, d.creator_id);
      v_partner := public.decision_partner(d.couple_id, d.creator_id);
      v_round := coalesce(d.current_round, 1);

      -- The partner acts in every mode and round, until they have voted.
      IF v_partner IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.votes v
        WHERE v.decision_id = d.id AND v.user_id = v_partner AND v.round = v_round
      ) THEN
        IF public.notify_push(v_partner, 'deadline_approaching', d.id, d.title, v_round) THEN
          v_sent := v_sent + 1;
        END IF;
      END IF;

      -- The creator acts only in a poll's rounds 1 and 2.
      IF d.type = 'poll' AND v_round < 3 AND NOT EXISTS (
        SELECT 1 FROM public.votes v
        WHERE v.decision_id = d.id AND v.user_id = d.creator_id AND v.round = v_round
      ) THEN
        IF public.notify_push(d.creator_id, 'deadline_approaching', d.id, d.title, v_round) THEN
          v_sent := v_sent + 1;
        END IF;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      -- This decision's flag rolls back with the block; it is tried again next pass.
      RAISE WARNING 'send_deadline_reminders(%): %', d.id, SQLERRM;
    END;
  END LOOP;
  RETURN v_sent;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

COMMENT ON FUNCTION public.send_deadline_reminders() IS
  'pg_cron, every 15 min: one deadline_approaching push per open decision due within 24h, to whoever still has to vote.';

-- ---------------------------------------------------------------------------
-- push_check_receipts: ask the edge function to sweep Expo receipts.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.push_check_receipts()
RETURNS boolean AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.push_tickets WHERE created_at <= now() - interval '15 minutes'
  ) THEN
    RETURN false;
  END IF;
  PERFORM public.push_http_post(jsonb_build_object('action', 'check_receipts'));
  RETURN true;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

COMMENT ON FUNCTION public.push_check_receipts() IS
  'pg_cron, every 15 min: has send-push-notification read Expo receipts and drop dead tokens.';

REVOKE ALL ON FUNCTION public.rearm_deadline_reminder() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.send_deadline_reminders() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.push_check_receipts() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Schedule both (pg_cron). Re-scheduling by name replaces the job.
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_cron')
     AND NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    CREATE EXTENSION pg_cron WITH SCHEMA pg_catalog;
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'pg_cron could not be enabled (%). Enable it under Database → Extensions, then run this migration again.', SQLERRM;
END $$;

DO $$
BEGIN
  IF to_regnamespace('cron') IS NULL THEN
    RAISE WARNING 'pg_cron is not installed: deadline reminders and the receipt sweep are not scheduled.';
    RETURN;
  END IF;
  PERFORM cron.schedule('duo-deadline-reminders', '*/15 * * * *', 'SELECT public.send_deadline_reminders()');
  PERFORM cron.schedule('duo-push-receipts', '7,22,37,52 * * * *', 'SELECT public.push_check_receipts()');
END $$;
