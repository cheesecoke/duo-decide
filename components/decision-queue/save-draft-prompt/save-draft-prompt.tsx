import * as React from "react";
import { View } from "react-native";
import { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";

import { LockGlyph } from "@/components/decision-queue/decision-card/glyphs";
import { AnimatedView } from "@/components/ui/reusables/animated/animated";
import { Button } from "@/components/ui/reusables/button/button";
import { Body, Caption } from "@/components/ui/reusables/headline/headline";
import { Text } from "@/components/ui/reusables/text/text";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { cn } from "@/lib/utils";
import { DUR } from "@/theme/motion";
import { NEUTRAL } from "@/theme/neutrals";

/**
 * SaveDraftPrompt — what the Create Decision sheet asks when it is closed with
 * something typed in it (the close circle, the scrim, Cancel, Android back).
 *
 * It used to just close, and everything typed was gone. Now there are exactly
 * three ways on:
 *
 *   - **Keep editing** — the primary, and the safe default: it is on top, it
 *     is the one dark button, and the scrim and close circle mean it too.
 *   - **Save as draft** — keeps the form, privately, in the author's queue.
 *   - **Discard** — the destructive one, in the destructive tint. For a draft
 *     that was reopened it discards the draft itself, and the copy says so.
 *
 * It renders in the same sheet as the form it is asking about, with the form
 * kept mounted underneath (index.tsx), so "Keep editing" goes back to exactly
 * the form that was there — caret-free, but nothing lost, half-typed custom
 * option rows included.
 *
 * Pure: it neither saves nor closes anything. `saving` disables all three
 * while the write is in flight, and `error` says why a save failed while
 * leaving every choice still open.
 */

type SaveDraftPromptProps = {
	/** The decision's title so far; quoted in the copy when there is one. */
	title: string;
	/** A reopened draft: saving overwrites it, and Discard deletes it. */
	existingDraft?: boolean;
	saving?: boolean;
	error?: string | null;
	onKeepEditing(): void;
	onSave(): void;
	onDiscard(): void;
};

/** The sheet title for the prompt — the screen hands it to `showDrawer`. */
function saveDraftPromptTitle(existingDraft: boolean): string {
	return existingDraft ? "Save your changes?" : "Save as a draft?";
}

function promptCopy(title: string, existingDraft: boolean): string {
	const name = title.trim();
	if (existingDraft) {
		return name
			? `You changed “${name}”. Save the changes to your draft, or discard the draft.`
			: "You changed this draft. Save the changes, or discard the draft.";
	}
	return name
		? `“${name}” isn’t shared yet. Save it as a draft and finish it later.`
		: "This decision isn’t shared yet. Save it as a draft and finish it later.";
}

const BUTTON_CLASS = "h-14 w-full rounded-button";
const LABEL_CLASS = "text-[16px] font-semibold leading-[22px]";

function SaveDraftPrompt({
	title,
	existingDraft = false,
	saving = false,
	error = null,
	onKeepEditing,
	onSave,
	onDiscard,
}: SaveDraftPromptProps) {
	// The prompt replaces the form in an already-open sheet, so it eases in
	// rather than popping: the same short rise the error strip uses.
	const reducedMotion = useReducedMotion();
	const progress = useSharedValue(reducedMotion ? 1 : 0);
	React.useEffect(() => {
		progress.value = reducedMotion ? 1 : withTiming(1, { duration: DUR.base });
	}, [progress, reducedMotion]);
	const style = useAnimatedStyle(
		() => ({ opacity: progress.value, transform: [{ translateY: (1 - progress.value) * 8 }] }),
		[progress],
	);

	return (
		<AnimatedView testID="save-draft-prompt" style={style} className="gap-5 px-1 pb-2 pt-1">
			<View className="gap-3">
				<Body className="text-ink-2">{promptCopy(title, existingDraft)}</Body>
				<View className="flex-row items-center gap-1.5 self-start rounded-chip bg-surface-2 px-3 py-1.5">
					<LockGlyph size={14} color={NEUTRAL.ink2} />
					<Caption className="text-ink-2">Only you can see drafts</Caption>
				</View>
			</View>

			{error ? (
				<Caption testID="save-draft-error" role="alert" className="text-destructive">
					{error}
				</Caption>
			) : null}

			<View className="gap-3">
				<Button
					className={BUTTON_CLASS}
					accessibilityLabel="Keep editing"
					accessibilityState={{ disabled: saving }}
					disabled={saving}
					onPress={onKeepEditing}
				>
					<Text className={cn(LABEL_CLASS, "text-cta-fg")}>Keep editing</Text>
				</Button>

				<Button
					variant="secondary"
					className={BUTTON_CLASS}
					accessibilityLabel="Save as draft"
					accessibilityState={{ disabled: saving, busy: saving }}
					disabled={saving}
					onPress={onSave}
				>
					<Text className={cn(LABEL_CLASS, "text-ink")}>{saving ? "Saving…" : "Save as draft"}</Text>
				</Button>

				<Button
					variant="ghost"
					// The ghost's own hover/press greys are swapped for the tint, so
					// the button never passes through a colour that isn't a warning.
					className={cn(
						BUTTON_CLASS,
						"bg-destructive-tint active:bg-destructive-tint active:opacity-80 web:hover:bg-destructive-tint",
					)}
					accessibilityLabel={existingDraft ? "Discard draft" : "Discard"}
					accessibilityState={{ disabled: saving }}
					disabled={saving}
					onPress={onDiscard}
				>
					<Text className={cn(LABEL_CLASS, "text-destructive")}>Discard</Text>
				</Button>
			</View>
		</AnimatedView>
	);
}

export { SaveDraftPrompt, saveDraftPromptTitle };
export type { SaveDraftPromptProps };
