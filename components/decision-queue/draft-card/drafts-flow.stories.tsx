import * as React from "react";
import { View } from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";

import type { Meta, StoryObj } from "@storybook/react-native-web-vite";

import {
	CreateDecisionForm,
	type CreateDecisionFormData,
} from "@/components/decision-queue/CreateDecisionForm";
import { DraftsSection } from "@/components/decision-queue/draft-card/draft-card";
import {
	SaveDraftPrompt,
	saveDraftPromptTitle,
} from "@/components/decision-queue/save-draft-prompt/save-draft-prompt";
import { FooterPill } from "@/components/layout/footer-pill";
import { BottomDrawer } from "@/components/modals/BottomDrawer";
import { Caption, Display, Eyebrow } from "@/components/ui/reusables/headline/headline";
import { DrawerProvider, useDrawer } from "@/context/drawer-provider";
import type { DecisionOption } from "@/data/mockData";
import {
	draftSummary,
	EMPTY_DECISION_FORM,
	formFromDraft,
	isFormDirty,
	savedAgo,
} from "@/lib/decision-draft-form";

/**
 * The whole drafts flow on the real pieces — `DrawerProvider`'s close guard,
 * `BottomDrawer`, `CreateDecisionForm`, `SaveDraftPrompt` and `DraftsSection`
 * — with an in-memory store where the app has Supabase (migration 028).
 * The wiring mirrors the queue screen (`app/(protected)/(tabs)/index.tsx`,
 * whose own behaviour is covered by `__tests__/app/decision-queue.test.tsx`).
 *
 * Try: Create Decision → type a title → the close circle (or the scrim, or
 * Cancel) → Save as draft. The draft lands at the top of the queue. Tap it:
 * the form comes back filled. Add two options and Create Decision publishes
 * it, and the draft goes. An empty form closes without asking.
 */

type StoredDraft = { id: string; data: CreateDecisionFormData; updatedAt: string };

function FlowScreen({ initial }: { initial: StoredDraft[] }) {
	const { showDrawer, hideDrawer, updateContent, isVisible, drawerType } = useDrawer();
	const [drafts, setDrafts] = React.useState(initial);
	const [published, setPublished] = React.useState<string[]>([]);
	const [form, setForm] = React.useState<CreateDecisionFormData>(EMPTY_DECISION_FORM);
	const [baseline, setBaseline] = React.useState<CreateDecisionFormData>(EMPTY_DECISION_FORM);
	const [draftId, setDraftId] = React.useState<string | null>(null);
	const [prompt, setPrompt] = React.useState(false);
	const [leaving, setLeaving] = React.useState<string[]>([]);
	const pending = React.useRef<DecisionOption[] | null>(null);

	const keep = () => ({ ...form, customOptions: pending.current ?? form.customOptions });
	const close = () => {
		hideDrawer();
		setPrompt(false);
		setDraftId(null);
		pending.current = null;
	};
	const guard = React.useRef(() => {});
	guard.current = () => {
		if (prompt) setPrompt(false);
		else if (isFormDirty(keep(), baseline)) setPrompt(true);
		else close();
	};

	const content = (
		<>
			<View className={prompt ? "hidden" : "flex"}>
				<CreateDecisionForm
					formData={form}
					onFormDataChange={setForm}
					onSubmit={() => {
						setPublished((current) => [form.title, ...current]);
						if (draftId) setDrafts((current) => current.filter((d) => d.id !== draftId));
						close();
					}}
					onCancel={() => guard.current()}
					isEditing={false}
					isSubmitting={false}
					optionLists={[]}
					onPendingCustomOptions={(rows) => {
						pending.current = rows;
					}}
				/>
			</View>
			{prompt ? (
				<SaveDraftPrompt
					title={form.title}
					existingDraft={draftId !== null}
					onKeepEditing={() => setPrompt(false)}
					onSave={() => {
						const saved = {
							id: draftId ?? `draft-${Date.now()}`,
							data: keep(),
							updatedAt: new Date().toISOString(),
						};
						setDrafts((current) => [saved, ...current.filter((d) => d.id !== saved.id)]);
						close();
					}}
					onDiscard={() => {
						if (draftId) setDrafts((current) => current.filter((d) => d.id !== draftId));
						close();
					}}
				/>
			) : null}
		</>
	);
	const title = prompt ? saveDraftPromptTitle(draftId !== null) : "Create Decision";

	React.useEffect(() => {
		if (isVisible && drawerType === "createDecision") updateContent(content, title);
	});

	const open = (next: CreateDecisionFormData, id: string | null = null) => {
		setForm(next);
		setBaseline(next);
		setDraftId(id);
		setPrompt(false);
		pending.current = null;
		showDrawer("Create Decision", null, {
			type: "createDecision",
			onRequestClose: () => guard.current(),
		});
	};

	return (
		<View className="w-full max-w-md gap-4 self-center">
			<View>
				<Eyebrow>Decision Queue</Eyebrow>
				<Display className="mt-2">
					What are we <Display.Strong>deciding today?</Display.Strong>
				</Display>
			</View>
			<DraftsSection
				drafts={drafts.map((d) => ({
					id: d.id,
					title: d.data.title,
					summary: draftSummary(d.data),
					savedLabel: savedAgo(d.updatedAt),
				}))}
				leavingIds={leaving}
				onOpen={(id) => {
					const draft = drafts.find((d) => d.id === id);
					if (draft) open(formFromDraft(draft.data), id);
				}}
				onDiscard={(id) => setLeaving((current) => [...current, id])}
				onLeft={(id) => {
					setLeaving((current) => current.filter((l) => l !== id));
					setDrafts((current) => current.filter((d) => d.id !== id));
				}}
			/>
			{published.map((name) => (
				<Caption key={name} testID="published">{`Published: ${name}`}</Caption>
			))}
			<FooterPill label="Create Decision" onPress={() => open(EMPTY_DECISION_FORM)} />
		</View>
	);
}

function Shell() {
	const { isVisible, title, content, requestClose } = useDrawer();
	return (
		<BottomDrawer visible={isVisible} onClose={requestClose} title={title}>
			{content}
		</BottomDrawer>
	);
}

function Flow({ initial = [] }: { initial?: StoredDraft[] }) {
	return (
		// The sheet reads the window's insets; web has none.
		<SafeAreaInsetsContext.Provider value={{ top: 0, right: 0, bottom: 0, left: 0 }}>
			<DrawerProvider>
				<FlowScreen initial={initial} />
				<Shell />
			</DrawerProvider>
		</SafeAreaInsetsContext.Provider>
	);
}

const meta = {
	title: "Decision queue/Drafts flow",
	component: Flow,
} satisfies Meta<typeof Flow>;

export default meta;

type Story = StoryObj<typeof meta>;

/** No drafts yet: start one, close it, save it. */
export const Empty: Story = {};

/** Two saved drafts in the queue. Tap one to finish it, or the trash to drop it. */
export const WithDrafts: Story = {
	name: "With drafts",
	args: {
		initial: [
			{
				id: "a",
				data: {
					...EMPTY_DECISION_FORM,
					title: "Anniversary trip",
					decisionType: "poll",
					customOptions: [
						{ id: "c1", title: "Lisbon", selected: false },
						{ id: "c2", title: "Kyoto", selected: false },
					],
				},
				updatedAt: new Date(Date.now() - 5 * 60_000).toISOString(),
			},
			{
				id: "b",
				data: { ...EMPTY_DECISION_FORM, title: "Dinner Friday" },
				updatedAt: new Date(Date.now() - 3 * 3_600_000).toISOString(),
			},
		],
	},
};
