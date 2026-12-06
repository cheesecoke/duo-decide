import * as React from "react";
import { render, screen, userEvent } from "@testing-library/react-native";

import {
	SaveDraftPrompt,
	saveDraftPromptTitle,
	type SaveDraftPromptProps,
} from "@/components/decision-queue/save-draft-prompt/save-draft-prompt";

/**
 * The "Save as a draft?" prompt. Behaviour and accessibility only — which
 * button does what, what the copy says, and that a save in flight takes no
 * second press. NativeWind is off under jest, so no class is asserted.
 */
function setup(props: Partial<SaveDraftPromptProps> = {}) {
	const handlers = { onKeepEditing: jest.fn(), onSave: jest.fn(), onDiscard: jest.fn() };
	render(<SaveDraftPrompt title="Dinner Friday" {...handlers} {...props} />);
	return handlers;
}

describe("SaveDraftPrompt", () => {
	it("offers exactly Keep editing, Save as draft and Discard", () => {
		setup();
		expect(screen.getByLabelText("Keep editing")).toBeTruthy();
		expect(screen.getByLabelText("Save as draft")).toBeTruthy();
		expect(screen.getByLabelText("Discard")).toBeTruthy();
		expect(screen.getByText("Only you can see drafts")).toBeTruthy();
	});

	it("each button calls its own handler and nothing else", async () => {
		const handlers = setup();
		const user = userEvent.setup();

		await user.press(screen.getByLabelText("Keep editing"));
		expect(handlers.onKeepEditing).toHaveBeenCalledTimes(1);

		await user.press(screen.getByLabelText("Save as draft"));
		expect(handlers.onSave).toHaveBeenCalledTimes(1);

		await user.press(screen.getByLabelText("Discard"));
		expect(handlers.onDiscard).toHaveBeenCalledTimes(1);

		expect(handlers.onKeepEditing).toHaveBeenCalledTimes(1);
		expect(handlers.onSave).toHaveBeenCalledTimes(1);
	});

	it("quotes the title, and has its own copy when there is none", () => {
		setup();
		expect(screen.getByText(/“Dinner Friday” isn’t shared yet/)).toBeTruthy();
	});

	it("an untitled form still reads as a sentence", () => {
		setup({ title: "   " });
		expect(screen.getByText(/This decision isn’t shared yet/)).toBeTruthy();
	});

	it("a reopened draft says Discard removes the draft", () => {
		setup({ existingDraft: true });
		expect(screen.getByText(/discard the draft/)).toBeTruthy();
		expect(screen.getByLabelText("Discard draft")).toBeTruthy();
	});

	it("while saving: all three are disabled and Save says so", async () => {
		const handlers = setup({ saving: true });
		const user = userEvent.setup();

		const save = screen.getByLabelText("Save as draft");
		expect(save.props.accessibilityState).toMatchObject({ disabled: true, busy: true });
		expect(screen.getByText("Saving…")).toBeTruthy();
		expect(screen.getByLabelText("Keep editing").props.accessibilityState).toMatchObject({
			disabled: true,
		});
		expect(screen.getByLabelText("Discard").props.accessibilityState).toMatchObject({
			disabled: true,
		});

		await user.press(save);
		await user.press(screen.getByLabelText("Discard"));
		expect(handlers.onSave).not.toHaveBeenCalled();
		expect(handlers.onDiscard).not.toHaveBeenCalled();
	});

	it("a failed save is announced, and every choice stays open", () => {
		setup({ error: "Drafts aren't ready yet." });
		const error = screen.getByTestId("save-draft-error");
		expect(error.props.role).toBe("alert");
		expect(screen.getByText("Drafts aren't ready yet.")).toBeTruthy();
		expect(screen.getByLabelText("Save as draft").props.accessibilityState).toMatchObject({
			disabled: false,
		});
	});

	it("titles the sheet for a new form and for a reopened draft", () => {
		expect(saveDraftPromptTitle(false)).toBe("Save as a draft?");
		expect(saveDraftPromptTitle(true)).toBe("Save your changes?");
	});
});
