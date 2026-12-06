-- Migration 029: push tokens
--
-- One row per iPhone that can receive Duo's push notifications. The app gets
-- an Expo push token from expo-notifications (getExpoPushTokenAsync) and
-- registers it here; the send-push-notification edge function reads the rows
-- with the service role and hands the tokens to Expo's push service.
--
--   * expo_token is globally unique: a token names one app install on one
--     device, so it can belong to one person at a time.
--   * user_id defaults to auth.uid() and every policy is `user_id = auth.uid()`,
--     the same shape as decision_drafts (028): your devices are yours alone,
--     your partner never sees them.
--   * platform is 'ios' only for v1 (Expo Push, APNs underneath).
--
-- Shared phone, or a sign-out and a sign-in as someone else: the token is
-- the same, the person is not. Plain RLS cannot move a row from one user to
-- another (the new user cannot see the old row, and WITH CHECK forbids
-- changing user_id), so the app registers through register_push_token(),
-- which upserts on the token and hands the row to the caller. On sign-out the
-- app deletes its own row with an ordinary DELETE.
--
-- Account deletion (023) needs no change: it deletes the profile, and the
-- person's tokens cascade with it.
--
-- Additive and idempotent: safe to run twice. Builds without push code never
-- touch the table.

CREATE TABLE IF NOT EXISTS public.push_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES public.profiles(id) ON DELETE CASCADE,
  expo_token TEXT NOT NULL UNIQUE,
  platform TEXT NOT NULL DEFAULT 'ios' CHECK (platform = 'ios'),
  device_label TEXT,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE public.push_tokens IS
  'Expo push tokens, one per device install. Private to their owner (user_id); register through register_push_token().';
COMMENT ON COLUMN public.push_tokens.expo_token IS
  'ExponentPushToken[...] from expo-notifications getExpoPushTokenAsync().';
COMMENT ON COLUMN public.push_tokens.last_seen_at IS
  'Last time the app registered this token (every launch while signed in).';

CREATE INDEX IF NOT EXISTS idx_push_tokens_user ON public.push_tokens (user_id);

-- ---------------------------------------------------------------------------
-- RLS: the owner, and only the owner, for every command.
-- ---------------------------------------------------------------------------
ALTER TABLE public.push_tokens ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Owners can view their push tokens" ON public.push_tokens;
CREATE POLICY "Owners can view their push tokens"
  ON public.push_tokens FOR SELECT
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS "Owners can add their push tokens" ON public.push_tokens;
CREATE POLICY "Owners can add their push tokens"
  ON public.push_tokens FOR INSERT
  WITH CHECK (user_id = auth.uid());

-- WITH CHECK as well as USING: a token cannot be handed to someone else.
DROP POLICY IF EXISTS "Owners can update their push tokens" ON public.push_tokens;
CREATE POLICY "Owners can update their push tokens"
  ON public.push_tokens FOR UPDATE
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "Owners can delete their push tokens" ON public.push_tokens;
CREATE POLICY "Owners can delete their push tokens"
  ON public.push_tokens FOR DELETE
  USING (user_id = auth.uid());

-- ---------------------------------------------------------------------------
-- register_push_token: upsert on the token, owned by the caller.
--
-- A new token is inserted; a known one (a re-launch, or this phone's last
-- user signed out without the app deleting the row) moves to the caller and
-- its last_seen_at is bumped. Returns the row's id.
--
-- Only something shaped like an Expo push token is accepted, so the table
-- cannot be used as free storage.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.register_push_token(p_token text, p_label text DEFAULT NULL)
RETURNS uuid AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_token text := btrim(coalesce(p_token, ''));
  v_label text := nullif(left(btrim(regexp_replace(coalesce(p_label, ''), '[[:cntrl:]]', ' ', 'g')), 80), '');
  v_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  IF length(v_token) > 200 OR v_token !~ '^Expo(nent)?PushToken\[[A-Za-z0-9_-]+\]$' THEN
    RAISE EXCEPTION 'Invalid push token' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.push_tokens (user_id, expo_token, platform, device_label, last_seen_at)
  VALUES (v_uid, v_token, 'ios', v_label, now())
  ON CONFLICT (expo_token) DO UPDATE
    SET user_id = EXCLUDED.user_id,
        -- A new owner never inherits the last owner's device name.
        device_label = CASE
          WHEN public.push_tokens.user_id = EXCLUDED.user_id
            THEN coalesce(EXCLUDED.device_label, public.push_tokens.device_label)
          ELSE EXCLUDED.device_label
        END,
        last_seen_at = now()
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = '';

REVOKE ALL ON FUNCTION public.register_push_token(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.register_push_token(text, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.register_push_token(text, text) TO authenticated;

COMMENT ON FUNCTION public.register_push_token(text, text) IS
  'Registers this device''s Expo push token for the signed-in user, taking it over from whoever held it before. Returns the push_tokens row id.';
