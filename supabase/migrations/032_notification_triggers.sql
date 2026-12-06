-- Migration 032: push notification triggers
--
-- Turns three things that happen to a decision into a push to the right
-- partner's phone, through the send-push-notification edge function:
--
--   new_decision        AFTER INSERT on decisions. The partner (the couple
--                       member who did not create it): in vote mode they are
--                       the only one who votes, in a poll's round 1 they vote
--                       too, so it is their turn either way.
--   round_progressed    current_round goes up (progressToNextRound in
--                       lib/database.ts writes it from the app). Whoever's
--                       turn it now is (documents/ROUND_LOGIC.md, "How it
--                       actually works"): round 2 → both partners vote again;
--                       round 3 → only the partner (non-creator) votes.
--   decision_completed  status becomes 'completed'. Both partners, with the
--                       decided option's title when there is one.
--
-- (deadline_approaching is the cron job in 033.)
--
-- Drafts never notify: they live in decision_drafts (028), which has no
-- trigger. Publishing one inserts a decision, which is a new decision.
--
-- Who the partner is comes from the couple row, never from
-- decisions.partner_id: the app writes partner_id itself (and writes the
-- creator there when there is no partner yet), and the decisions INSERT
-- policy checks only the creator. Trusting it would let anyone push a title
-- of their choosing to any account.
--
-- Payloads carry the decision's id and title, the round, and the winning
-- option once decided. Never a vote, never who picked what mid-round.
--
-- Pipeline:
--   trigger → notify_push()    : recipient wants this event
--                                (notification_wanted, 030) and has a device
--                                (push_tokens, 029), else nothing.
--           → push_http_post() : pg_net POST to the edge function, with the
--                                URL and the shared secret read from Vault.
--
-- Safe to apply before anything else is set up. push_http_post() returns
-- quietly when pg_net is not installed, when Vault is missing, or when
-- either Vault secret (push_function_url, push_webhook_secret) is not there.
-- Every trigger body is wrapped in EXCEPTION WHEN OTHERS, so a notification
-- problem can never roll back the decision write or the vote behind it.
-- pg_net queues the request inside the transaction and sends it only after
-- commit, so a write that does roll back sends nothing.
--
-- None of these functions is callable from the app (EXECUTE revoked):
-- otherwise anyone could push arbitrary text to anyone.
--
-- One-time setup in the live project (see documents/PUSH_NOTIFICATIONS.md):
--   select vault.create_secret('https://<ref>.supabase.co/functions/v1/send-push-notification', 'push_function_url');
--   select vault.create_secret('<same value as the PUSH_WEBHOOK_SECRET function secret>', 'push_webhook_secret');
--
-- Idempotent: safe to run twice.

-- pg_net: Supabase ships it; enable it here if it is available and not on yet.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_net')
     AND NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_net') THEN
    CREATE EXTENSION pg_net WITH SCHEMA extensions;
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'pg_net could not be enabled (%). Enable it under Database → Extensions; pushes stay off until then.', SQLERRM;
END $$;

-- ---------------------------------------------------------------------------
-- push_http_post: the transport. The only function that knows about pg_net
-- and Vault. The SQL tests replace it with a stub that records the payload.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.push_http_post(p_payload jsonb)
RETURNS void AS $$
DECLARE
  v_url text;
  v_secret text;
BEGIN
  IF to_regnamespace('net') IS NULL OR to_regclass('vault.decrypted_secrets') IS NULL THEN
    RETURN;
  END IF;

  SELECT decrypted_secret INTO v_url
  FROM vault.decrypted_secrets WHERE name = 'push_function_url' LIMIT 1;
  SELECT decrypted_secret INTO v_secret
  FROM vault.decrypted_secrets WHERE name = 'push_webhook_secret' LIMIT 1;

  IF nullif(btrim(v_url), '') IS NULL OR nullif(btrim(v_secret), '') IS NULL THEN
    RETURN;
  END IF;

  PERFORM net.http_post(
    url := btrim(v_url),
    body := p_payload,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-push-secret', btrim(v_secret)
    ),
    timeout_milliseconds := 10000
  );
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'push_http_post: %', SQLERRM;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

COMMENT ON FUNCTION public.push_http_post(jsonb) IS
  'POSTs one push job to send-push-notification via pg_net, with the URL and secret from Vault. No-op when not configured.';

-- ---------------------------------------------------------------------------
-- notify_push: one event for one person, if they want it and have a device.
-- The edge function checks the preference again (it is the authority); this
-- check just saves an HTTP call.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.notify_push(
  p_recipient uuid,
  p_event text,
  p_decision_id uuid,
  p_decision_title text,
  p_round integer DEFAULT NULL,
  p_winning_option text DEFAULT NULL
)
RETURNS boolean AS $$
DECLARE
  v_prefs jsonb;
BEGIN
  IF p_recipient IS NULL OR p_decision_id IS NULL THEN
    RETURN false;
  END IF;

  SELECT notification_preferences INTO v_prefs FROM public.profiles WHERE id = p_recipient;
  IF NOT FOUND OR NOT public.notification_wanted(v_prefs, p_event) THEN
    RETURN false;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.push_tokens WHERE user_id = p_recipient) THEN
    RETURN false;
  END IF;

  PERFORM public.push_http_post(jsonb_build_object(
    'recipientId', p_recipient,
    'event', p_event,
    'decisionId', p_decision_id,
    'decisionTitle', coalesce(p_decision_title, ''),
    'round', p_round,
    'winningOption', p_winning_option
  ));
  RETURN true;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

COMMENT ON FUNCTION public.notify_push(uuid, text, uuid, text, integer, text) IS
  'Queues one push for one recipient if their preferences allow the event and they have a registered device.';

-- ---------------------------------------------------------------------------
-- decision_partner: the couple member who is not the creator, or NULL
-- (no partner yet, or the creator is not in the couple).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.decision_partner(p_couple_id uuid, p_creator_id uuid)
RETURNS uuid AS $$
  SELECT CASE
    WHEN c.user1_id = p_creator_id THEN c.user2_id
    WHEN c.user2_id = p_creator_id THEN c.user1_id
  END
  FROM public.couples c
  WHERE c.id = p_couple_id;
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '';

-- ---------------------------------------------------------------------------
-- new_decision
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.notify_new_decision()
RETURNS trigger AS $$
DECLARE
  v_partner uuid;
BEGIN
  BEGIN
    IF NEW.status = 'completed' OR NEW.deleted_at IS NOT NULL OR NEW.archived_at IS NOT NULL THEN
      RETURN NEW;
    END IF;
    v_partner := public.decision_partner(NEW.couple_id, NEW.creator_id);
    IF v_partner IS NOT NULL AND v_partner <> NEW.creator_id THEN
      PERFORM public.notify_push(v_partner, 'new_decision', NEW.id, NEW.title);
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'notify_new_decision(%): %', NEW.id, SQLERRM;
  END;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

DROP TRIGGER IF EXISTS decisions_notify_new ON public.decisions;
CREATE TRIGGER decisions_notify_new
  AFTER INSERT ON public.decisions
  FOR EACH ROW EXECUTE FUNCTION public.notify_new_decision();

-- ---------------------------------------------------------------------------
-- round_progressed + decision_completed
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.notify_decision_progress()
RETURNS trigger AS $$
DECLARE
  v_partner uuid;
  v_winner text;
BEGIN
  BEGIN
    IF NEW.deleted_at IS NOT NULL THEN
      RETURN NEW;
    END IF;

    v_partner := public.decision_partner(NEW.couple_id, NEW.creator_id);
    IF v_partner = NEW.creator_id THEN
      v_partner := NULL;
    END IF;

    IF NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed' THEN
      IF NEW.final_decision IS NOT NULL THEN
        SELECT title INTO v_winner FROM public.decision_options WHERE id = NEW.final_decision;
      END IF;
      PERFORM public.notify_push(NEW.creator_id, 'decision_completed', NEW.id, NEW.title, NEW.current_round, v_winner);
      PERFORM public.notify_push(v_partner, 'decision_completed', NEW.id, NEW.title, NEW.current_round, v_winner);

    ELSIF NEW.status IS DISTINCT FROM 'completed'
      AND NEW.current_round > coalesce(OLD.current_round, 1) THEN
      IF NEW.current_round >= 3 THEN
        -- Round 3: the partner alone decides; the creator waits.
        PERFORM public.notify_push(v_partner, 'round_progressed', NEW.id, NEW.title, NEW.current_round);
      ELSE
        PERFORM public.notify_push(NEW.creator_id, 'round_progressed', NEW.id, NEW.title, NEW.current_round);
        PERFORM public.notify_push(v_partner, 'round_progressed', NEW.id, NEW.title, NEW.current_round);
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'notify_decision_progress(%): %', NEW.id, SQLERRM;
  END;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

-- Votes touch decisions.updated_at (021) on every vote; the WHEN clause
-- keeps those from even calling the function.
DROP TRIGGER IF EXISTS decisions_notify_progress ON public.decisions;
CREATE TRIGGER decisions_notify_progress
  AFTER UPDATE OF status, current_round ON public.decisions
  FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status OR OLD.current_round IS DISTINCT FROM NEW.current_round)
  EXECUTE FUNCTION public.notify_decision_progress();

-- ---------------------------------------------------------------------------
-- Not callable from the app.
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.push_http_post(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notify_push(uuid, text, uuid, text, integer, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.decision_partner(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notify_new_decision() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notify_decision_progress() FROM PUBLIC, anon, authenticated;
