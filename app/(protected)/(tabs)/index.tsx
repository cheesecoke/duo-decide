import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AccessibilityInfo, Keyboard, type ScrollView, View } from "react-native";
import { useFocusEffect } from "expo-router";

import { ConfirmDelete } from "@/components/decision-queue/confirm-delete/confirm-delete";
import {
	CreateDecisionForm,
	type CreateDecisionFormData,
} from "@/components/decision-queue/CreateDecisionForm";
import { DecisionCard } from "@/components/decision-queue/decision-card/decision-card";
import { DraftsSection } from "@/components/decision-queue/draft-card/draft-card";
import type { DecisionEditDraft } from "@/components/decision-queue/decision-card/decision-card.model";
import {
	toDecisionCardProps,
	toInlineEditPayload,
} from "@/components/decision-queue/decision-card/from-ui-decision";
import { LeaveOut } from "@/components/decision-queue/leave-out/leave-out";
import {
	bucketLabel,
	QueueFilterBar,
} from "@/components/decision-queue/queue-filter-bar/queue-filter-bar";
import {
	SaveDraftPrompt,
	saveDraftPromptTitle,
} from "@/components/decision-queue/save-draft-prompt/save-draft-prompt";
import { whoLine } from "@/components/decision-queue/who-line";
import { ContentLayout, ResponsiveCardList } from "@/components/layout";
import { CollapseAllButton } from "@/components/layout/collapse-all-button";
import { ErrorStrip } from "@/components/layout/error-strip";
import { FIXED_FOOTER_HEIGHT, FixedFooter } from "@/components/layout/FixedFooter";
import { FooterPill } from "@/components/layout/footer-pill";
import { IntroCard } from "@/components/layout/intro-card";
import { StaggerIn } from "@/components/layout/stagger-in";
import { Character } from "@/components/ui/reusables/character/character";
import { Caption, Display, Eyebrow } from "@/components/ui/reusables/headline/headline";
import { Tile } from "@/components/ui/reusables/tile/tile";
import { useDrawer } from "@/context/drawer-provider";
import { useNotifications } from "@/context/notifications-provider";
import { useOptionLists } from "@/context/option-lists-provider";
import { useUserContext } from "@/context/user-context-provider";
import { useDecisionDrafts } from "@/hooks/decision-queue/useDecisionDrafts";
import { useDecisionManagement } from "@/hooks/decision-queue/useDecisionManagement";
import { useDecisionsData, type UIDecision } from "@/hooks/decision-queue/useDecisionsData";
import { useDecisionVoting } from "@/hooks/decision-queue/useDecisionVoting";
import { useQueuePresence } from "@/hooks/decision-queue/useQueuePresence";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import type { DecisionOption } from "@/data/mockData";
import {
	draftSummary,
	EMPTY_DECISION_FORM,
	formFromDraft,
	isFormDirty,
	savedAgo,
} from "@/lib/decision-draft-form";
import {
	getSeenPartnerIntro,
	getSeenWelcomeDecision,
	setSeenPartnerIntro,
	setSeenWelcomeDecision,
} from "@/lib/onboardingStorage";
import {
	applyQueueFilter,
	bucketOf,
	type BucketCounts,
	type QueueFilter,
} from "@/lib/queue-filter";
import { setDecisionsOnScreen } from "@/lib/notifications";
import { PARTNER_INTRO, WELCOME_DECISION } from "@/lib/welcomeDecisionContent";

/**
 * The Decision Queue — FEATURE-INVENTORY §1.10, on the v2 primitives.
 *
 * Presentation only. Every piece of data and every write still comes from the
 * three hooks it came from before (`useDecisionsData`, `useDecisionVoting`,
 * `useDecisionManagement`, all untouched); what changed is that the card is
 * now pure, so this file owns the two things a pure card cannot:
 *
 *   1. **The mapping.** `toDecisionCardProps` turns a `UIDecision` + the poll
 *      ledger + the user context into the card's props, and
 *      `toInlineEditPayload` turns an edit draft back into the management
 *      hook's payload. Both are pure and table-tested
 *      (`__tests__/components/decision-queue/from-ui-decision.test.ts`).
 *   2. **The view state** — which card is open, which one is being edited,
 *      which one has a write in flight, and what a destructive action asks
 *      before it happens.
 *
 * Order is the mock's (design-refs/mocks/decision-queue-round-3.html) and
 * tokens.md §10's eye flow: eyebrow → headline → the list → the one black
 * button. `FixedFooter` pins that button above the floating tab pill; the
 * scene already reserves the pill's room (`(tabs)/_layout.tsx`).
 *
 * **One behaviour is new**, and deliberately: an empty queue used to render
 * *nothing at all* once the welcome flag was set (inventory §1.10, item 4).
 * It now renders the empty tile below.
 */

/**
 * How many cards stagger in on a filter change before the rest arrive
 * together — 40 ms × 8 is the most a tap should ever wait to settle.
 */
const STAGGER_CAP = 8;

/**
 * What a filter that matched nothing says — never a bare "0 results", and
 * always a way back (the tile clears the filter).
 */
function emptyFilterCopy(
	filter: QueueFilter,
	counts: BucketCounts,
	partner: string | null,
): { title: string; subtitle: string } {
	const them = partner ?? "Your partner";
	const n = (count: number) => (count === 1 ? "1 is" : `${count} are`);
	switch (filter) {
		case "yours":
			return {
				title: "Nothing on your plate",
				subtitle:
					counts.theirs > 0
						? `${n(counts.theirs)} waiting on ${partner ?? "your partner"}. Tap to see everything.`
						: "Tap to see everything.",
			};
		case "theirs":
			return {
				title: `${them}'s all caught up`,
				subtitle:
					counts.yours > 0
						? `${n(counts.yours)} waiting on you. Tap to see everything.`
						: "Tap to see everything.",
			};
		default:
			return {
				title: "Nothing settled yet",
				subtitle: "Decisions land here once you agree. Tap to see everything.",
			};
	}
}

/**
 * A tapped notification names a decision the queue may not have yet (the
 * realtime insert can land a beat after the tap). It waits this long for it,
 * then lets go.
 */
const PENDING_TARGET_GRACE_MS = 4000;

/** Lets the filter's re-entry settle before the card is measured. */
const REVEAL_DELAY_MS = 350;

/** Air above a revealed card, so it does not sit flush on the bar. */
const REVEAL_MARGIN = 12;

/** The blank create/edit form — reset to this in several places, so it is one constant. */
const EMPTY_FORM: CreateDecisionFormData = EMPTY_DECISION_FORM;

/** The create sheet's own title (the save-draft prompt swaps in its own). */
const CREATE_TITLE = "Create Decision";

/**
 * The empty queue.
 *
 * Inventory §1.10 item 4: once `seenWelcomeDecision` is true, an empty queue
 * rendered nothing at all — a blank screen with a button on it. This is the
 * hole closed. The 96 px pair is the two of you (tokens.md §9: characters
 * stand in for avatars and appear on the empty queue); the copy is the mock's
 * ("Nothing waiting on either of you", and the fourth welcome bullet, :745).
 *
 * The tile is the button — it carries `Tile`'s own arrow affordance and opens
 * the same drawer the footer pill does. It deliberately has **no** button of
 * its own inside it: the footer pill is already on screen and says the same
 * words, and two controls with the same accessible name on one screen is a
 * thing a screen reader cannot disambiguate.
 */
function EmptyQueue({ onCreate }: { onCreate: () => void }) {
	return (
		<View testID="decision-queue-empty" className="mb-3">
			<Tile
				title="Nothing in the queue yet"
				subtitle="Create a decision anytime with the button below — add options and invite your partner."
				tint="surface-2"
				onPress={onCreate}
				illustration={
					<View className="flex-row items-end gap-1.5">
						<Character kind="fish" size={96} name="you" />
						<Character kind="goose" size={96} name="your partner" />
					</View>
				}
			/>
		</View>
	);
}

/**
 * A filter or search that matched nothing.
 *
 * With a search typed, the way out is to start the decision you were looking
 * for — the tile opens the create sheet with that title filled in. With only
 * a status chip, it is the chip's own sentence (`emptyFilterCopy`) and the
 * tile clears the chip.
 */
function NoMatches({
	query,
	copy,
	onShowAll,
	onCreate,
}: {
	query: string;
	copy: { title: string; subtitle: string };
	onShowAll: () => void;
	onCreate: () => void;
}) {
	return (
		<View testID="decision-queue-no-matches" className="mb-3">
			{query ? (
				<Tile
					title={`No decisions match “${query}”`}
					subtitle={`Check the spelling, or start one called “${query}”.`}
					tint="surface-2"
					onPress={onCreate}
					illustration={<Character kind="fish" size={96} pose="waiting" name="you" />}
				/>
			) : (
				<Tile
					title={copy.title}
					subtitle={copy.subtitle}
					tint="surface-2"
					onPress={onShowAll}
					illustration={
						<View className="flex-row items-end gap-1.5">
							<Character kind="fish" size={96} name="you" />
							<Character kind="goose" size={96} name="your partner" />
						</View>
					}
				/>
			)}
		</View>
	);
}

/**
 * The mock's `duo-row` (decision-queue-round-3.html:448-451): the two of you
 * at 32 px, and one line saying what the queue holds.
 *
 * Only the **empty** queue shows it now. Once there is anything to filter,
 * `QueueFilterBar` takes its place: the counts it printed became the filter
 * chips, and the fish and goose moved into "Your turn" and "{Partner}'s turn".
 *
 * tokens.md §9 — a character never stands alone, so the pair and the line are
 * one row. The goose is dropped when nobody is linked, because the line says
 * "You" and a second character with no name behind it would be a person the
 * app invented. The characters own their reduced-motion behaviour
 * (`character.tsx`); nothing here animates.
 */
function DuoRow({
	decisions,
	you,
	partner,
}: {
	decisions: UIDecision[];
	you: string;
	partner: string | null;
}) {
	return (
		<View className="mt-4 flex-row items-center gap-2">
			<Character kind="fish" size={32} name={you} />
			{partner ? <Character kind="goose" size={32} name={partner} /> : null}
			<Caption className="flex-1">{whoLine(decisions, partner)}</Caption>
		</View>
	);
}

export default function Home() {
	const {
		showDrawer,
		hideDrawer,
		updateContent,
		isVisible: isDrawerVisible,
		drawerType,
	} = useDrawer();
	const { userContext } = useUserContext();
	const { noteFirstAction, pendingDecisionId, clearPendingDecision } = useNotifications();
	const reducedMotion = useReducedMotion();

	// Data loading and subscriptions
	const { decisions, setDecisions, pollVotes, setPollVotes, loading, error, setError } =
		useDecisionsData(userContext);

	// Option lists from provider
	const { optionLists } = useOptionLists();

	// Voting logic
	const { voting, handleVote, handlePollVote, selectOption } = useDecisionVoting(
		userContext,
		decisions,
		setDecisions,
		setPollVotes,
		setError,
	);

	// CRUD operations
	const {
		creating,
		createNewDecision,
		updateExistingDecision,
		updateDecisionInline,
		archiveExistingDecision,
		softDeleteExistingDecision,
	} = useDecisionManagement(userContext, setDecisions, setError);

	// The signed-in author's private drafts (migration 028).
	const { drafts, saveDraft, removeDraft } = useDecisionDrafts(userContext?.userId, setError);

	// Onboarding flags (AsyncStorage) - null = not loaded yet
	const [seenWelcomeDecision, setSeenWelcomeDecisionState] = useState<boolean | null>(null);
	const [seenPartnerIntro, setSeenPartnerIntroState] = useState<boolean | null>(null);

	// Local UI state
	const [allCollapsed, setAllCollapsed] = useState(false);
	/** The status chip. `"all"` is none selected. Not persisted: a cold start is everything. */
	const [filter, setFilter] = useState<QueueFilter>("all");
	const [query, setQuery] = useState("");
	const [searchOpen, setSearchOpen] = useState(false);
	/** The decision the *drawer* is editing (the full form). */
	const [editingDecisionId, setEditingDecisionId] = useState<string | null>(null);
	/** The decision being edited *in its card* — the card's `editing` prop. */
	const [editingCardId, setEditingCardId] = useState<string | null>(null);
	const [formData, setFormData] = useState<CreateDecisionFormData>(EMPTY_FORM);
	/**
	 * Cards on their way out of the queue, and what takes them: `LeaveOut`
	 * plays the exit, then `finishLeaving` makes the (optimistic) write.
	 */
	const [leaving, setLeaving] = useState<Record<string, "archive" | "delete">>({});

	/* -- drafts -------------------------------------------------------------- */

	/** The draft the open sheet came from, if it was reopened from the queue. */
	const [draftId, setDraftId] = useState<string | null>(null);
	/**
	 * What the open sheet started as: the blank form, or the reopened draft.
	 * Closing a sheet that still matches it asks nothing.
	 */
	const [baseline, setBaseline] = useState<CreateDecisionFormData>(EMPTY_FORM);
	/** The sheet is showing "Save as a draft?" in place of the form. */
	const [closePrompt, setClosePrompt] = useState(false);
	const [savingDraft, setSavingDraft] = useState(false);
	const [draftError, setDraftError] = useState<string | null>(null);
	/** Drafts discarded from the queue, fading out before they are deleted. */
	const [leavingDrafts, setLeavingDrafts] = useState<string[]>([]);
	/**
	 * Custom-option rows typed but not yet confirmed. The form holds them
	 * until a confirm or blur; on a phone, the close circle does not blur.
	 */
	const pendingCustomOptions = useRef<DecisionOption[] | null>(null);
	const handlePendingCustomOptions = useCallback((rows: DecisionOption[] | null) => {
		pendingCustomOptions.current = rows;
	}, []);

	/** Closes the create sheet and forgets everything in it. */
	const handleCancelEdit = useCallback(() => {
		hideDrawer();
		setEditingDecisionId(null);
		setFormData(EMPTY_FORM);
		setBaseline(EMPTY_FORM);
		setDraftId(null);
		setClosePrompt(false);
		setSavingDraft(false);
		setDraftError(null);
		pendingCustomOptions.current = null;
	}, [hideDrawer]);

	/** The form as a draft would keep it, half-typed custom rows included. */
	const formToKeep = useCallback(
		(): CreateDecisionFormData => ({
			...formData,
			customOptions: pendingCustomOptions.current ?? formData.customOptions,
		}),
		[formData],
	);

	/**
	 * Every way out of the create sheet lands here: the close circle, the
	 * scrim, Android back (through the drawer's `onRequestClose`) and the
	 * form's own Cancel. Nothing typed is thrown away without asking.
	 */
	const requestCloseCreate = useCallback(() => {
		if (savingDraft) return;
		// Closing the prompt itself is "Keep editing" — never a discard.
		if (closePrompt) {
			setClosePrompt(false);
			setDraftError(null);
			return;
		}
		if (editingDecisionId || !isFormDirty(formToKeep(), baseline)) {
			handleCancelEdit();
			return;
		}
		// The field that had focus is about to be hidden under the prompt;
		// on a phone its keyboard would otherwise stay up over the buttons.
		Keyboard.dismiss();
		setDraftError(null);
		setClosePrompt(true);
	}, [savingDraft, closePrompt, editingDecisionId, formToKeep, baseline, handleCancelEdit]);

	// The drawer keeps the guard it was opened with, so it reads through a ref.
	const closeGuard = useRef(requestCloseCreate);
	useEffect(() => {
		closeGuard.current = requestCloseCreate;
	});
	const guardedClose = useCallback(() => closeGuard.current(), []);
	const createSheetOptions = useMemo(
		() => ({ type: "createDecision" as const, onRequestClose: guardedClose }),
		[guardedClose],
	);

	const handleKeepEditing = useCallback(() => {
		setClosePrompt(false);
		setDraftError(null);
	}, []);

	const handleSaveDraft = useCallback(async () => {
		setSavingDraft(true);
		setDraftError(null);
		const failed = await saveDraft(formToKeep(), draftId);
		setSavingDraft(false);
		if (failed) setDraftError(failed);
		else handleCancelEdit();
	}, [saveDraft, formToKeep, draftId, handleCancelEdit]);

	const handleDiscardFromPrompt = useCallback(() => {
		if (draftId) void removeDraft(draftId);
		handleCancelEdit();
	}, [draftId, removeDraft, handleCancelEdit]);

	/**
	 * `useDecisionManagement` returns a fresh `createNewDecision` /
	 * `updateExistingDecision` on every render (it has no `useCallback`), and
	 * the sheet effect below depends on the render callback that closes over
	 * them. Read through a ref, or every push of the sheet re-renders this
	 * screen, which mints new functions, which changes the callback, which
	 * pushes the sheet — forever (final re-review, 2026-09-20). Same pattern as
	 * `PersistedPersonPair`'s setter: the write target is a sink, not a dep.
	 */
	const management = useRef({ createNewDecision, updateExistingDecision });
	useEffect(() => {
		management.current = { createNewDecision, updateExistingDecision };
	});

	const handleCreateOrUpdate = useCallback(async () => {
		if (editingDecisionId) {
			const success = await management.current.updateExistingDecision(editingDecisionId, formData);
			if (success) {
				hideDrawer();
				handleCancelEdit();
			}
		} else {
			const newDecision = await management.current.createNewDecision(formData);
			if (newDecision) {
				// Published: the draft it came from has done its job.
				if (draftId) void removeDraft(draftId);
				hideDrawer();
				handleCancelEdit();
				// The first create is when the notification pre-prompt is
				// offered (it waits for this sheet to close).
				noteFirstAction(userContext?.partnerName);
			}
		}
	}, [
		editingDecisionId,
		formData,
		draftId,
		removeDraft,
		hideDrawer,
		handleCancelEdit,
		noteFirstAction,
		userContext?.partnerName,
	]);

	/**
	 * The form stays mounted under the save-draft prompt, only hidden, so
	 * "Keep editing" returns to exactly the form that was there, including
	 * state that lives only inside it (a custom-option row mid-edit).
	 */
	const renderCreateDecisionContent = useCallback(
		() => (
			<>
				<View className={closePrompt ? "hidden" : "flex"}>
					<CreateDecisionForm
						formData={formData}
						onFormDataChange={setFormData}
						onSubmit={handleCreateOrUpdate}
						onCancel={guardedClose}
						isEditing={!!editingDecisionId}
						isSubmitting={creating}
						optionLists={optionLists}
						onPendingCustomOptions={handlePendingCustomOptions}
					/>
				</View>
				{closePrompt ? (
					<SaveDraftPrompt
						title={formData.title}
						existingDraft={draftId !== null}
						saving={savingDraft}
						error={draftError}
						onKeepEditing={handleKeepEditing}
						onSave={handleSaveDraft}
						onDiscard={handleDiscardFromPrompt}
					/>
				) : null}
			</>
		),
		[
			closePrompt,
			formData,
			handleCreateOrUpdate,
			guardedClose,
			editingDecisionId,
			creating,
			optionLists,
			handlePendingCustomOptions,
			draftId,
			savingDraft,
			draftError,
			handleKeepEditing,
			handleSaveDraft,
			handleDiscardFromPrompt,
		],
	);
	const createSheetTitle = closePrompt ? saveDraftPromptTitle(draftId !== null) : CREATE_TITLE;

	/** Opens the create sheet on `form`, which is also what "unchanged" means. */
	const openCreateSheet = useCallback(
		(form: CreateDecisionFormData, fromDraft: string | null = null) => {
			setEditingDecisionId(null);
			setFormData(form);
			setBaseline(form);
			setDraftId(fromDraft);
			setClosePrompt(false);
			setSavingDraft(false);
			setDraftError(null);
			pendingCustomOptions.current = null;
			// The sheet effect re-pushes the content once the state lands.
			showDrawer(CREATE_TITLE, renderCreateDecisionContent(), createSheetOptions);
		},
		[showDrawer, renderCreateDecisionContent, createSheetOptions],
	);

	const showCreateDecisionDrawer = useCallback(() => openCreateSheet(EMPTY_FORM), [openCreateSheet]);

	const optionListIds = useMemo(() => optionLists.map((list) => list.id), [optionLists]);

	const openDraft = useCallback(
		(id: string) => {
			const draft = drafts.find((candidate) => candidate.id === id);
			if (draft) openCreateSheet(formFromDraft(draft.data, optionListIds), id);
		},
		[drafts, optionListIds, openCreateSheet],
	);

	const draftItems = useMemo(
		() =>
			drafts.map((draft) => {
				const form = formFromDraft(draft.data, optionListIds);
				return {
					id: draft.id,
					title: form.title,
					summary: draftSummary(form),
					savedLabel: savedAgo(draft.updatedAt),
				};
			}),
		[drafts, optionListIds],
	);

	/** The queue's trash on a draft: asks, then the card fades and the row goes. */
	const confirmDiscardDraft = useCallback(
		(id: string) => {
			const title = draftItems.find((draft) => draft.id === id)?.title.trim();
			showDrawer(
				"Discard this draft?",
				<ConfirmDelete
					title={title || "Untitled decision"}
					message={`${title ? `“${title}”` : "This draft"} will be deleted. Your partner never saw it.`}
					onCancel={hideDrawer}
					onConfirm={() => {
						hideDrawer();
						setLeavingDrafts((current) => [...current, id]);
					}}
				/>,
				{ type: "confirmDelete" },
			);
		},
		[draftItems, showDrawer, hideDrawer],
	);

	const finishDiscardingDraft = useCallback(
		(id: string) => {
			setLeavingDrafts((current) => current.filter((leavingId) => leavingId !== id));
			void removeDraft(id);
		},
		[removeDraft],
	);

	// Load onboarding flags from AsyncStorage
	useEffect(() => {
		if (!userContext?.userId) return;
		let cancelled = false;
		(async () => {
			const [welcome, partnerIntro] = await Promise.all([
				getSeenWelcomeDecision(userContext.userId),
				getSeenPartnerIntro(userContext.userId),
			]);
			if (!cancelled) {
				setSeenWelcomeDecisionState(welcome);
				setSeenPartnerIntroState(partnerIntro);
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [userContext?.userId]);

	// Re-push the sheet's content whenever anything it renders from changes.
	// Guarded by `drawerType` so the confirm-delete sheet is never overwritten
	// by the form.
	//
	// The dependency is the render callback itself, not a hand-written list of
	// what it reads. The hand-written list had drifted: it named `formData` but
	// not `creating`, so the open sheet never learned the create was in flight,
	// its submit button stayed live and a second tap created a second decision.
	// `renderCreateDecisionContent` is `useCallback`ed with its own deps, so it
	// changes identity exactly when the sheet would render differently — one
	// list to keep correct instead of two.
	useEffect(() => {
		if (isDrawerVisible && drawerType === "createDecision") {
			updateContent(renderCreateDecisionContent(), createSheetTitle);
		}
	}, [renderCreateDecisionContent, createSheetTitle, updateContent, isDrawerVisible, drawerType]);

	// UI state handlers
	const handleToggleDecision = (decisionId: string) => {
		setDecisions((prev) =>
			prev.map((decision) =>
				decision.id === decisionId ? { ...decision, expanded: !decision.expanded } : decision,
			),
		);
	};

	const handleToggleAll = () => {
		const newCollapsedState = !allCollapsed;
		setAllCollapsed(newCollapsedState);
		setDecisions((prev) => prev.map((decision) => ({ ...decision, expanded: !newCollapsedState })));
	};

	const handleDismissWelcome = useCallback(async () => {
		if (!userContext?.userId) return;
		await setSeenWelcomeDecision(userContext.userId);
		setSeenWelcomeDecisionState(true);
	}, [userContext?.userId]);

	const handleDismissPartnerIntro = useCallback(async () => {
		if (!userContext?.userId) return;
		await setSeenPartnerIntro(userContext.userId);
		setSeenPartnerIntroState(true);
	}, [userContext?.userId]);

	/**
	 * CollapsibleCard resolved the selected option itself before calling
	 * `onDecide` (CollapsibleCard.tsx:109-114); the pure card does not know the
	 * option ids the hook wants, so the screen resolves it here instead. Poll
	 * mode never needed one — `handlePollVote` reads the selection off the
	 * decision (index.tsx:326-330, before).
	 */
	const handleDecide = useCallback(
		(decision: UIDecision) => {
			// A vote, like a create, is when the notification pre-prompt is offered.
			const offerPrompt = () => noteFirstAction(userContext?.partnerName);
			if (decision.type === "poll") {
				void Promise.resolve(handlePollVote(decision.id)).then(offerPrompt);
				return;
			}
			const selected = (decision.options ?? []).find((option) => option.selected);
			if (selected) void Promise.resolve(handleVote(decision.id, selected.id)).then(offerPrompt);
		},
		[handlePollVote, handleVote, noteFirstAction, userContext?.partnerName],
	);

	/**
	 * Saving leaves edit mode whether or not the write succeeded, which is what
	 * `saveInlineEditing` did (CollapsibleCard.tsx:149-159). A failure is not
	 * silent: the hook writes it to `error`, and the strip above the list says so.
	 */
	const handleSaveEdit = useCallback(
		(decision: UIDecision, draft: DecisionEditDraft) => {
			setEditingCardId(null);
			void updateDecisionInline(decision.id, toInlineEditPayload(decision, draft));
		},
		[updateDecisionInline],
	);

	const startLeaving = useCallback((decisionId: string, how: "archive" | "delete") => {
		setLeaving((current) => ({ ...current, [decisionId]: how }));
	}, []);

	const finishLeaving = useCallback(
		(decisionId: string) => {
			const how = leaving[decisionId];
			setLeaving((current) => {
				const next = { ...current };
				delete next[decisionId];
				return next;
			});
			if (how === "archive") void archiveExistingDecision(decisionId);
			else if (how === "delete") void softDeleteExistingDecision(decisionId);
		},
		[leaving, archiveExistingDecision, softDeleteExistingDecision],
	);

	/**
	 * Delete asks first (Chase's ruling 2026-09-20). Since migration 024 it is
	 * a soft delete — the row stays in the database — but nothing in the app
	 * brings it back, so to the two of them it is still gone for good.
	 *
	 * Only an open decision offers Delete. A decided one offers Archive
	 * instead, which asks nothing: History keeps it, and History can bring it
	 * back.
	 */
	const confirmDelete = useCallback(
		(decision: UIDecision) => {
			showDrawer(
				"Delete this decision?",
				<ConfirmDelete
					title={decision.title}
					message={`“${decision.title}” is removed for both of you. This cannot be undone.`}
					onCancel={hideDrawer}
					onConfirm={() => {
						hideDrawer();
						startLeaving(decision.id, "delete");
					}}
				/>,
				{ type: "confirmDelete" },
			);
		},
		[showDrawer, hideDrawer, startLeaving],
	);

	/* ---------------------------------------------------------------------- */
	/* filtering                                                               */
	/* ---------------------------------------------------------------------- */

	// Every card's props and bucket, computed once per render and reused by
	// the list below — the bucket is read off the same props the card draws.
	const items = useMemo(
		() =>
			userContext
				? decisions.map((decision) => {
						const card = toDecisionCardProps(decision, pollVotes[decision.id] || {}, userContext);
						return { decision, card, bucket: bucketOf(card) };
					})
				: [],
		[decisions, pollVotes, userContext],
	);

	const { visible, counts } = useMemo(
		() => applyQueueFilter(items, filter, query),
		[items, filter, query],
	);

	const allIds = useMemo(() => items.map((item) => item.decision.id), [items]);
	const matchedIds = useMemo(() => visible.map((item) => item.decision.id), [visible]);
	const {
		shown,
		exiting,
		done: finishExit,
	} = useQueuePresence(matchedIds, `${filter}\u0000${query}`, allIds);
	const rendered = items.filter(
		(item) => shown.has(item.decision.id) || exiting.has(item.decision.id),
	);

	const handleFilterChange = useCallback(
		(next: QueueFilter) => {
			setFilter(next);
			// The list changing under a screen reader is silent otherwise.
			const count = next === "all" ? counts.all : counts[next];
			const what = next === "all" ? "all" : bucketLabel(next, userContext?.partnerName ?? null);
			AccessibilityInfo.announceForAccessibility?.(
				`Showing ${what}, ${count} ${count === 1 ? "decision" : "decisions"}`,
			);
		},
		[counts, userContext?.partnerName],
	);

	const cancelSearch = useCallback(() => {
		setQuery("");
		setSearchOpen(false);
	}, []);

	const closeSearch = useCallback(() => {
		setQuery((current) => current.trim());
		setSearchOpen(false);
	}, []);

	/** "No decisions match 'pizza'" → start one called that. */
	const createFromQuery = useCallback(() => {
		const title = query.trim();
		cancelSearch();
		// The search is the baseline: closing straight away asks nothing.
		openCreateSheet({ ...EMPTY_FORM, title });
	}, [query, cancelSearch, openCreateSheet]);

	/* ---------------------------------------------------------------------- */
	/* notifications                                                           */
	/* ---------------------------------------------------------------------- */

	const scrollRef = useRef<ScrollView>(null);
	const contentRef = useRef<View>(null);
	const cardNodes = useRef(new Map<string, View>());
	/** The card a tapped notification opened, waiting to be scrolled to. */
	const [revealId, setRevealId] = useState<string | null>(null);

	/** One stable ref callback per card, so a re-render does not re-attach them all. */
	const cardRefs = useRef(new Map<string, (node: View | null) => void>());
	const cardRef = useCallback((id: string) => {
		let callback = cardRefs.current.get(id);
		if (!callback) {
			callback = (node: View | null) => {
				if (node) cardNodes.current.set(id, node);
				else cardNodes.current.delete(id);
			};
			cardRefs.current.set(id, callback);
		}
		return callback;
	}, []);

	// A tapped notification: show everything, open that card, scroll to it.
	useEffect(() => {
		if (!pendingDecisionId || loading) return;
		if (!decisions.some((decision) => decision.id === pendingDecisionId)) {
			const timer = setTimeout(clearPendingDecision, PENDING_TARGET_GRACE_MS);
			return () => clearTimeout(timer);
		}
		const target = pendingDecisionId;
		clearPendingDecision();
		setFilter("all");
		setQuery("");
		setSearchOpen(false);
		setDecisions((prev) =>
			prev.map((decision) => (decision.id === target ? { ...decision, expanded: true } : decision)),
		);
		setRevealId(target);
	}, [pendingDecisionId, loading, decisions, clearPendingDecision, setDecisions]);

	useEffect(() => {
		if (!revealId) return;
		const timer = setTimeout(() => {
			setRevealId(null);
			const card = cardNodes.current.get(revealId);
			const content = contentRef.current;
			if (!card || !content) return;
			card.measureLayout(
				content,
				(_x, y) =>
					scrollRef.current?.scrollTo({ y: Math.max(0, y - REVEAL_MARGIN), animated: !reducedMotion }),
				() => {},
			);
		}, REVEAL_DELAY_MS);
		return () => clearTimeout(timer);
	}, [revealId, reducedMotion]);

	// While the queue is focused, its open cards are "on screen": a push about
	// one of them arrives without a banner (lib/notifications).
	const expandedKey = useMemo(
		() =>
			decisions
				.filter((decision) => decision.expanded)
				.map((decision) => decision.id)
				.join(","),
		[decisions],
	);
	useFocusEffect(
		useCallback(() => {
			setDecisionsOnScreen(expandedKey ? expandedKey.split(",") : []);
			return () => setDecisionsOnScreen([]);
		}, [expandedKey]),
	);

	const filtering = filter !== "all" || query.trim() !== "";
	const nothingMatches = filtering && shown.size === 0 && exiting.size === 0;

	if (loading) {
		return (
			<ContentLayout scrollable={true}>
				<View className="flex-1 items-center justify-center">
					<Caption>Loading decisions…</Caption>
				</View>
			</ContentLayout>
		);
	}

	return (
		<View className="flex-1">
			<ContentLayout scrollable={true} footerInset={FIXED_FOOTER_HEIGHT} scrollRef={scrollRef}>
				{/* The origin a card is measured from when a notification opens it. */}
				<View ref={contentRef} collapsable={false}>
					{error ? <ErrorStrip testID="decision-queue-error" message={error} /> : null}

					<View className="mb-6">
						<View className="flex-row items-center justify-between">
							<Eyebrow>Decision Queue</Eyebrow>
							<CollapseAllButton allCollapsed={allCollapsed} onPress={handleToggleAll} />
						</View>

						<Display className="mt-2">
							What are we <Display.Strong>deciding today?</Display.Strong>
						</Display>

						{userContext && decisions.length > 0 ? (
							<QueueFilterBar
								counts={counts}
								filter={filter}
								onFilterChange={handleFilterChange}
								you={userContext.userName}
								partner={userContext.partnerName}
								query={query}
								onQueryChange={setQuery}
								searchOpen={searchOpen}
								onOpenSearch={() => setSearchOpen(true)}
								onCloseSearch={closeSearch}
								onCancelSearch={cancelSearch}
							/>
						) : userContext ? (
							<DuoRow decisions={decisions} you={userContext.userName} partner={userContext.partnerName} />
						) : null}
					</View>

					{/* The author's own drafts. They are nobody's turn, so a status chip
				    or a search hides them; "all" brings them back. */}
					{filtering ? null : (
						<DraftsSection
							drafts={draftItems}
							leavingIds={leavingDrafts}
							onOpen={openDraft}
							onDiscard={confirmDiscardDraft}
							onLeft={finishDiscardingDraft}
						/>
					)}

					{/* Partner intro: second user who just joined, has partner and decisions */}
					{decisions.length > 0 && userContext?.partnerId && seenPartnerIntro === false && (
						<IntroCard content={PARTNER_INTRO} onDismiss={handleDismissPartnerIntro} />
					)}

					{/* Welcome: first-time user with an empty queue */}
					{decisions.length === 0 && seenWelcomeDecision === false && userContext && (
						<IntroCard content={WELCOME_DECISION} onDismiss={handleDismissWelcome} />
					)}

					{/* The empty queue itself — shown whatever the welcome flag says. */}
					{decisions.length === 0 && <EmptyQueue onCreate={showCreateDecisionDrawer} />}

					{nothingMatches ? (
						<NoMatches
							query={query.trim()}
							copy={emptyFilterCopy(filter, counts, userContext?.partnerName ?? null)}
							onShowAll={() => handleFilterChange("all")}
							onCreate={createFromQuery}
						/>
					) : null}

					<ResponsiveCardList>
						{rendered.map(({ decision, card }, index) => {
							if (!userContext) return null;
							const filteredOut = exiting.has(decision.id);

							return (
								<StaggerIn key={decision.id} index={Math.min(index, STAGGER_CAP)}>
									<View ref={cardRef(decision.id)} collapsable={false}>
										{/* Out of the filter: the same fade-and-settle an
								    archive gets, then it stops rendering. */}
										<LeaveOut leaving={filteredOut} onLeft={() => finishExit(decision.id)}>
											<LeaveOut
												testID={`decision-leave-${decision.id}`}
												leaving={leaving[decision.id] !== undefined}
												onLeft={() => finishLeaving(decision.id)}
											>
												<DecisionCard
													{...card}
													expanded={decision.expanded}
													editing={editingCardId === decision.id}
													submitting={voting === decision.id}
													// The hooks keep one error for the screen, not one per
													// decision, so the strip above the list is where it shows.
													error={null}
													onToggle={() => handleToggleDecision(decision.id)}
													onOptionSelect={(optionId: string) => selectOption(decision.id, optionId)}
													onDecide={() => handleDecide(decision)}
													onEdit={() => setEditingCardId(decision.id)}
													onCancelEdit={() => setEditingCardId(null)}
													onSaveEdit={(draft) => handleSaveEdit(decision, draft)}
													onDelete={() => confirmDelete(decision)}
													onArchive={() => startLeaving(decision.id, "archive")}
												/>
											</LeaveOut>
										</LeaveOut>
									</View>
								</StaggerIn>
							);
						})}
					</ResponsiveCardList>
				</View>
			</ContentLayout>

			<FixedFooter background="transparent">
				<FooterPill label="Create Decision" onPress={showCreateDecisionDrawer} />
			</FixedFooter>
		</View>
	);
}
