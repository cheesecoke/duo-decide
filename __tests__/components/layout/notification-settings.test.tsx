import * as React from "react";
import { render, screen, userEvent } from "@testing-library/react-native";

import {
	NotificationSettings,
	type NotificationSettingsProps,
} from "@/components/layout/notification-settings";
import { SettingsSheet } from "@/components/layout/settings-sheet";
import { DEFAULT_NOTIFICATION_PREFERENCES } from "@/lib/notification-preferences";
import { DEFAULT_PAIR } from "@/theme/pair-choice";

/**
 * The settings sheet's Notifications section. Pure, so everything is
 * assertable from props: the status line per permission state, the one
 * action each state offers, the four switches (on by default), and what a
 * press asks for. Roles and states are read off the node — `getByRole` does
 * not resolve this repo's mocked Pressable (see tab-bar.test.tsx).
 */

const TITLES = [
	"A new decision for you",
	"It's your turn",
	"A decision is made",
	"Deadline coming up",
];

function setup(props: Partial<NotificationSettingsProps> = {}) {
	const handlers = { onEnable: jest.fn(), onOpenSettings: jest.fn(), onToggle: jest.fn() };
	render(
		<NotificationSettings
			permission="granted"
			preferences={DEFAULT_NOTIFICATION_PREFERENCES}
			partnerName="Sam"
			{...handlers}
			{...props}
		/>,
	);
	return handlers;
}

describe("NotificationSettings", () => {
	it("draws four switches, every one on by default", () => {
		setup();
		for (const title of TITLES) {
			const row = screen.getByLabelText(title);
			expect(row.props.role).toBe("switch");
			expect(row.props.accessibilityState).toMatchObject({ checked: true });
		}
	});

	it("names the partner in the new-decision line", () => {
		setup();
		expect(screen.getByLabelText("A new decision for you").props.accessibilityHint).toBe(
			"When Sam starts one you can weigh in on",
		);
	});

	it("a press asks for that event, the other way", async () => {
		const handlers = setup({
			preferences: { ...DEFAULT_NOTIFICATION_PREFERENCES, deadline_approaching: false },
		});
		const user = userEvent.setup();

		expect(screen.getByLabelText("Deadline coming up").props.accessibilityState).toMatchObject({
			checked: false,
		});

		await user.press(screen.getByLabelText("It's your turn"));
		expect(handlers.onToggle).toHaveBeenLastCalledWith("round_progressed", false);

		await user.press(screen.getByLabelText("Deadline coming up"));
		expect(handlers.onToggle).toHaveBeenLastCalledWith("deadline_approaching", true);
	});

	it("granted: says On, and offers nothing to do", () => {
		setup();
		expect(screen.getByText("On this iPhone")).toBeTruthy();
		expect(screen.getByText("On")).toBeTruthy();
		expect(screen.queryByLabelText("Turn on notifications")).toBeNull();
		expect(screen.queryByLabelText("Open Settings")).toBeNull();
	});

	it("undetermined: 'Turn on notifications' shows iOS's dialog", async () => {
		const handlers = setup({ permission: "undetermined" });
		expect(screen.getByText("Not turned on yet")).toBeTruthy();
		expect(screen.getByText(/starts working once notifications are on/)).toBeTruthy();

		await userEvent.setup().press(screen.getByLabelText("Turn on notifications"));
		expect(handlers.onEnable).toHaveBeenCalledTimes(1);
		expect(handlers.onOpenSettings).not.toHaveBeenCalled();
	});

	it("undetermined and asking: the button holds", async () => {
		const handlers = setup({ permission: "undetermined", busy: true });
		const button = screen.getByLabelText("Turn on notifications");
		expect(button.props.accessibilityState).toMatchObject({ disabled: true, busy: true });
		await userEvent.setup().press(button);
		expect(handlers.onEnable).not.toHaveBeenCalled();
	});

	it("denied: says so, and 'Open Settings' is the way back", async () => {
		const handlers = setup({ permission: "denied" });
		expect(screen.getByText("Off in iOS Settings")).toBeTruthy();
		expect(screen.queryByLabelText("Turn on notifications")).toBeNull();

		await userEvent.setup().press(screen.getByLabelText("Open Settings"));
		expect(handlers.onOpenSettings).toHaveBeenCalledTimes(1);
		expect(handlers.onEnable).not.toHaveBeenCalled();
	});

	it("web: no device to turn on, and the switches still save", async () => {
		const handlers = setup({ permission: "unsupported" });
		expect(screen.getByText("In the iPhone app")).toBeTruthy();
		expect(screen.queryByLabelText("Turn on notifications")).toBeNull();
		expect(screen.queryByLabelText("Open Settings")).toBeNull();

		await userEvent.setup().press(screen.getByLabelText("A decision is made"));
		expect(handlers.onToggle).toHaveBeenCalledWith("decision_completed", false);
	});

	it("a failed save is announced", () => {
		setup({ error: "Couldn't save that. Try again in a moment." });
		expect(screen.getByText("Couldn't save that. Try again in a moment.").props.role).toBe("alert");
	});
});

describe("SettingsSheet — the Notifications section", () => {
	const SHEET = {
		userContext: {
			userId: "user-1",
			userName: "Chase",
			coupleId: "couple-1",
			partnerId: "user-2",
			partnerName: "Sam",
		},
		partnerEmail: "",
		inviting: false,
		error: null,
		pair: DEFAULT_PAIR,
		onPartnerEmailChange: jest.fn(),
		onPairChange: jest.fn(),
		onInvite: jest.fn(),
		onResendInvitation: jest.fn(),
		onCancelInvitation: jest.fn(),
		onChangePassword: jest.fn(),
		onSignOut: jest.fn(),
		onDeleteAccount: jest.fn(),
		onOpenPrivacy: jest.fn(),
		onOpenSupport: jest.fn(),
		onClose: jest.fn(),
	};

	it("is drawn when the header passes it, with the partner's name", () => {
		render(
			<SettingsSheet
				{...SHEET}
				notifications={{
					permission: "granted",
					preferences: DEFAULT_NOTIFICATION_PREFERENCES,
					onEnable: jest.fn(),
					onOpenSettings: jest.fn(),
					onToggle: jest.fn(),
				}}
			/>,
		);
		expect(screen.getByText("Notifications")).toBeTruthy();
		expect(screen.getByLabelText("A new decision for you").props.accessibilityHint).toContain("Sam");
	});

	it("is not drawn without it", () => {
		render(<SettingsSheet {...SHEET} />);
		expect(screen.queryByText("Notifications")).toBeNull();
	});
});
