import * as React from "react";
import { render, screen, userEvent } from "@testing-library/react-native";

import {
	NOTIFICATION_PROMPT_TITLE,
	NotificationPrompt,
	type NotificationPromptProps,
} from "@/components/notifications/notification-prompt";

/**
 * The push pre-prompt. Behaviour and accessibility only: which button does
 * what, that the copy is about the couple, and that nothing can be pressed
 * twice while iOS's own dialog is up. NativeWind is off under jest.
 */
function setup(props: Partial<NotificationPromptProps> = {}) {
	const handlers = { onAccept: jest.fn(), onDecline: jest.fn() };
	render(<NotificationPrompt partnerName="Sam" {...handlers} {...props} />);
	return handlers;
}

describe("NotificationPrompt", () => {
	it("asks about the couple's turn-taking, by name", () => {
		setup();
		expect(NOTIFICATION_PROMPT_TITLE).toBe("Know when it's your turn");
		expect(screen.getByText(/when Sam needs you/)).toBeTruthy();
		expect(screen.getByText("It's your turn")).toBeTruthy();
		expect(screen.getByText(/in Settings, any time/)).toBeTruthy();
	});

	it("falls back to 'your partner' without a name", () => {
		setup({ partnerName: "  " });
		expect(screen.getByText(/when your partner needs you/)).toBeTruthy();
	});

	it("offers exactly a yes and a not now, each calling its own handler", async () => {
		const handlers = setup();
		const user = userEvent.setup();

		await user.press(screen.getByLabelText("Turn on notifications"));
		expect(handlers.onAccept).toHaveBeenCalledTimes(1);
		expect(handlers.onDecline).not.toHaveBeenCalled();

		await user.press(screen.getByLabelText("Not now"));
		expect(handlers.onDecline).toHaveBeenCalledTimes(1);
		expect(handlers.onAccept).toHaveBeenCalledTimes(1);
	});

	it("holds both buttons while iOS is asking", async () => {
		const handlers = setup({ busy: true });
		const yes = screen.getByLabelText("Turn on notifications");
		const no = screen.getByLabelText("Not now");

		expect(yes.props.accessibilityState).toMatchObject({ disabled: true, busy: true });
		expect(no.props.accessibilityState).toMatchObject({ disabled: true });
		expect(screen.getByText("One moment…")).toBeTruthy();

		const user = userEvent.setup();
		await user.press(yes);
		await user.press(no);
		expect(handlers.onAccept).not.toHaveBeenCalled();
		expect(handlers.onDecline).not.toHaveBeenCalled();
	});

	it("draws the two of you, not one alone", () => {
		setup();
		expect(screen.getByLabelText(/Fish.*you/)).toBeTruthy();
		expect(screen.getByLabelText(/Goose.*Sam/)).toBeTruthy();
	});
});
