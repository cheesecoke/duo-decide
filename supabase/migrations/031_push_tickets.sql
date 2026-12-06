-- Migration 031: push tickets
--
-- Expo answers a push in two steps. The send returns a ticket per message
-- straight away (it may already say DeviceNotRegistered); the delivery
-- result, the receipt, comes later and is fetched by ticket id. A receipt
-- that says DeviceNotRegistered means the app was deleted or the token
-- rotated, and the token must be dropped, or Expo eventually throttles
-- pushes to it.
--
-- send-push-notification stores each accepted ticket here, and its
-- "check_receipts" pass (run every 15 minutes by migration 033's cron job)
-- reads them back, asks Expo for the receipts, deletes dead tokens and
-- forgets the tickets it has an answer for.
--
-- Server-only: RLS is on with no policies, so the app can neither read nor
-- write it; the edge function uses the service role. Tickets go with their
-- token (ON DELETE CASCADE), so signing out or deleting an account leaves
-- nothing behind.
--
-- Additive and idempotent: safe to run twice.

CREATE TABLE IF NOT EXISTS public.push_tickets (
  ticket_id TEXT PRIMARY KEY,
  expo_token TEXT NOT NULL REFERENCES public.push_tokens(expo_token) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE public.push_tickets IS
  'Expo push tickets awaiting a receipt check. Written and read by send-push-notification only.';

CREATE INDEX IF NOT EXISTS idx_push_tickets_created ON public.push_tickets (created_at);
CREATE INDEX IF NOT EXISTS idx_push_tickets_token ON public.push_tickets (expo_token);

ALTER TABLE public.push_tickets ENABLE ROW LEVEL SECURITY;
