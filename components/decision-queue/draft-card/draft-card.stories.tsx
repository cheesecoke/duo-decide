import * as React from "react";
import { View } from "react-native";

import type { Meta, StoryObj } from "@storybook/react-native-web-vite";

import {
	DraftCard,
	DraftsSection,
	type DraftsSectionItem,
} from "@/components/decision-queue/draft-card/draft-card";
import { Button } from "@/components/ui/reusables/button/button";
import { Caption } from "@/components/ui/reusables/headline/headline";
import { Text } from "@/components/ui/reusables/text/text";

/**
 * Drafts in the Decision Queue — only their author ever sees them. The card
 * is the queue card's quiet opposite: no shadow, no person rail, a dashed
 * outline on `surface-2` and a "Draft" badge.
 */
const meta = {
	title: "Decision queue/DraftCard",
	component: DraftCard,
	args: {
		title: "Anniversary trip",
		summary: "Poll · 3 options · Due Dec 12",
		savedLabel: "Saved 5 min ago",
		onOpen: () => {},
		onDiscard: () => {},
	},
	decorators: [
		(Story) => (
			<View className="w-full max-w-md self-center">
				<Story />
			</View>
		),
	],
} satisfies Meta<typeof DraftCard>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

/** Saved before a title was typed. */
export const Untitled: Story = {
	args: { title: "", summary: "Vote · No options yet", savedLabel: "Saved just now" },
};

/** A long title wraps to two lines, then ends; the trash never moves. */
export const LongTitle: Story = {
	name: "Long title",
	args: {
		title:
			"Where should we go for the long weekend in March, given the car is in the shop and Sam has work on Friday",
		summary: "Vote · 2 options",
		savedLabel: "Saved yesterday",
	},
};

const DRAFTS: DraftsSectionItem[] = [
	{
		id: "a",
		title: "Anniversary trip",
		summary: "Poll · 3 options · Due Dec 12",
		savedLabel: "Saved 5 min ago",
	},
	{ id: "b", title: "Dinner Friday", summary: "Vote · 1 option", savedLabel: "Saved 3 h ago" },
	{ id: "c", title: "", summary: "Vote · No options yet", savedLabel: "Saved Nov 28" },
];

/** The section above the queue's decisions, as the queue shows it. */
export const Section: Story = {
	render: () => <DraftsSection drafts={DRAFTS} onOpen={() => {}} onDiscard={() => {}} />,
};

/** One draft: the section with a single card. */
export const SectionOne: Story = {
	name: "Section · one draft",
	render: () => <DraftsSection drafts={DRAFTS.slice(0, 1)} onOpen={() => {}} onDiscard={() => {}} />,
};

/** No drafts: the section renders nothing at all. */
export const SectionEmpty: Story = {
	name: "Section · empty (renders nothing)",
	render: () => (
		<View className="gap-2">
			<DraftsSection drafts={[]} onOpen={() => {}} onDiscard={() => {}} />
			<Caption className="text-ink-3">(Nothing above this line: no drafts, no section.)</Caption>
		</View>
	),
};

/** Discarding: press a trash, the card fades and settles out. "Reset" brings them back. */
function DiscardDemo() {
	const [drafts, setDrafts] = React.useState(DRAFTS);
	const [leaving, setLeaving] = React.useState<string[]>([]);
	return (
		<View className="gap-3">
			<DraftsSection
				drafts={drafts}
				leavingIds={leaving}
				onOpen={() => {}}
				onDiscard={(id) => setLeaving((current) => [...current, id])}
				onLeft={(id) => {
					setLeaving((current) => current.filter((leavingId) => leavingId !== id));
					setDrafts((current) => current.filter((draft) => draft.id !== id));
				}}
			/>
			<Button variant="secondary" className="h-12 rounded-button" onPress={() => setDrafts(DRAFTS)}>
				<Text>Reset</Text>
			</Button>
		</View>
	);
}

export const SectionDiscarding: Story = {
	name: "Section · discarding",
	render: () => <DiscardDemo />,
};
