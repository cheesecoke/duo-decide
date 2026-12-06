-- Migration 028: decision drafts
--
-- Closing the Create Decision sheet with something typed in it used to throw
-- the work away. It now offers "Save as draft", and the draft waits in the
-- author's Decision Queue until they publish it or discard it.
--
-- A draft is private to the person who wrote it. Their partner never sees it:
-- not in the queue, not over realtime, not through the API. So unlike every
-- couple table, ownership here is one person, not the couple:
--
--   * user_id  — the author. Every policy is `user_id = auth.uid()`, for all
--                four commands. There is deliberately no couple_id, so no
--                policy can ever be widened to "either partner" by accident.
--   * data     — the Create Decision form as the app holds it
--                (CreateDecisionFormData: title, description, dueDate,
--                decisionType, the picked list and its options, the custom
--                options). jsonb, because a draft is unfinished by definition:
--                it may have no title, too few options, no deadline. The app
--                validates it when it is published, as a decision, the same
--                way it validates any other create.
--
-- Hard delete, not soft (migration 024's rule is for what the couple shares
-- and History shows). A draft was never shared, publishing one makes a real
-- decision, and discarding one is the author throwing away their own note.
--
-- Not added to the realtime publication: nobody else needs to hear about it.
--
-- Account deletion (023) needs no change: it deletes the profile, and the
-- author's drafts cascade with it.
--
-- Additive and idempotent: safe to run twice. Builds without the drafts code
-- never touch the table.

CREATE TABLE IF NOT EXISTS public.decision_drafts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES public.profiles(id) ON DELETE CASCADE,
  data JSONB NOT NULL CHECK (jsonb_typeof(data) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE public.decision_drafts IS
  'An unpublished Create Decision form. Private to its author (user_id).';
COMMENT ON COLUMN public.decision_drafts.data IS
  'The Create Decision form (CreateDecisionFormData in the app), as typed so far.';

CREATE INDEX IF NOT EXISTS idx_decision_drafts_user
  ON public.decision_drafts (user_id, updated_at DESC);

DROP TRIGGER IF EXISTS update_decision_drafts_updated_at ON public.decision_drafts;
CREATE TRIGGER update_decision_drafts_updated_at
  BEFORE UPDATE ON public.decision_drafts
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- ---------------------------------------------------------------------------
-- RLS: the author, and only the author, for every command.
-- ---------------------------------------------------------------------------
ALTER TABLE public.decision_drafts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authors can view their own drafts" ON public.decision_drafts;
CREATE POLICY "Authors can view their own drafts"
  ON public.decision_drafts FOR SELECT
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS "Authors can add their own drafts" ON public.decision_drafts;
CREATE POLICY "Authors can add their own drafts"
  ON public.decision_drafts FOR INSERT
  WITH CHECK (user_id = auth.uid());

-- WITH CHECK as well as USING: a draft cannot be handed to someone else.
DROP POLICY IF EXISTS "Authors can update their own drafts" ON public.decision_drafts;
CREATE POLICY "Authors can update their own drafts"
  ON public.decision_drafts FOR UPDATE
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "Authors can delete their own drafts" ON public.decision_drafts;
CREATE POLICY "Authors can delete their own drafts"
  ON public.decision_drafts FOR DELETE
  USING (user_id = auth.uid());
