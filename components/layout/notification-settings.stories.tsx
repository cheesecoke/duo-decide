import * as React from "react";
import { View } from "react-native";

import type { Meta, StoryObj } from "@storybook/react-native-web-vite";

import { NotificationSettings } from "@/components/layout/notification-settings";
import {
	DEFAULT_NOTIFICATION_PREFERENCES,
	type NotificationPreferences,
	type PushPermission,
} from "@/lib/notification-preferences";

/**
 * NotificationSettings — the settings sheet's "Notifications" section.
 *
 * What to look for:
 *
 * - **On by default.** Every switch is on in every story that does not say
 *   otherwise: partners hear from each other unless they choose not to.
 * - **The status slab has one action at most**: "Turn on notifications" when
 *   iOS has never asked, "Open Settings" when it was told no, none when it
 *   is on. The web build has no push, and says where it goes instead.
 * - **The switches stay live while the device is off**: they are the
 *   account's choices, and the caption says they wait for the device.
 * - `Live` owns its state: flip a switch, turn the device on.
 */
const HANDLERS = { onEnable: () => {}, onOpenSettings: () => {}, onToggle: () => {} };

const meta = {
	title: "Shell/NotificationSettings",
	component: NotificationSettings,
	parameters: { layout: "fullscreen" },
	decorators: [
		(Story) => (
			<View className="w-[390px] self-center rounded-card bg-surface px-5 py-4">
				<Story />
			</View>
		),
	],
	args: {
		permission: "granted",
		preferences: DEFAULT_NOTIFICATION_PREFERENCES,
		partnerName: "Sam",
		...HANDLERS,
	},
} satisfies Meta<typeof NotificationSettings>;

export default meta;

type Story = StoryObj<typeof meta>;

/** iOS allows it: "On", and the four switches. */
export const On: Story = {};

/** iOS has never asked: the one button shows iOS's dialog. */
export const NotYetEnabled: Story = {
	name: "Not yet enabled",
	args: { permission: "undetermined" },
};

/** iOS's dialog is up. */
export const Enabling: Story = { args: { permission: "undetermined", busy: true } };

/** Told no: only iOS Settings can undo it. */
export const OffInIosSettings: Story = {
	name: "Off in iOS Settings",
	args: { permission: "denied" },
};

/** The web app: no push here, the choices apply to the iPhone app. */
export const Web: Story = { args: { permission: "unsupported" } };

/** Some events turned off. */
export const SomeOff: Story = {
	name: "Some off",
	args: {
		preferences: {
			...DEFAULT_NOTIFICATION_PREFERENCES,
			deadline_approaching: false,
			decision_completed: false,
		},
	},
};

/** No partner linked yet: "your partner" in the first switch's line. */
export const NoPartner: Story = { name: "No partner", args: { partnerName: null } };

/** A switch did not save (migration 030 not applied yet): it moved back, and says so. */
export const SaveFailed: Story = {
	name: "Save failed",
	args: { error: "Couldn't save that. Try again in a moment." },
};

function LiveSettings() {
	const [permission, setPermission] = React.useState<PushPermission>("undetermined");
	const [preferences, setPreferences] = React.useState<NotificationPreferences>(
		DEFAULT_NOTIFICATION_PREFERENCES,
	);
	return (
		<NotificationSettings
			permission={permission}
			preferences={preferences}
			partnerName="Sam"
			onEnable={() => setPermission("granted")}
			onOpenSettings={() => {}}
			onToggle={(event, on) => setPreferences((current) => ({ ...current, [event]: on }))}
		/>
	);
}

/** Flip the switches; "Turn on notifications" plays iOS saying yes. */
export const Live: Story = { render: () => <LiveSettings /> };
