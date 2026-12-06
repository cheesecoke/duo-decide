import * as React from "react";
import { Pressable, View } from "react-native";

import {
	LockGlyph,
	PencilGlyph,
	TrashGlyph,
} from "@/components/decision-queue/decision-card/glyphs";
import { LeaveOut } from "@/components/decision-queue/leave-out/leave-out";
import { StaggerIn } from "@/components/layout/stagger-in";
import { Caption, Eyebrow } from "@/components/ui/reusables/headline/headline";
import { IconButton } from "@/components/ui/reusables/icon-button/icon-button";
import { Text, WRAP_ANYWHERE } from "@/components/ui/reusables/text/text";
import { cn } from "@/lib/utils";
import { NEUTRAL } from "@/theme/neutrals";

/**
 * Drafts in the Decision Queue (migration 028).
 *
 * A draft is a Create Decision form its author closed with "Save as draft".
 * Only the author ever sees one, so it must never be mistaken for a decision
 * the two of them share. It is drawn as the opposite of a decision card:
 *
 *   - no shadow and no person rail — it does not float, and it is nobody's
 *     turn, because it has not been sent;
 *   - a dashed outline on `surface-2`, the "not filled in yet" slot;
 *   - a white "Draft" badge with the pencil, where a decision card's status
 *     badge sits.
 *
 * Tapping the card reopens the create sheet with the draft in it. The trash
 * asks first (the screen shows `ConfirmDelete`), then the card leaves with the
 * same fade-and-settle an archived decision gets (`LeaveOut`).
 */

const UNTITLED = "Untitled decision";

type DraftCardProps = {
	/** The title typed so far. Empty → "Untitled decision". */
	title: string;
	/** `draftSummary`: "Poll · 3 options · Due Dec 12". */
	summary: string;
	/** `savedAgo`: "Saved 5 min ago". */
	savedLabel: string;
	onOpen(): void;
	onDiscard(): void;
};

function DraftBadge() {
	return (
		<View
			testID="draft-badge"
			className="flex-row items-center gap-1 rounded-chip bg-surface px-[11px] py-1"
		>
			<PencilGlyph size={13} color={NEUTRAL.ink2} />
			<Text className="text-[13px] font-semibold leading-[18px] text-ink-2">Draft</Text>
		</View>
	);
}

function DraftCard({ title, summary, savedLabel, onOpen, onDiscard }: DraftCardProps) {
	const name = title.trim();

	return (
		<View
			testID="draft-card"
			className="flex-row items-center gap-3 rounded-card border border-dashed border-ink-3 bg-surface-2 py-3.5 pl-4 pr-3.5"
		>
			{/* The open target and the trash are siblings, not nested buttons:
			    a screen reader gets two clean controls. */}
			<Pressable
				role="button"
				accessibilityLabel={`Continue draft: ${name || UNTITLED}`}
				accessibilityHint="Opens the draft so you can finish and send it"
				onPress={onOpen}
				className="min-w-0 flex-1 gap-1.5 active:opacity-70"
			>
				<View className="flex-row flex-wrap items-center gap-2">
					<DraftBadge />
					<Caption className="text-ink-3">{savedLabel}</Caption>
				</View>
				<Text
					numberOfLines={2}
					className={cn("text-row font-semibold text-ink", WRAP_ANYWHERE, !name && "text-ink-3")}
				>
					{name || UNTITLED}
				</Text>
				<Caption className="text-ink-2">{summary}</Caption>
			</Pressable>

			<IconButton
				label={`Discard draft: ${name || UNTITLED}`}
				className="bg-surface"
				onPress={onDiscard}
			>
				<TrashGlyph color={NEUTRAL.destructive} />
			</IconButton>
		</View>
	);
}

type DraftsSectionItem = Omit<DraftCardProps, "onOpen" | "onDiscard"> & { id: string };

type DraftsSectionProps = {
	drafts: readonly DraftsSectionItem[];
	/** Drafts on their way out (discarded, confirmed); they fade, then `onLeft`. */
	leavingIds?: readonly string[];
	onOpen(id: string): void;
	onDiscard(id: string): void;
	onLeft?(id: string): void;
};

/**
 * The queue's "Drafts" block, above the decisions. Renders nothing at all when
 * there are none, so a queue with no drafts looks exactly as it always did.
 */
function DraftsSection({ drafts, leavingIds = [], onOpen, onDiscard, onLeft }: DraftsSectionProps) {
	if (drafts.length === 0) return null;

	return (
		<View testID="drafts-section" className="mb-3">
			<View className="mb-2.5 flex-row flex-wrap items-center justify-between gap-2">
				<View className="flex-row items-center gap-2">
					<Eyebrow>Drafts</Eyebrow>
					<View className="min-w-[22px] items-center rounded-chip bg-surface-2 px-2 py-0.5">
						<Text className="text-[12px] font-semibold leading-[16px] text-ink-2">{drafts.length}</Text>
					</View>
				</View>
				<View className="flex-row items-center gap-1">
					<LockGlyph size={12} color={NEUTRAL.ink3} />
					<Caption className="text-ink-3">Only you can see these</Caption>
				</View>
			</View>

			{drafts.map(({ id, ...draft }, index) => (
				<StaggerIn key={id} index={index}>
					<LeaveOut
						testID={`draft-leave-${id}`}
						leaving={leavingIds.includes(id)}
						onLeft={() => onLeft?.(id)}
					>
						<DraftCard {...draft} onOpen={() => onOpen(id)} onDiscard={() => onDiscard(id)} />
					</LeaveOut>
				</StaggerIn>
			))}
		</View>
	);
}

export { DraftCard, DraftsSection };
export type { DraftCardProps, DraftsSectionItem, DraftsSectionProps };
