// The pure half of decision drafts (migration 028): when a Create Decision
// form counts as worth keeping, how a stored draft is read back into a form,
// and what the queue's draft card says about one. No Supabase here, so every
// rule is a table test (__tests__/lib/decision-draft-form.test.ts).

import type { CreateDecisionFormData } from "@/components/decision-queue/CreateDecisionForm";
import type { DecisionOption } from "@/data/mockData";

/** The blank create form — what "nothing typed yet" is measured against. */
export const EMPTY_DECISION_FORM: CreateDecisionFormData = {
	title: "",
	description: "",
	dueDate: "",
	decisionType: "vote",
	selectedOptionListId: "",
	selectedOptions: [],
	customOptions: [],
};

/**
 * The form as it would be kept: text trimmed, blank custom rows dropped, and
 * the list's options reduced to the ones actually picked. Two forms that
 * normalise the same say the same thing, whatever whitespace or empty rows
 * separate them.
 */
function normalise(form: CreateDecisionFormData) {
	return {
		title: form.title.trim(),
		description: form.description.trim(),
		dueDate: form.dueDate,
		decisionType: form.decisionType,
		selectedOptionListId: form.selectedOptionListId,
		picked: form.selectedOptions.filter((option) => option.selected).map((option) => option.id),
		custom: form.customOptions.map((option) => option.title.trim()).filter(Boolean),
	};
}

/**
 * Has the person changed anything since the sheet opened?
 *
 * `baseline` is what the sheet opened with: the blank form for a new
 * decision, the saved draft when one is reopened. Closing a sheet that is
 * still exactly its baseline asks nothing — a blank form has nothing to lose,
 * and an unchanged draft is already saved.
 */
export function isFormDirty(
	form: CreateDecisionFormData,
	baseline: CreateDecisionFormData = EMPTY_DECISION_FORM,
): boolean {
	return JSON.stringify(normalise(form)) !== JSON.stringify(normalise(baseline));
}

const str = (value: unknown): string => (typeof value === "string" ? value : "");

function options(value: unknown): DecisionOption[] {
	if (!Array.isArray(value)) return [];
	return value
		.filter(
			(option): option is Record<string, unknown> => typeof option === "object" && option !== null,
		)
		.map((option, index) => ({
			id: str(option.id) || `draft-${index}`,
			title: str(option.title),
			selected: option.selected === true,
		}));
}

/**
 * A stored draft back into a form.
 *
 * The column is jsonb and a draft may have been written by an older (or
 * newer) build, so nothing is trusted: every field falls back to the blank
 * form's. And the option list it was loading from may have been deleted
 * since — its picked options are then moved into the custom options, so
 * what the person chose is still on the form (and still visible) rather than
 * riding along invisibly under a list that no longer renders.
 */
export function formFromDraft(
	data: unknown,
	optionListIds: readonly string[] = [],
): CreateDecisionFormData {
	const raw = (typeof data === "object" && data !== null ? data : {}) as Record<string, unknown>;
	const form: CreateDecisionFormData = {
		title: str(raw.title),
		description: str(raw.description),
		dueDate: str(raw.dueDate),
		decisionType: raw.decisionType === "poll" ? "poll" : "vote",
		selectedOptionListId: str(raw.selectedOptionListId),
		selectedOptions: options(raw.selectedOptions),
		customOptions: options(raw.customOptions).filter((option) => option.title.trim()),
	};

	if (form.selectedOptionListId && !optionListIds.includes(form.selectedOptionListId)) {
		return {
			...form,
			selectedOptionListId: "",
			selectedOptions: [],
			customOptions: [
				...form.selectedOptions
					.filter((option) => option.selected && option.title.trim())
					.map((option) => ({ ...option, selected: false })),
				...form.customOptions,
			],
		};
	}
	return form;
}

/** What gets stored: the form, minus blank custom rows. */
export function draftData(form: CreateDecisionFormData): CreateDecisionFormData {
	return {
		...form,
		customOptions: form.customOptions.filter((option) => option.title.trim()),
	};
}

/** Options the draft would publish with — the picked list options plus the filled custom ones. */
export function draftOptionCount(form: CreateDecisionFormData): number {
	return (
		form.selectedOptions.filter((option) => option.selected && option.title.trim()).length +
		form.customOptions.filter((option) => option.title.trim()).length
	);
}

/**
 * The picker writes a local `YYYY-MM-DD` (DatePicker.tsx), which `new Date()`
 * would read as UTC midnight — the day before, anywhere west of Greenwich.
 */
function dueDateOf(value: string): Date | null {
	if (!value) return null;
	const local = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
	const date = local
		? new Date(Number(local[1]), Number(local[2]) - 1, Number(local[3]))
		: new Date(value);
	return Number.isNaN(date.getTime()) ? null : date;
}

/** The draft card's one-line summary: "Poll · 3 options · Due Dec 12". */
export function draftSummary(form: CreateDecisionFormData): string {
	const count = draftOptionCount(form);
	const parts = [
		form.decisionType === "poll" ? "Poll" : "Vote",
		count === 0 ? "No options yet" : count === 1 ? "1 option" : `${count} options`,
	];
	const due = dueDateOf(form.dueDate);
	if (due) {
		parts.push(`Due ${due.toLocaleDateString("en-US", { month: "short", day: "numeric" })}`);
	}
	return parts.join(" · ");
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "Saved just now" / "Saved 5 min ago" / "Saved 3 h ago" / "Saved yesterday" / "Saved Nov 3". */
export function savedAgo(updatedAt: string, now: Date = new Date()): string {
	const then = new Date(updatedAt);
	const elapsed = now.getTime() - then.getTime();
	if (Number.isNaN(elapsed)) return "Saved";
	if (elapsed < MINUTE) return "Saved just now";
	if (elapsed < HOUR) return `Saved ${Math.floor(elapsed / MINUTE)} min ago`;
	if (elapsed < DAY) return `Saved ${Math.floor(elapsed / HOUR)} h ago`;
	if (elapsed < 2 * DAY) return "Saved yesterday";
	return `Saved ${then.toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
}
