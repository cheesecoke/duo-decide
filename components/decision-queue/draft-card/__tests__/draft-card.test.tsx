import * as React from "react";
import { act, render, screen, userEvent } from "@testing-library/react-native";

import { DraftCard, DraftsSection } from "@/components/decision-queue/draft-card/draft-card";
import { DUR } from "@/theme/motion";

jest.mock("@/hooks/useReducedMotion", () => ({ useReducedMotion: jest.fn(() => false) }));

/**
 * A draft in the queue. Behaviour and accessibility: it is marked as a draft,
 * the open target and the trash are two separate labelled controls, and the
 * section is absent when there is nothing in it.
 */
const draft = {
	title: "Anniversary trip",
	summary: "Poll · 3 options · Due Dec 12",
	savedLabel: "Saved 5 min ago",
};

describe("DraftCard", () => {
	it("is marked as a draft and says what is in it", () => {
		render(<DraftCard {...draft} onOpen={jest.fn()} onDiscard={jest.fn()} />);
		expect(screen.getByTestId("draft-badge")).toBeTruthy();
		expect(screen.getByText("Draft")).toBeTruthy();
		expect(screen.getByText("Anniversary trip")).toBeTruthy();
		expect(screen.getByText("Poll · 3 options · Due Dec 12")).toBeTruthy();
		expect(screen.getByText("Saved 5 min ago")).toBeTruthy();
	});

	it("opens and discards through two separate, labelled controls", async () => {
		const onOpen = jest.fn();
		const onDiscard = jest.fn();
		render(<DraftCard {...draft} onOpen={onOpen} onDiscard={onDiscard} />);
		const user = userEvent.setup();

		const open = screen.getByLabelText("Continue draft: Anniversary trip");
		expect(open.props.accessibilityHint).toMatch(/finish and send/);
		await user.press(open);
		expect(onOpen).toHaveBeenCalledTimes(1);
		expect(onDiscard).not.toHaveBeenCalled();

		await user.press(screen.getByLabelText("Discard draft: Anniversary trip"));
		expect(onDiscard).toHaveBeenCalledTimes(1);
		expect(onOpen).toHaveBeenCalledTimes(1);
	});

	it("an untitled draft is still nameable", () => {
		render(<DraftCard {...draft} title="  " onOpen={jest.fn()} onDiscard={jest.fn()} />);
		expect(screen.getByText("Untitled decision")).toBeTruthy();
		expect(screen.getByLabelText("Continue draft: Untitled decision")).toBeTruthy();
		expect(screen.getByLabelText("Discard draft: Untitled decision")).toBeTruthy();
	});
});

describe("DraftsSection", () => {
	beforeEach(() => jest.useFakeTimers());
	afterEach(() => jest.useRealTimers());

	const drafts = [
		{ id: "a", ...draft },
		{ id: "b", ...draft, title: "Dinner Friday", summary: "Vote · No options yet" },
	];

	it("renders nothing at all without drafts", () => {
		render(<DraftsSection drafts={[]} onOpen={jest.fn()} onDiscard={jest.fn()} />);
		expect(screen.queryByTestId("drafts-section")).toBeNull();
		expect(screen.queryByText("Drafts")).toBeNull();
	});

	it("heads the list with its count and who can see it", () => {
		render(<DraftsSection drafts={drafts} onOpen={jest.fn()} onDiscard={jest.fn()} />);
		expect(screen.getByText("Drafts")).toBeTruthy();
		expect(screen.getByText("2")).toBeTruthy();
		expect(screen.getByText("Only you can see these")).toBeTruthy();
		expect(screen.getAllByTestId("draft-card")).toHaveLength(2);
	});

	it("passes the draft's id to open and discard", async () => {
		jest.useRealTimers();
		const onOpen = jest.fn();
		const onDiscard = jest.fn();
		render(<DraftsSection drafts={drafts} onOpen={onOpen} onDiscard={onDiscard} />);
		const user = userEvent.setup();

		await user.press(screen.getByLabelText("Continue draft: Dinner Friday"));
		expect(onOpen).toHaveBeenCalledWith("b");
		await user.press(screen.getByLabelText("Discard draft: Anniversary trip"));
		expect(onDiscard).toHaveBeenCalledWith("a");
	});

	it("a leaving draft goes inert at once, then reports it has left", () => {
		const onLeft = jest.fn();
		render(
			<DraftsSection
				drafts={drafts}
				leavingIds={["a"]}
				onOpen={jest.fn()}
				onDiscard={jest.fn()}
				onLeft={onLeft}
			/>,
		);
		expect(
			screen.getByTestId("draft-leave-a", { includeHiddenElements: true }).props.pointerEvents,
		).toBe("none");
		expect(screen.getByTestId("draft-leave-b").props.pointerEvents).toBe("auto");

		act(() => jest.advanceTimersByTime(DUR.base));
		expect(onLeft).toHaveBeenCalledWith("a");
		expect(onLeft).toHaveBeenCalledTimes(1);
	});
});
