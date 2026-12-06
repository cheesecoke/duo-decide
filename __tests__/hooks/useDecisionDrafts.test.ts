import { act, renderHook, waitFor } from "@testing-library/react-native";

import { EMPTY_DECISION_FORM } from "@/lib/decision-draft-form";
import { useDecisionDrafts } from "@/hooks/decision-queue/useDecisionDrafts";
import { deleteDecisionDraft, getMyDrafts, saveDecisionDraft } from "@/lib/decision-drafts";

jest.mock("@/lib/decision-drafts", () => ({
	DRAFTS_NOT_READY: "Drafts aren't ready yet. Try again after the next update.",
	getMyDrafts: jest.fn(),
	saveDecisionDraft: jest.fn(),
	deleteDecisionDraft: jest.fn(),
}));

const mockGet = getMyDrafts as jest.Mock;
const mockSave = saveDecisionDraft as jest.Mock;
const mockDelete = deleteDecisionDraft as jest.Mock;

const row = (id: string, title: string, updated_at = "2026-12-05T10:00:00Z") => ({
	id,
	user_id: "user-1",
	data: { ...EMPTY_DECISION_FORM, title },
	created_at: updated_at,
	updated_at,
});

beforeEach(() => {
	mockGet
		.mockReset()
		.mockResolvedValue({ data: [row("d1", "Trip"), row("d2", "Dinner")], error: null });
	mockSave.mockReset();
	mockDelete.mockReset().mockResolvedValue({ data: null, error: null });
});

async function mount(onError = jest.fn()) {
	const hook = renderHook(() => useDecisionDrafts("user-1", onError));
	await waitFor(() => expect(hook.result.current.loading).toBe(false));
	return { ...hook, onError };
}

describe("useDecisionDrafts", () => {
	it("loads the signed-in author's drafts", async () => {
		const { result } = await mount();
		expect(mockGet).toHaveBeenCalledWith("user-1");
		expect(result.current.drafts.map((d) => d.id)).toEqual(["d1", "d2"]);
		expect(result.current.drafts[0].updatedAt).toBe("2026-12-05T10:00:00Z");
	});

	it("loads nothing for a signed-out screen", () => {
		renderHook(() => useDecisionDrafts(null, jest.fn()));
		expect(mockGet).not.toHaveBeenCalled();
	});

	it("before migration 028 there are just no drafts — no error banner", async () => {
		mockGet.mockResolvedValue({
			data: null,
			error: "Drafts aren't ready yet. Try again after the next update.",
		});
		const { result, onError } = await mount();
		expect(result.current.drafts).toEqual([]);
		expect(onError).not.toHaveBeenCalled();
	});

	it("any other load failure is reported", async () => {
		mockGet.mockResolvedValue({ data: null, error: "network down" });
		const { onError } = await mount();
		expect(onError).toHaveBeenCalledWith("network down");
	});

	it("a new draft goes to the top of the list", async () => {
		mockSave.mockResolvedValue({ data: row("d3", "Movie"), error: null });
		const { result } = await mount();

		let failed: string | null = "unset";
		await act(async () => {
			failed = await result.current.saveDraft({ ...EMPTY_DECISION_FORM, title: "Movie" });
		});

		expect(failed).toBeNull();
		expect(mockSave).toHaveBeenCalledWith(
			"user-1",
			expect.objectContaining({ title: "Movie" }),
			undefined,
		);
		expect(result.current.drafts.map((d) => d.id)).toEqual(["d3", "d1", "d2"]);
	});

	it("saving over a draft replaces it and moves it to the top", async () => {
		mockSave.mockResolvedValue({
			data: row("d2", "Dinner Friday", "2026-12-05T11:00:00Z"),
			error: null,
		});
		const { result } = await mount();

		await act(async () => {
			await result.current.saveDraft({ ...EMPTY_DECISION_FORM, title: "Dinner Friday" }, "d2");
		});

		expect(result.current.drafts.map((d) => d.id)).toEqual(["d2", "d1"]);
	});

	it("a failed save resolves to the error and changes nothing", async () => {
		mockSave.mockResolvedValue({ data: null, error: "nope" });
		const { result } = await mount();

		let failed: string | null = null;
		await act(async () => {
			failed = await result.current.saveDraft(EMPTY_DECISION_FORM);
		});

		expect(failed).toBe("nope");
		expect(result.current.drafts.map((d) => d.id)).toEqual(["d1", "d2"]);
	});

	it("removes a draft at once", async () => {
		const { result } = await mount();
		await act(async () => {
			await result.current.removeDraft("d1");
		});
		expect(mockDelete).toHaveBeenCalledWith("d1");
		expect(result.current.drafts.map((d) => d.id)).toEqual(["d2"]);
	});

	it("a failed delete puts the draft back where it was, and says so", async () => {
		mockDelete.mockResolvedValue({ data: null, error: "offline" });
		const { result, onError } = await mount();
		await act(async () => {
			await result.current.removeDraft("d1");
		});
		expect(onError).toHaveBeenCalledWith("offline");
		expect(result.current.drafts.map((d) => d.id)).toEqual(["d1", "d2"]);
	});
});
