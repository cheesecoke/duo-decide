import * as React from "react";
import { View } from "react-native";

import { Button } from "@/components/ui/reusables/button/button";
import { FieldLabel } from "@/components/ui/reusables/field/field";
import { Caption } from "@/components/ui/reusables/headline/headline";
import { SwitchRow } from "@/components/ui/reusables/switch/switch";
import { Text } from "@/components/ui/reusables/text/text";
import { cn } from "@/lib/utils";
import {
	eventCopy,
	NOTIFICATION_EVENTS,
	type NotificationEvent,
	type NotificationPreferences,
	type PushPermission,
} from "@/lib/notification-preferences";

/**
 * NotificationSettings — the "Notifications" section of the settings sheet.
 *
 * Two parts, in the order a person needs them:
 *
 * 1. **This iPhone** — a status slab saying whether iOS will show Duo's
 *    notifications at all, with the one action that changes it: "Turn on
 *    notifications" when iOS has never asked (it shows iOS's dialog), "Open
 *    Settings" when the answer was no (only iOS Settings can undo that).
 *    On web there is nothing to turn on, and the slab says where they go.
 * 2. **The four events**, one switch each, all on by default. They are the
 *    account's choices, saved on the profile, so they stay live while the
 *    device is off: a person can pick what they want before saying yes.
 *
 * Pure, like `SettingsSheet`: `Header` reads `useNotifications()` and passes
 * it down.
 */

type NotificationSettingsProps = {
	permission: PushPermission;
	preferences: NotificationPreferences;
	/** Named in the "new decision" line. */
	partnerName?: string | null;
	/** iOS's dialog is up, or a save is in flight. */
	busy?: boolean;
	/** Why the last switch did not save. */
	error?: string | null;
	/** Undetermined: show iOS's dialog. */
	onEnable: () => void;
	/** Denied: open Duo's page in iOS Settings. */
	onOpenSettings: () => void;
	onToggle: (event: NotificationEvent, on: boolean) => void;
};

/** The settings sheet's `.listpick` slab, as `StatusRow` there draws it. */
const ROW_CLASS =
	"flex-row items-center justify-between gap-2 rounded-field bg-surface-2 px-3.5 py-3";
const ROW_TEXT_CLASS = "text-row font-medium text-ink";
const BUTTON_LABEL_CLASS = "text-[16px] font-semibold leading-[22px]";

/** What the status slab says for each state. */
function statusCopy(permission: PushPermission): { label: string; status: string } {
	switch (permission) {
		case "granted":
			return { label: "On this iPhone", status: "On" };
		case "denied":
			return { label: "On this iPhone", status: "Off in iOS Settings" };
		case "undetermined":
			return { label: "On this iPhone", status: "Not turned on yet" };
		case "unsupported":
			return { label: "Notifications", status: "In the iPhone app" };
	}
}

function NotificationSettings({
	permission,
	preferences,
	partnerName = null,
	busy = false,
	error = null,
	onEnable,
	onOpenSettings,
	onToggle,
}: NotificationSettingsProps) {
	const { label, status } = statusCopy(permission);

	return (
		<View className="gap-1.5" testID="notification-settings">
			<FieldLabel>Notifications</FieldLabel>

			<View className="gap-1.5">
				<View className={ROW_CLASS} testID="notification-status">
					<Text className={cn(ROW_TEXT_CLASS, "shrink")}>{label}</Text>
					<Text className={cn(ROW_TEXT_CLASS, "shrink text-right text-ink-2")}>{status}</Text>
				</View>

				{permission === "undetermined" ? (
					<Button
						size="default"
						className="h-12 w-full rounded-button"
						accessibilityLabel="Turn on notifications"
						accessibilityState={{ disabled: busy, busy }}
						disabled={busy}
						onPress={onEnable}
					>
						<Text className={cn(BUTTON_LABEL_CLASS, "text-cta-fg")}>
							{busy ? "One moment…" : "Turn on notifications"}
						</Text>
					</Button>
				) : permission === "denied" ? (
					<Button
						variant="secondary"
						size="default"
						className="h-12 w-full rounded-button"
						accessibilityLabel="Open Settings"
						accessibilityHint="Opens Duo in iOS Settings, where notifications can be turned on"
						onPress={onOpenSettings}
					>
						<Text className={cn(BUTTON_LABEL_CLASS, "text-ink")}>Open Settings</Text>
					</Button>
				) : null}

				{permission === "unsupported" ? (
					<Caption className="text-ink-2">
						Duo sends notifications to the iPhone app. What you pick here applies there.
					</Caption>
				) : permission !== "granted" ? (
					<Caption className="text-ink-2">
						What you pick below is saved, and starts working once notifications are on.
					</Caption>
				) : null}

				{NOTIFICATION_EVENTS.map((event) => {
					const copy = eventCopy(event, partnerName);
					return (
						<SwitchRow
							key={event}
							testID={`notification-toggle-${event}`}
							checked={preferences[event]}
							onCheckedChange={(on) => onToggle(event, on)}
							accessibilityLabel={copy.title}
							detail={copy.detail}
						/>
					);
				})}

				{error ? (
					<Caption role="alert" className="text-destructive">
						{error}
					</Caption>
				) : null}
			</View>
		</View>
	);
}

export { NotificationSettings, statusCopy };
export type { NotificationSettingsProps };
