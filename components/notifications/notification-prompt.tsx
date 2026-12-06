import * as React from "react";
import { View } from "react-native";
import { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";

import { AnimatedView } from "@/components/ui/reusables/animated/animated";
import { Button } from "@/components/ui/reusables/button/button";
import { Character } from "@/components/ui/reusables/character/character";
import { Body, Caption } from "@/components/ui/reusables/headline/headline";
import { Text } from "@/components/ui/reusables/text/text";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { cn } from "@/lib/utils";
import { DUR } from "@/theme/motion";

/**
 * NotificationPrompt — the pre-prompt: Duo's own sheet, shown once, after a
 * person's first create or vote, before iOS's system dialog.
 *
 * iOS lets an app show its permission dialog exactly once; a "Don't Allow"
 * there can only be undone in iOS Settings. So the system dialog only ever
 * follows a yes here, and the yes is asked at the moment it makes sense —
 * right after you have put something in your partner's hands, or they in
 * yours — with the one reason that matters to a couple: you will know when
 * it is your turn, and nobody has to chase anybody.
 *
 * Pure: `context/notifications-provider.tsx` shows it in the `BottomDrawer`,
 * asks iOS on `onAccept`, and stamps `notification_prompt_seen_at` on either
 * answer. The scrim and the close circle are "Not now". `busy` holds both
 * buttons while iOS's dialog is up.
 */

/** The sheet's title — the provider hands it to `showDrawer`. */
const NOTIFICATION_PROMPT_TITLE = "Know when it's your turn";

type NotificationPromptProps = {
	/** Named in the copy when there is one. */
	partnerName?: string | null;
	busy?: boolean;
	onAccept(): void;
	onDecline(): void;
};

const BUTTON_CLASS = "h-14 w-full rounded-button";
const LABEL_CLASS = "text-[16px] font-semibold leading-[22px]";

/** What Duo will say, in the words the Settings toggles use. */
const WHAT_YOU_HEAR = ["A new decision for you", "It's your turn", "A decision is made"];

function NotificationPrompt({
	partnerName = null,
	busy = false,
	onAccept,
	onDecline,
}: NotificationPromptProps) {
	const them = partnerName?.trim() || "your partner";

	// It arrives in a sheet that has just risen; the body eases up after it
	// rather than popping. Reduce Motion lands it at once.
	const reducedMotion = useReducedMotion();
	const progress = useSharedValue(reducedMotion ? 1 : 0);
	React.useEffect(() => {
		progress.value = reducedMotion ? 1 : withTiming(1, { duration: DUR.reveal });
	}, [progress, reducedMotion]);
	const style = useAnimatedStyle(
		() => ({ opacity: progress.value, transform: [{ translateY: (1 - progress.value) * 8 }] }),
		[progress],
	);

	return (
		<AnimatedView testID="notification-prompt" style={style} className="gap-5 px-1 pb-2 pt-1">
			{/* tokens.md §9: the two of you, never one alone. */}
			<View className="flex-row items-end justify-center gap-1.5">
				<Character kind="fish" size={96} name="you" />
				<Character kind="goose" size={96} name={them} />
			</View>

			<View className="gap-3">
				<Body className="text-ink-2">
					{`Duo can give you a nudge when ${them} needs you, so nothing sits waiting and nobody has to chase.`}
				</Body>
				<View className="gap-1.5">
					{WHAT_YOU_HEAR.map((line) => (
						<View key={line} className="flex-row items-center gap-2.5">
							<View className="h-2 w-2 rounded-chip bg-person-a-base" />
							<Text className="text-row font-medium text-ink">{line}</Text>
						</View>
					))}
				</View>
				<Caption className="text-ink-2">Pick which ones in Settings, any time.</Caption>
			</View>

			<View className="gap-3">
				<Button
					className={BUTTON_CLASS}
					accessibilityLabel="Turn on notifications"
					accessibilityState={{ disabled: busy, busy }}
					disabled={busy}
					onPress={onAccept}
				>
					<Text className={cn(LABEL_CLASS, "text-cta-fg")}>
						{busy ? "One moment…" : "Turn on notifications"}
					</Text>
				</Button>

				<Button
					variant="secondary"
					className={BUTTON_CLASS}
					accessibilityLabel="Not now"
					accessibilityState={{ disabled: busy }}
					disabled={busy}
					onPress={onDecline}
				>
					<Text className={cn(LABEL_CLASS, "text-ink-2")}>Not now</Text>
				</Button>
			</View>
		</AnimatedView>
	);
}

export { NOTIFICATION_PROMPT_TITLE, NotificationPrompt };
export type { NotificationPromptProps };
