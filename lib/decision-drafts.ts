// Decision drafts (migration 028): every read and write the queue makes for
// them. Kept out of lib/database.ts, like the responsibility cards; the result
// types are that file's.
//
// Privacy is the database's job, not this file's: RLS lets a signed-in user
// read and write only rows whose user_id is their own, so the read below needs
// no user filter to be safe. It carries one anyway, so a policy mistake could
// never show a partner's draft.

import type { CreateDecisionFormData } from "@/components/decision-queue/CreateDecisionForm";
import { supabase } from "@/config/supabase";
import type { DatabaseListResult, DatabaseResult } from "@/lib/database";
import { draftData } from "@/lib/decision-draft-form";
import type { DecisionDraftRow, Json } from "@/types/database";

const TABLE = "decision_drafts";

/** Shown when the app is ahead of the database (migration 028 not applied). */
export const DRAFTS_NOT_READY = "Drafts aren't ready yet. Try again after the next update.";

/** The table is missing: undefined_table (42P01) or PostgREST's PGRST205. */
export const isMissingDraftsTable = (error: { code?: string; message?: string }): boolean =>
	error.code === "42P01" ||
	error.code === "PGRST205" ||
	/decision_drafts.*(does not exist|schema cache)/i.test(error.message ?? "");

const message = (error: { code?: string; message?: string }): string =>
	isMissingDraftsTable(error) ? DRAFTS_NOT_READY : (error.message ?? "Unknown error");

const thrown = (err: unknown): string => (err instanceof Error ? err.message : "Unknown error");

/** The signed-in author's drafts, most recently saved first. */
export const getMyDrafts = async (
	userId: string,
): Promise<DatabaseListResult<DecisionDraftRow>> => {
	try {
		const { data, error } = await supabase
			.from(TABLE)
			.select("*")
			.eq("user_id", userId)
			.order("updated_at", { ascending: false });

		if (error) return { data: null, error: message(error) };
		return { data: (data ?? []) as DecisionDraftRow[], error: null };
	} catch (err) {
		return { data: null, error: thrown(err) };
	}
};

/**
 * Saves the form as a draft: a new row without `draftId`, that row
 * overwritten with it.
 */
export const saveDecisionDraft = async (
	userId: string,
	form: CreateDecisionFormData,
	draftId?: string | null,
): Promise<DatabaseResult<DecisionDraftRow>> => {
	try {
		const data = draftData(form) as unknown as Json;
		const insert = () => supabase.from(TABLE).insert({ user_id: userId, data }).select().single();

		let result = draftId
			? await supabase
					.from(TABLE)
					.update({ data })
					.eq("id", draftId)
					.eq("user_id", userId)
					.select()
					.single()
			: await insert();

		// PGRST116 is "no row came back": the draft was published or discarded
		// on another device while this one was open. Keep the work as a new one.
		if (draftId && result.error?.code === "PGRST116") result = await insert();

		if (result.error) return { data: null, error: message(result.error) };
		return { data: result.data as DecisionDraftRow, error: null };
	} catch (err) {
		return { data: null, error: thrown(err) };
	}
};

/** Removes a draft for good — on publish, and on discard. */
export const deleteDecisionDraft = async (draftId: string): Promise<DatabaseResult<null>> => {
	try {
		const { error } = await supabase.from(TABLE).delete().eq("id", draftId);
		if (error) return { data: null, error: message(error) };
		return { data: null, error: null };
	} catch (err) {
		return { data: null, error: thrown(err) };
	}
};
