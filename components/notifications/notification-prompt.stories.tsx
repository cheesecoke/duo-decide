import * as React from "react";
import { View } from "react-native";

import type { Meta, StoryObj } from "@storybook/react-native-web-vite";

import {
	NOTIFICATION_PROMPT_TITLE,
	NotificationPrompt,
} from "@/components/notifications/notification-prompt";
import { Title } from "@/components/ui/reusables/headline/headline";

/**
 * NotificationPrompt — Duo's pre-prompt, shown once after a person's first
 * create or vote. Drawn here in the sheet's surface with the sheet's title;
 * in the app it is the body of `BottomDrawer`.
 *
 * Only "Turn on notifications" leads to iOS's own dialog. "Not now", the
 * scrim and the close circle all mean not now, and Settings is the way back.
 */
const meta = {
	title: "Notifications/NotificationPrompt",
	component: NotificationPrompt,
	args: { partnerName: "Sam", onAccept: () => {}, onDecline: () => {} },
	decorators: [
		(Story) => (
			<View className="w-full max-w-md gap-4 self-center rounded-sheet bg-surface p-5">
				<Title>{NOTIFICATION_PROMPT_TITLE}</Title>
				<Story />
			</View>
		),
	],
} satisfies Meta<typeof NotificationPrompt>;

export default meta;

type Story = StoryObj<typeof meta>;

/** With a partner linked: the copy names them. */
export const WithPartner: Story = { name: "With partner" };

/** No partner yet (or the name has not loaded): "your partner". */
export const NoPartnerName: Story = { name: "No partner name", args: { partnerName: null } };

/** iOS's dialog is up: both buttons hold until it answers. */
export const Asking: Story = { args: { busy: true } };
