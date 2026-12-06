import * as React from "react";
import { View } from "react-native";

import type { Meta, StoryObj } from "@storybook/react-native-web-vite";

import {
	SaveDraftPrompt,
	saveDraftPromptTitle,
} from "@/components/decision-queue/save-draft-prompt/save-draft-prompt";
import { Title } from "@/components/ui/reusables/headline/headline";

/**
 * SaveDraftPrompt — what the Create Decision sheet asks when it is closed
 * with something typed in it. Shown here in the sheet's surface with the
 * sheet's title; in the app it is the body of `BottomDrawer`, in place of
 * the form (which stays mounted, hidden, underneath).
 */
const meta = {
	title: "Decision queue/SaveDraftPrompt",
	component: SaveDraftPrompt,
	args: {
		title: "Dinner Friday",
		onKeepEditing: () => {},
		onSave: () => {},
		onDiscard: () => {},
	},
	decorators: [
		(Story, context) => (
			<View className="w-full max-w-md gap-4 self-center rounded-sheet bg-surface p-5">
				<Title>{saveDraftPromptTitle(Boolean(context.args.existingDraft))}</Title>
				<Story />
			</View>
		),
	],
} satisfies Meta<typeof SaveDraftPrompt>;

export default meta;

type Story = StoryObj<typeof meta>;

/** A new decision with a title typed. */
export const NewDecision: Story = { name: "New decision" };

/** Something typed, but no title yet. */
export const Untitled: Story = { args: { title: "" } };

/** A draft reopened from the queue and changed: Discard removes the draft. */
export const ExistingDraft: Story = { name: "Reopened draft", args: { existingDraft: true } };

/** The save is in flight: every choice is disabled. */
export const Saving: Story = { args: { saving: true } };

/** The save failed (here: migration 028 not applied yet). Every choice stays open. */
export const SaveFailed: Story = {
	name: "Save failed",
	args: { error: "Drafts aren't ready yet. Try again after the next update." },
};
