import type { CreateDecisionFormData } from "@/components/decision-queue/CreateDecisionForm";
import {
	draftData,
	draftSummary,
	EMPTY_DECISION_FORM,
	formFromDraft,
	isFormDirty,
	savedAgo,
} from "@/lib/decision-draft-form";

const form = (over: Partial<CreateDecisionFormData> = {}): CreateDecisionFormData => ({
	...EMPTY_DECISION_FORM,
	...over,
});
const opt = (id: string, title: string, selected = false) => ({ id, title, selected });

describe("isFormDirty", () => {
	it.each<[string, Partial<CreateDecisionFormData>]>([
		["a title", { title: "Dinner" }],
		["a description", { description: "Somewhere new" }],
		["a due date", { dueDate: "2026-12-12" }],
		["the type switched to poll", { decisionType: "poll" }],
		["a list picked", { selectedOptionListId: "list-1" }],
		["a list option picked", { selectedOptions: [opt("o1", "Tacos", true)] }],
		["a filled custom option", { customOptions: [opt("c1", "Tacos")] }],
	])("counts %s as input", (_, over) => {
		expect(isFormDirty(form(over))).toBe(true);
	});

	it.each<[string, Partial<CreateDecisionFormData>]>([
		["the blank form", {}],
		["whitespace in the text fields", { title: "  ", description: "\n" }],
		["blank custom rows", { customOptions: [opt("c1", ""), opt("c2", "  ")] }],
		["list options shown but none picked", { selectedOptions: [opt("o1", "Tacos")] }],
	])("does not count %s", (_, over) => {
		expect(isFormDirty(form(over))).toBe(false);
	});

	it("measures against the baseline it opened with", () => {
		const draft = form({ title: "Trip", customOptions: [opt("c1", "Lisbon")] });
		expect(isFormDirty(draft, draft)).toBe(false);
		expect(isFormDirty({ ...draft, title: "Trip " }, draft)).toBe(false);
		expect(isFormDirty({ ...draft, title: "Trip!" }, draft)).toBe(true);
		expect(isFormDirty(EMPTY_DECISION_FORM, draft)).toBe(true);
	});
});

describe("formFromDraft", () => {
	it("round-trips a saved form", () => {
		const saved = form({
			title: "Trip",
			description: "Warm",
			dueDate: "2026-12-12",
			decisionType: "poll",
			selectedOptionListId: "list-1",
			selectedOptions: [opt("o1", "Tacos", true), opt("o2", "Ramen")],
			customOptions: [opt("c1", "Lisbon")],
		});
		expect(formFromDraft(JSON.parse(JSON.stringify(saved)), ["list-1"])).toEqual(saved);
	});

	it("falls back to the blank form for anything missing or malformed", () => {
		expect(formFromDraft(null)).toEqual(EMPTY_DECISION_FORM);
		expect(formFromDraft("nope")).toEqual(EMPTY_DECISION_FORM);
		expect(
			formFromDraft({
				title: 42,
				decisionType: "ranked",
				customOptions: [null, { title: "Tacos" }, { title: "" }],
			}),
		).toEqual(form({ customOptions: [{ id: "draft-0", title: "Tacos", selected: false }] }));
	});

	it("moves the picks of a deleted option list into the custom options", () => {
		const saved = form({
			selectedOptionListId: "gone",
			selectedOptions: [opt("o1", "Tacos", true), opt("o2", "Ramen")],
			customOptions: [opt("c1", "Pho")],
		});
		expect(formFromDraft(saved, ["other"])).toEqual(
			form({ customOptions: [opt("o1", "Tacos"), opt("c1", "Pho")] }),
		);
	});
});

describe("draftData", () => {
	it("drops blank custom rows and keeps everything else as typed", () => {
		const typed = form({ title: " Trip ", customOptions: [opt("c1", "Lisbon"), opt("c2", " ")] });
		expect(draftData(typed)).toEqual({ ...typed, customOptions: [opt("c1", "Lisbon")] });
	});
});

describe("draftSummary", () => {
	it.each<[Partial<CreateDecisionFormData>, string]>([
		[{}, "Vote · No options yet"],
		[{ decisionType: "poll", customOptions: [opt("c1", "Lisbon")] }, "Poll · 1 option"],
		[
			{
				selectedOptions: [opt("o1", "Tacos", true), opt("o2", "Ramen")],
				customOptions: [opt("c1", "Pho"), opt("c2", "")],
				dueDate: "2026-12-12",
			},
			"Vote · 2 options · Due Dec 12",
		],
	])("%j → %s", (over, expected) => {
		expect(draftSummary(form(over))).toBe(expected);
	});

	it("reads the picker's date as a local day, not UTC midnight", () => {
		expect(draftSummary(form({ dueDate: "2026-01-01" }))).toContain("Due Jan 1");
	});
});

describe("savedAgo", () => {
	const now = new Date("2026-12-05T12:00:00Z");
	const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();

	it.each<[number, string]>([
		[10_000, "Saved just now"],
		[5 * 60_000, "Saved 5 min ago"],
		[3 * 3_600_000, "Saved 3 h ago"],
		[30 * 3_600_000, "Saved yesterday"],
	])("%i ms → %s", (ms, expected) => {
		expect(savedAgo(ago(ms), now)).toBe(expected);
	});

	it("names the day once it is older than yesterday", () => {
		expect(savedAgo(ago(5 * 86_400_000), now)).toMatch(/^Saved [A-Z][a-z]{2} \d{1,2}$/);
	});

	it("survives a malformed timestamp", () => {
		expect(savedAgo("not a date", now)).toBe("Saved");
	});
});
