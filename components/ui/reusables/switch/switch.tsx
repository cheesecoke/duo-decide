import * as React from "react";
import { Pressable, View } from "react-native";
import { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";

import { AnimatedView } from "@/components/ui/reusables/animated/animated";
import { Caption } from "@/components/ui/reusables/headline/headline";
import { Text } from "@/components/ui/reusables/text/text";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { cn } from "@/lib/utils";
import { SPRING } from "@/theme/motion";

/**
 * Switch — an on/off control, and `SwitchRow`, the settings slab that wears
 * one.
 *
 * The track is the segmented toggle's language turned sideways: on is the
 * `cta` ink with a `surface` thumb, the same black-and-white pairing the
 * toggle's selected segment uses; off is `ink-3`, the system's grey for
 * "not in play". The thumb slides on `spring.gentle` (tokens.md §8, "thumb
 * slides"), and lands at once under Reduce Motion.
 *
 * Sizes are px classes on purpose: the thumb's travel is a px constant
 * (`THUMB_TRAVEL`), and NativeWind's rem is 14 on native and 16 on web
 * (CLAUDE.md, "px constants must match the classes they mirror") — a rem
 * class would leave the thumb short of the track's end on an iPhone.
 *
 * `SwitchRow` is the whole row as one control: the press target is the row,
 * the label is the accessible name, the detail line the hint, and the track
 * inside is decorative. That is what VoiceOver expects from a settings row,
 * and it gives every row a target far past 44 pt.
 */

/** `w-[50px]` − `h-[24px]` thumb − 2 × `p-[3px]`. Keep in step with the classes. */
const THUMB_TRAVEL = 50 - 24 - 2 * 3;

/** The standalone switch's press reaches 44 pt: (44 − 30) / 2 above and below. */
const SWITCH_HIT_SLOP = { top: 7, bottom: 7, left: 4, right: 4 };

/** The drawn track and thumb. Decorative: the pressable around it is the control. */
function SwitchTrack({ checked, disabled = false }: { checked: boolean; disabled?: boolean }) {
	const reducedMotion = useReducedMotion();
	const x = useSharedValue(checked ? THUMB_TRAVEL : 0);
	const placed = React.useRef(false);

	React.useEffect(() => {
		const to = checked ? THUMB_TRAVEL : 0;
		// The first render is a placement, not a move.
		if (!placed.current || reducedMotion) {
			placed.current = true;
			x.value = to;
			return;
		}
		x.value = withSpring(to, SPRING.gentle);
	}, [checked, reducedMotion, x]);

	// Explicit dependency array: Reanimated's Babel plugin does not run in
	// Storybook's vite pipeline, and without one `useAnimatedStyle` throws on web.
	const thumbStyle = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }), [x]);

	return (
		<View
			testID="switch-track"
			accessibilityElementsHidden
			importantForAccessibility="no-hide-descendants"
			className={cn(
				"h-[30px] w-[50px] justify-center rounded-chip p-[3px]",
				checked ? "bg-cta" : "bg-ink-3",
				disabled && "opacity-50",
			)}
		>
			<AnimatedView style={thumbStyle} className="h-[24px] w-[24px] rounded-chip bg-surface" />
		</View>
	);
}

type SwitchProps = {
	checked: boolean;
	onCheckedChange: (next: boolean) => void;
	/** Required: a switch with no name is unreadable to a screen reader. */
	accessibilityLabel: string;
	disabled?: boolean;
	className?: string;
	testID?: string;
};

/** A bare switch, for a row that draws its own label. */
function Switch({
	checked,
	onCheckedChange,
	accessibilityLabel,
	disabled = false,
	className,
	testID,
}: SwitchProps) {
	return (
		<Pressable
			role="switch"
			accessibilityLabel={accessibilityLabel}
			accessibilityState={{ checked, disabled }}
			disabled={disabled}
			hitSlop={SWITCH_HIT_SLOP}
			onPress={() => onCheckedChange(!checked)}
			className={cn("self-center", className)}
			testID={testID}
		>
			<SwitchTrack checked={checked} disabled={disabled} />
		</Pressable>
	);
}

type SwitchRowProps = SwitchProps & {
	/** The row's text, and its accessible name. */
	label?: string;
	/** A second, quieter line: what the setting means. Read as the hint. */
	detail?: string;
};

/** A settings slab — `surface-2` at `radius.field` — that is one switch. */
function SwitchRow({
	checked,
	onCheckedChange,
	accessibilityLabel,
	label = accessibilityLabel,
	detail,
	disabled = false,
	className,
	testID,
}: SwitchRowProps) {
	return (
		<Pressable
			role="switch"
			accessibilityLabel={accessibilityLabel}
			accessibilityHint={detail}
			accessibilityState={{ checked, disabled }}
			disabled={disabled}
			onPress={() => onCheckedChange(!checked)}
			className={cn(
				"flex-row items-center gap-3 rounded-field bg-surface-2 px-3.5 py-3",
				disabled && "opacity-60",
				className,
			)}
			testID={testID}
		>
			<View className="flex-1 gap-0.5">
				<Text className="text-row font-medium text-ink">{label}</Text>
				{detail ? <Caption className="text-ink-2">{detail}</Caption> : null}
			</View>
			<SwitchTrack checked={checked} />
		</Pressable>
	);
}

export { Switch, SwitchRow, SwitchTrack, THUMB_TRAVEL };
export type { SwitchProps, SwitchRowProps };
