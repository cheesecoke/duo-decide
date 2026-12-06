-- Migration 030: notification preferences
--
-- Product rule (Chase, Dec 2026): what passes between partners is ON by
-- default, for everyone, existing accounts and new ones alike. Each person can
-- turn any single event off for themselves.
--
--   * notification_preferences — one boolean per push event. ADD COLUMN with
--     a default fills every existing profile with all four on; new profiles
--     get the same. A key that is missing (an event added later, or a client
--     that writes only the key it changed) counts as ON: the sender treats
--     anything other than an explicit `false` as yes (notification_wanted()).
--   * notification_prompt_seen_at — when the app showed its "turn on
--     notifications?" sheet, whatever the answer, so it never asks again on
--     its own. NULL = not asked yet.
--
-- Only the person can change their own preferences. Migration 014 left a
-- second UPDATE policy on profiles, "Allow system updates for coupling",
-- with USING (true) WITH CHECK (true), meant for the signup trigger. Policies
-- are OR'd, so it let any signed-in user update any profile they can see,
-- which includes their partner's: they could have switched their partner's
-- notifications off (or renamed them). Every server-side writer of profiles
-- (handle_new_user, delete_my_account, the linking in 012/017/022) is
-- SECURITY DEFINER and is not subject to RLS, and the app only ever writes
-- its own row, so the policy is dropped. "Users can update own profile"
-- (auth.uid() = id, both USING and WITH CHECK) stays.
--
-- Additive apart from that policy, and idempotent: safe to run twice.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS notification_preferences JSONB NOT NULL DEFAULT jsonb_build_object(
    'new_decision', true,
    'round_progressed', true,
    'decision_completed', true,
    'deadline_approaching', true
  );

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS notification_prompt_seen_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'profiles_notification_preferences_object'
      AND conrelid = 'public.profiles'::regclass
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_notification_preferences_object
      CHECK (jsonb_typeof(notification_preferences) = 'object');
  END IF;
END $$;

COMMENT ON COLUMN public.profiles.notification_preferences IS
  'Push events this person wants: new_decision, round_progressed, decision_completed, deadline_approaching. Missing key = on; only an explicit false turns one off.';
COMMENT ON COLUMN public.profiles.notification_prompt_seen_at IS
  'When the app showed its notification pre-prompt (whatever the answer). NULL = never shown.';

-- Only the owner updates a profile (see header).
DROP POLICY IF EXISTS "Allow system updates for coupling" ON public.profiles;

-- ---------------------------------------------------------------------------
-- notification_wanted: does this preferences object allow this event?
-- Anything but an explicit JSON false is a yes. Used by the notification
-- triggers; the edge function applies the same rule (wantsEvent in
-- supabase/functions/_shared/push.ts).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.notification_wanted(p_prefs jsonb, p_event text)
RETURNS boolean AS $$
  SELECT coalesce(p_prefs -> p_event, 'true'::jsonb) IS DISTINCT FROM 'false'::jsonb;
$$ LANGUAGE sql IMMUTABLE SET search_path = '';

COMMENT ON FUNCTION public.notification_wanted(jsonb, text) IS
  'True unless the preferences object holds an explicit false for this event.';
