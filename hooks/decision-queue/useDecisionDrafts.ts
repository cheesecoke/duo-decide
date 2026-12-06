import { useCallback, useEffect, useRef, useState } from "react";

import type { CreateDecisionFormData } from "@/components/decision-queue/CreateDecisionForm";
import {
	deleteDecisionDraft,
	DRAFTS_NOT_READY,
	getMyDrafts,
	saveDecisionDraft,
} from "@/lib/decision-drafts";
import type { DecisionDraftRow } from "@/types/database";

/**
 * The signed-in author's decision drafts (migration 028), for the queue.
 *
 * Only the author ever has any: RLS returns nobody else's, so there is no
 * partner channel to listen on, and no realtime subscription. The list loads
 * when the user does and is kept current by this hook's own writes.
 *
 * `data` stays as stored (jsonb): the screen reads it back into a form with
 * `formFromDraft`, which needs the couple's current option lists.
 */

type DecisionDraft = {
	id: string;
	data: unknown;
	updatedAt: string;
};

const toDraft = (row: DecisionDraftRow): DecisionDraft => ({
	id: row.id,
	data: row.data,
	updatedAt: row.updated_at,
});

function useDecisionDrafts(userId: string | null | undefined, onError: (error: string) => void) {
	const [drafts, setDrafts] = useState<DecisionDraft[]>([]);
	const [loading, setLoading] = useState(true);
	/** What a failed delete puts back, read without waiting for a render. */
	const latest = useRef(drafts);
	latest.current = drafts;

	// A sink, not a dependency: the screen's setter is stable, a test's may not be.
	const reportError = useRef(onError);
	useEffect(() => {
		reportError.current = onError;
	});

	useEffect(() => {
		if (!userId) return;
		let cancelled = false;
		// A different user (sign-out, sign-in) never sees the last one's list.
		setDrafts([]);
		setLoading(true);
		(async () => {
			const result = await getMyDrafts(userId);
			if (cancelled) return;
			setLoading(false);
			// Before migration 028 is applied there are simply no drafts yet —
			// not an error worth a banner over the whole queue.
			if (result.error) {
				if (result.error !== DRAFTS_NOT_READY) reportError.current(result.error);
				return;
			}
			setDrafts((result.data ?? []).map(toDraft));
		})();
		return () => {
			cancelled = true;
		};
	}, [userId]);

	/**
	 * Saves the form as a draft (a new one, or `draftId` overwritten). Resolves
	 * to `null` on success and to the error to show otherwise; the caller keeps
	 * its sheet open on an error, so nothing typed is lost.
	 */
	const saveDraft = useCallback(
		async (form: CreateDecisionFormData, draftId?: string | null): Promise<string | null> => {
			if (!userId) return "You need to be signed in to save a draft.";
			const result = await saveDecisionDraft(userId, form, draftId);
			if (result.error || !result.data) return result.error ?? "Couldn't save the draft.";
			const saved = toDraft(result.data);
			setDrafts((current) => [
				saved,
				...current.filter((draft) => draft.id !== saved.id && draft.id !== draftId),
			]);
			return null;
		},
		[userId],
	);

	/** Removes a draft, optimistically. A failed delete puts it back and says so. */
	const removeDraft = useCallback(async (draftId: string) => {
		const at = latest.current.findIndex((draft) => draft.id === draftId);
		const removed = latest.current[at];
		setDrafts((current) => current.filter((draft) => draft.id !== draftId));
		const result = await deleteDecisionDraft(draftId);
		if (!result.error) return;
		reportError.current(result.error);
		if (!removed) return;
		setDrafts((current) => {
			if (current.some((draft) => draft.id === removed.id)) return current;
			const next = [...current];
			next.splice(Math.min(at, next.length), 0, removed);
			return next;
		});
	}, []);

	return { drafts, loading, saveDraft, removeDraft };
}

export { useDecisionDrafts };
export type { DecisionDraft };
