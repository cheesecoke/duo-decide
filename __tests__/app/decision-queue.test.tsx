import * as React from "react";
import { act, render, screen, userEvent, waitFor, within } from "@testing-library/react-native";

import type { UIDecision } from "@/hooks/decision-queue/useDecisionsData";
import type { UserContext } from "@/types/database";

/**
 * The Decision Queue screen, with the three data hooks mocked.
 *
 * The screen is presentation and wiring, so that is what is asserted: that the
 * mapper's output reaches the real `DecisionCard` (a vote card and a poll card
 * read correctly without either one being handed hand-written props), that
 * every action in FEATURE-INVENTORY §1.10's table still reaches the same hook
 * function, and that the one behaviour Chase added — confirm before delete —
 * cannot delete anything by itself.
 *
 * The drawer is mocked rather than mounted: `BottomDrawer` lives in the tabs
 * layout, not in this screen, so the sheet's content arrives here as the node
 * handed to `showDrawer` and is rendered on its own.
 *
 * nativewind/babel is off under jest (babel.config.js) and the Reanimated mock
 * lands every value on its target, so nothing here asserts a class or a frame.
 */

const mockYou: UserContext = {
	userId: "user-1",
	userName: "Chase",
	coupleId: "couple-1",
	partnerId: "user-2",
	partnerName: "Sam",
};

/* ------------------------------------------------------------------ mocks - */

const mockHooks = {
	decisions: [] as UIDecision[],
	pollVotes: {} as Record<string, Record<string, string>>,
	loading: false,
	error: null as string | null,
	voting: null as string | null,
	setDecisions: jest.fn(),
	handleVote: jest.fn(),
	handlePollVote: jest.fn(),
	selectOption: jest.fn(),
	createNewDecision: jest.fn(),
	updateExistingDecision: jest.fn(),
	updateDecisionInline: jest.fn(),
	archiveExistingDecision: jest.fn(),
	softDeleteExistingDecision: jest.fn(),
};

const mockDrawer = {
	showDrawer: jest.fn(),
	hideDrawer: jest.fn(),
	requestClose: jest.fn(),
	updateContent: jest.fn(),
	isVisible: false,
	drawerType: null as string | null,
};

jest.mock("@/hooks/decision-queue/useDecisionsData", () => ({
	useDecisionsData: () => ({
		decisions: mockHooks.decisions,
		setDecisions: mockHooks.setDecisions,
		pollVotes: mockHooks.pollVotes,
		setPollVotes: jest.fn(),
		loading: mockHooks.loading,
		error: mockHooks.error,
		setError: jest.fn(),
	}),
}));

jest.mock("@/hooks/decision-queue/useDecisionVoting", () => ({
	useDecisionVoting: () => ({
		voting: mockHooks.voting,
		handleVote: mockHooks.handleVote,
		handlePollVote: mockHooks.handlePollVote,
		selectOption: mockHooks.selectOption,
	}),
}));

// `creating` is real state here, not a pinned `false`: the hook raises it for
// the life of the create call (useDecisionManagement.ts:22,83) and the open
// sheet is re-rendered off it, which is the whole of the double-submit guard.
jest.mock("@/hooks/decision-queue/useDecisionManagement", () => {
	// eslint-disable-next-line @typescript-eslint/no-require-imports
	const ReactLib = require("react");
	return {
		useDecisionManagement: () => {
			const [creating, setCreating] = ReactLib.useState(false);
			// Deliberately NOT useCallback'ed: the real hook mints fresh functions on
			// every render (useDecisionManagement.ts has no memoisation), and a mock
			// with stable identities hid an infinite re-push loop in the screen
			// (final re-review, 2026-09-20). The mock now has the real hook's shape.
			const createNewDecision = async (form: unknown) => {
				setCreating(true);
				try {
					return await mockHooks.createNewDecision(form);
				} finally {
					setCreating(false);
				}
			};
			return {
				creating,
				createNewDecision,
				updateExistingDecision: (...args: unknown[]) => mockHooks.updateExistingDecision(...args),
				updateDecisionInline: (...args: unknown[]) => mockHooks.updateDecisionInline(...args),
				archiveExistingDecision: (...args: unknown[]) => mockHooks.archiveExistingDecision(...args),
				softDeleteExistingDecision: (...args: unknown[]) =>
					mockHooks.softDeleteExistingDecision(...args),
				updateOptions: jest.fn(),
			};
		},
	};
});

jest.mock("@/context/drawer-provider", () => ({
	useDrawer: () => mockDrawer,
}));

jest.mock("@/context/user-context-provider", () => ({
	useUserContext: () => ({ userContext: mockYou }),
}));

// One array, not a fresh one per render: the real provider holds it in state,
// and `renderCreateDecisionContent` — now the create-sheet effect's only
// dependency — closes over it.
const mockOptionLists = { optionLists: [] as unknown[] };
jest.mock("@/context/option-lists-provider", () => ({
	useOptionLists: () => mockOptionLists,
}));

// Drafts (migration 028): the hook's list and its two writes, controlled here.
const mockDrafts = {
	drafts: [] as { id: string; data: unknown; updatedAt: string }[],
	saveDraft: jest.fn(),
	removeDraft: jest.fn(),
};
jest.mock("@/hooks/decision-queue/useDecisionDrafts", () => ({
	useDecisionDrafts: () => mockDrafts,
}));

// The onboarding flags are AsyncStorage reads; "already seen" is the state
// every test but the welcome ones wants.
const mockOnboarding = { welcome: true, partnerIntro: true };
jest.mock("@/lib/onboardingStorage", () => ({
	getSeenWelcomeDecision: () => Promise.resolve(mockOnboarding.welcome),
	setSeenWelcomeDecision: jest.fn(() => Promise.resolve()),
	getSeenPartnerIntro: () => Promise.resolve(mockOnboarding.partnerIntro),
	setSeenPartnerIntro: jest.fn(() => Promise.resolve()),
}));

// Push notifications (context/notifications-provider): the pre-prompt hook
// and a tapped notification's target, controlled here.
const mockNotifications = {
	noteFirstAction: jest.fn(),
	pendingDecisionId: null as string | null,
	clearPendingDecision: jest.fn(),
};
jest.mock("@/context/notifications-provider", () => ({
	useNotifications: () => mockNotifications,
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const Home = require("@/app/(protected)/(tabs)/index").default;

/* --------------------------------------------------------------- fixtures - */

function decision(over: Partial<UIDecision> = {}): UIDecision {
	return {
		id: "d1",
		title: "Where are we eating?",
		description: "Somewhere we have not been.",
		deadline: "2026-09-25",
		creator_id: "user-2",
		partner_id: "user-1",
		couple_id: "couple-1",
		type: "vote",
		status: "pending",
		current_round: 1,
		decided_by: null,
		decided_at: null,
		final_decision: null,
		created_at: "2026-09-01T00:00:00Z",
		updated_at: "2026-09-01T00:00:00Z",
		expanded: true,
		createdBy: "Sam",
		details: "Somewhere we have not been.",
		options: [
			{ id: "o1", title: "Tacos", selected: false },
			{ id: "o2", title: "Ramen", selected: false },
		],
		...over,
	};
}

/**
 * Render the screen and let the onboarding flags land.
 *
 * `getSeenWelcomeDecision` / `getSeenPartnerIntro` are promises, so the two
 * `useState`s they feed settle a microtask after the first paint. Flushing
 * here — rather than letting each test discover it — is what keeps the run
 * free of "not wrapped in act(...)" noise and what makes "the welcome card is
 * absent" mean absent rather than not-yet-arrived.
 */
async function renderScreen() {
	const view = render(<Home />);
	await act(async () => {});
	return view;
}

beforeEach(() => {
	mockHooks.decisions = [];
	mockHooks.pollVotes = {};
	mockHooks.loading = false;
	mockHooks.error = null;
	mockHooks.voting = null;
	mockDrawer.isVisible = false;
	mockDrawer.drawerType = null;
	mockOnboarding.welcome = true;
	mockOnboarding.partnerIntro = true;
	mockDrafts.drafts = [];
	mockDrafts.saveDraft.mockReset().mockResolvedValue(null);
	mockDrafts.removeDraft.mockReset().mockResolvedValue(undefined);
	mockNotifications.pendingDecisionId = null;
});

/* ------------------------------------------------------------------ tests - */

describe("the shell", () => {
	it("replaces the screen with one line while loading (inventory §1.10)", async () => {
		mockHooks.loading = true;
		await renderScreen();

		expect(screen.getByText("Loading decisions…")).toBeTruthy();
		expect(screen.queryByText("Decision Queue")).toBeNull();
	});

	it("shows the eyebrow and the headline", async () => {
		await renderScreen();

		expect(screen.getByText("Decision Queue")).toBeTruthy();
		expect(screen.getByText("deciding today?")).toBeTruthy();
	});

	// The duo-row's counts became the filter chips; the bucketing rule itself is
	// table-tested in __tests__/lib/queue-filter.test.ts.
	it("says what the queue holds as one count chip per bucket", async () => {
		mockHooks.decisions = [
			decision(),
			decision({ id: "d2", title: "Which couch?", status: "completed", decidedBy: "Sam" }),
		];
		await renderScreen();

		expect(screen.getByLabelText("Your turn, 1 decision")).toBeTruthy();
		expect(screen.getByLabelText("Sam's turn, 0 decisions")).toBeTruthy();
		expect(screen.getByLabelText("Decided, 1 decision")).toBeTruthy();
	});

	it("keeps the who-line on an empty queue, where there is nothing to filter", async () => {
		await renderScreen();

		expect(screen.getByText("You & Sam · Nothing waiting on either of you")).toBeTruthy();
		expect(screen.queryByTestId("queue-filter-bar")).toBeNull();
	});

	it("shows the error strip, and only when there is an error", async () => {
		await renderScreen();
		expect(screen.queryByTestId("decision-queue-error")).toBeNull();

		mockHooks.error = "Failed to update decision. Please try again.";
		await act(async () => {
			screen.rerender(<Home />);
		});

		expect(
			within(screen.getByTestId("decision-queue-error")).getByText(
				"Failed to update decision. Please try again.",
			),
		).toBeTruthy();
	});
});

describe("the empty queue — the hole in inventory §1.10 item 4", () => {
	it("renders the tile when nothing is queued", async () => {
		await renderScreen();

		const tile = screen.getByTestId("decision-queue-empty");
		expect(within(tile).getByText("Nothing in the queue yet")).toBeTruthy();
		// The 96 px pair, tokens.md §9 (the duo-row's 32 px pair is elsewhere).
		expect(within(tile).getAllByTestId("character")).toHaveLength(2);
	});

	// The tile is the button. It carries no button of its own: the footer pill
	// is already on screen with the same words, and two controls with one
	// accessible name is a thing a screen reader cannot tell apart.
	it("opens the create drawer when pressed, and is the only such control", async () => {
		await renderScreen();

		expect(screen.getAllByLabelText(/Create Decision/)).toHaveLength(1);

		await userEvent.press(screen.getByLabelText(/Nothing in the queue yet/));

		expect(mockDrawer.showDrawer).toHaveBeenCalledWith(
			"Create Decision",
			expect.anything(),
			expect.objectContaining({ type: "createDecision" }),
		);
	});

	it("is gone as soon as there is a decision", async () => {
		mockHooks.decisions = [decision()];
		await renderScreen();

		expect(screen.queryByText("Nothing in the queue yet")).toBeNull();
	});

	// index.tsx before: the welcome card was the empty state, so a user who had
	// dismissed it saw a blank screen.
	it("still renders once the welcome card has been dismissed", async () => {
		mockOnboarding.welcome = false;
		await renderScreen();
		await screen.findByText(/welcome to Duo/);

		expect(screen.getByText("Nothing in the queue yet")).toBeTruthy();
	});
});

describe("the intro cards", () => {
	it("welcomes a first-time user with an empty queue", async () => {
		mockOnboarding.welcome = false;
		await renderScreen();

		expect(await screen.findByText(/welcome to Duo/)).toBeTruthy();
		// The four "how it works" lines (inventory §1.10 item 4).
		expect(screen.getByText(/Vote = you add the options/)).toBeTruthy();
	});

	it("introduces a partner who joined a queue that already has decisions", async () => {
		mockOnboarding.partnerIntro = false;
		mockHooks.decisions = [decision()];
		await renderScreen();

		expect(await screen.findByText("Welcome, here's how decisions work!")).toBeTruthy();
	});

	it("shows neither once both flags are set", async () => {
		mockHooks.decisions = [decision()];
		await renderScreen();

		expect(screen.queryByText(/welcome to Duo/)).toBeNull();
		expect(screen.queryByText("Welcome, here's how decisions work!")).toBeNull();
	});
});

describe("the cards — what the mapper hands the real DecisionCard", () => {
	it("reads a vote card: who made it, its badge and its CTA", async () => {
		mockHooks.decisions = [decision()];
		await renderScreen();

		const card = screen.getByLabelText("Where are we eating?");
		expect(within(card).getByText("Pending")).toBeTruthy();
		expect(within(card).getByText("Created by Sam")).toBeTruthy();
		// Two options, none selected — inventory's DecisionDecideButton row 7.
		expect(within(card).getByText("Select option")).toBeTruthy();
	});

	it("reads a poll card off the ledger, keyed by display name", async () => {
		mockHooks.decisions = [
			decision({ id: "d2", title: "Which couch?", type: "poll", current_round: 2 }),
		];
		mockHooks.pollVotes = { d2: { Chase: "o1" } };
		await renderScreen();

		const card = screen.getByLabelText("Which couch?");
		// Only you have voted: badge "Waiting", CTA row 3.
		expect(within(card).getByText("Waiting")).toBeTruthy();
		expect(within(card).getByText("Vote Submitted")).toBeTruthy();
		expect(within(card).getByText("Round 2")).toBeTruthy();
		expect(within(card).getByText("Chase: voted")).toBeTruthy();
		expect(within(card).getByText("Sam: waiting")).toBeTruthy();
	});

	it("marks the card with a write in flight as submitting", async () => {
		mockHooks.decisions = [
			decision({
				options: [
					{ id: "o1", title: "Tacos", selected: true },
					{ id: "o2", title: "Ramen", selected: false },
				],
			}),
		];
		mockHooks.voting = "d1";
		await renderScreen();

		expect(screen.getByText("Submitting…")).toBeTruthy();
	});
});

describe("the action table (inventory §1.10)", () => {
	it("tap an option → selectOption, a local selection only", async () => {
		mockHooks.decisions = [decision()];
		await renderScreen();

		await userEvent.press(screen.getByLabelText("Tacos"));

		expect(mockHooks.selectOption).toHaveBeenCalledWith("d1", "o1");
		expect(mockHooks.handleVote).not.toHaveBeenCalled();
	});

	it("decide → handleVote with the option the user selected", async () => {
		mockHooks.decisions = [
			decision({
				options: [
					{ id: "o1", title: "Tacos", selected: false },
					{ id: "o2", title: "Ramen", selected: true },
				],
			}),
		];
		await renderScreen();

		expect(screen.getByText("Decide")).toBeTruthy();
		await userEvent.press(screen.getByTestId("decision-card-cta"));

		expect(mockHooks.handleVote).toHaveBeenCalledWith("d1", "o2");
	});

	it("submit vote → handlePollVote, which reads the selection itself", async () => {
		mockHooks.decisions = [
			decision({
				type: "poll",
				options: [
					{ id: "o1", title: "Tacos", selected: true },
					{ id: "o2", title: "Ramen", selected: false },
				],
			}),
		];
		await renderScreen();

		expect(screen.getByText("Submit Vote")).toBeTruthy();
		await userEvent.press(screen.getByTestId("decision-card-cta"));

		expect(mockHooks.handlePollVote).toHaveBeenCalledWith("d1");
		expect(mockHooks.handleVote).not.toHaveBeenCalled();
	});

	it("tap the chevron → the one card's expanded flag flips", async () => {
		mockHooks.decisions = [decision()];
		await renderScreen();

		await userEvent.press(screen.getByLabelText("Collapse"));

		const update = mockHooks.setDecisions.mock.calls[0][0] as (d: UIDecision[]) => UIDecision[];
		expect(update([decision(), decision({ id: "d9" })]).map((d) => d.expanded)).toEqual([
			false,
			true,
		]);
	});

	it("collapse all → every card, then expand all", async () => {
		mockHooks.decisions = [decision(), decision({ id: "d2", title: "Which couch?" })];
		await renderScreen();

		await userEvent.press(screen.getByLabelText("Collapse all"));

		const collapse = mockHooks.setDecisions.mock.calls[0][0] as (d: UIDecision[]) => UIDecision[];
		expect(collapse(mockHooks.decisions).map((d) => d.expanded)).toEqual([false, false]);

		// The button is the other one now (IconUnfoldMore, inventory §1.10 item 2).
		await userEvent.press(screen.getByLabelText("Expand all"));

		const expand = mockHooks.setDecisions.mock.calls[1][0] as (d: UIDecision[]) => UIDecision[];
		expect(expand(mockHooks.decisions).map((d) => d.expanded)).toEqual([true, true]);
	});

	it("save an inline edit → updateDecisionInline, in the hook's own shape", async () => {
		mockHooks.decisions = [decision({ createdBy: "Chase", creator_id: "user-1" })];
		await renderScreen();

		await userEvent.press(screen.getByLabelText("Edit decision"));
		await userEvent.press(screen.getByLabelText("Save edit"));

		expect(mockHooks.updateDecisionInline).toHaveBeenCalledWith("d1", {
			title: "Where are we eating?",
			details: "Somewhere we have not been.",
			deadline: "2026-09-25",
			options: [
				{ id: "o1", title: "Tacos", selected: false },
				{ id: "o2", title: "Ramen", selected: false },
			],
		});
	});

	it("cancel an inline edit → out of edit mode, and nothing written", async () => {
		mockHooks.decisions = [decision({ createdBy: "Chase", creator_id: "user-1" })];
		await renderScreen();

		await userEvent.press(screen.getByLabelText("Edit decision"));
		expect(screen.getByLabelText("Title")).toBeTruthy();

		await userEvent.press(screen.getByLabelText("Cancel edit"));

		// The title input is gone, and the edit affordance is back.
		expect(screen.queryByLabelText("Title")).toBeNull();
		expect(screen.getByLabelText("Edit decision")).toBeTruthy();
		expect(mockHooks.updateDecisionInline).not.toHaveBeenCalled();
	});

	it("the footer pill opens the create drawer", async () => {
		mockHooks.decisions = [decision()];
		await renderScreen();

		await userEvent.press(screen.getByLabelText("Create Decision"));

		expect(mockDrawer.showDrawer).toHaveBeenCalledWith(
			"Create Decision",
			expect.anything(),
			expect.objectContaining({ type: "createDecision" }),
		);
	});

	it("dismissing the welcome card writes the flag", async () => {
		mockOnboarding.welcome = false;
		await renderScreen();
		await screen.findByText(/welcome to Duo/);

		await userEvent.press(screen.getByLabelText("Got it"));

		expect(screen.queryByText(/welcome to Duo/)).toBeNull();
	});
});

/**
 * Chase's ruling 2026-09-20. The card only *asks* (`onDelete` is a plain
 * callback, decision-card.model.ts); the screen is what confirms. Since
 * migration 024 the write is a soft delete, made once the card has left.
 */
describe("delete asks first", () => {
	/** An open decision you created: ⋮ → "Delete decision". */
	async function pressDelete() {
		mockHooks.decisions = [decision({ createdBy: "Chase", creator_id: "user-1" })];
		await renderScreen();

		await userEvent.press(screen.getByLabelText("More"));
		await userEvent.press(screen.getByLabelText("Delete decision"));

		expect(mockHooks.softDeleteExistingDecision).not.toHaveBeenCalled();
		expect(mockDrawer.showDrawer).toHaveBeenCalledWith("Delete this decision?", expect.anything(), {
			type: "confirmDelete",
		});
		return mockDrawer.showDrawer.mock.calls[0][1] as React.ReactElement<{
			onConfirm(): void;
			onCancel(): void;
		}>;
	}

	/** The sheet on its own — the screen is unmounted, so nothing behind it can delete. */
	async function openTheSheet() {
		const node = await pressDelete();
		screen.unmount();
		render(node);
	}

	it("names the decision in the sheet", async () => {
		await openTheSheet();

		expect(
			screen.getByText("“Where are we eating?” is removed for both of you. This cannot be undone."),
		).toBeTruthy();
	});

	it("keep it → nothing is deleted", async () => {
		await openTheSheet();

		await userEvent.press(screen.getByLabelText("Keep it"));

		expect(mockHooks.softDeleteExistingDecision).not.toHaveBeenCalled();
		expect(mockDrawer.hideDrawer).toHaveBeenCalled();
	});

	it("delete → the sheet closes, the card leaves, then one soft delete", async () => {
		const node = await pressDelete();

		await act(async () => node.props.onConfirm());
		expect(mockDrawer.hideDrawer).toHaveBeenCalled();
		// Leaving: hidden from assistive tech (so RNTL's default query skips it) and inert.
		expect(screen.queryByTestId("decision-leave-d1")).toBeNull();
		expect(
			screen.getByTestId("decision-leave-d1", { includeHiddenElements: true }).props.pointerEvents,
		).toBe("none");

		await waitFor(() => expect(mockHooks.softDeleteExistingDecision).toHaveBeenCalledTimes(1));
		expect(mockHooks.softDeleteExistingDecision).toHaveBeenCalledWith("d1");
		expect(mockHooks.archiveExistingDecision).not.toHaveBeenCalled();
	});
});

/**
 * Chase, Nov 2026: decided decisions pile up on the queue. A decided card's
 * ⋮ says Archive — for either partner, and with no confirm, because History
 * keeps it and can move it back.
 */
describe("archive a decided decision", () => {
	const decided = (over: Partial<UIDecision> = {}) =>
		decision({
			status: "completed",
			decided_by: "user-1",
			decidedBy: "Chase",
			final_decision: "o1",
			options: [
				{ id: "o1", title: "Tacos", selected: true },
				{ id: "o2", title: "Ramen", selected: false },
			],
			...over,
		});

	it("offers Archive and not Delete, on a card your partner created", async () => {
		mockHooks.decisions = [decided()];
		await renderScreen();

		await userEvent.press(screen.getByLabelText("More"));

		expect(screen.getByLabelText("Archive")).toBeTruthy();
		expect(screen.queryByLabelText("Delete decision")).toBeNull();
	});

	it("archive → no sheet, the card leaves, then one archive write", async () => {
		mockHooks.decisions = [decided({ createdBy: "Chase", creator_id: "user-1" })];
		await renderScreen();

		await userEvent.press(screen.getByLabelText("More"));
		await userEvent.press(screen.getByLabelText("Archive"));

		expect(mockDrawer.showDrawer).not.toHaveBeenCalled();
		// Hidden from assistive tech (so RNTL's default query skips it) and inert.
		expect(screen.queryByTestId("decision-leave-d1")).toBeNull();
		expect(
			screen.getByTestId("decision-leave-d1", { includeHiddenElements: true }).props.pointerEvents,
		).toBe("none");
		await waitFor(() => expect(mockHooks.archiveExistingDecision).toHaveBeenCalledTimes(1));
		expect(mockHooks.archiveExistingDecision).toHaveBeenCalledWith("d1");
		expect(mockHooks.softDeleteExistingDecision).not.toHaveBeenCalled();
	});

	it("an open card your partner created has no ⋮ at all", async () => {
		mockHooks.decisions = [decision()];
		await renderScreen();

		expect(screen.queryByLabelText("More")).toBeNull();
	});
});

/**
 * I2 from the PLAN-3 final review.
 *
 * The screen re-pushes the create sheet through `updateContent` whenever what
 * it renders from changes. The dependency list had drifted off the render
 * callback and no longer named `creating`, so a sheet that was already open
 * never learned a create was in flight: its submit button stayed live and a
 * second tap made a second decision.
 *
 * `CreateDecisionForm` refusing a press while `isSubmitting` is already
 * covered (create-decision-form.test.tsx). What is asserted here is the half
 * that was broken — that the flag reaches the mounted sheet at all — so the
 * drawer is wired up for real rather than thrown away by a jest.fn.
 */
describe("the create sheet, while a create is in flight", () => {
	let pushSheet: ((node: React.ReactNode) => void) | null = null;

	/** `BottomDrawer` in miniature: it keeps the node it was last handed. */
	function Harness() {
		const [sheet, setSheet] = React.useState<React.ReactNode>(null);
		pushSheet = setSheet;
		return (
			<>
				<Home />
				{sheet}
			</>
		);
	}

	beforeEach(() => {
		mockDrawer.showDrawer.mockImplementation(
			(_title: string, node: React.ReactNode, options?: { type?: string }) => {
				mockDrawer.isVisible = true;
				mockDrawer.drawerType = options?.type ?? null;
				pushSheet?.(node);
			},
		);
		mockDrawer.updateContent.mockImplementation((node: React.ReactNode) => pushSheet?.(node));
	});

	afterEach(() => {
		mockDrawer.showDrawer.mockReset();
		mockDrawer.updateContent.mockReset();
		mockHooks.createNewDecision.mockReset();
		pushSheet = null;
	});

	it("settles after opening — the sheet is not re-pushed on every render", async () => {
		// The harness re-renders Home on every push, and the hook mock mints
		// fresh functions on every render, exactly like the real one. With the
		// effect keyed on the render callback and that callback keyed on the
		// hook's functions, this looped without bound (the suite hung).
		mockHooks.decisions = [decision()];
		render(<Harness />);
		await act(async () => {});

		const user = userEvent.setup();
		await user.press(screen.getByLabelText("Create Decision"));
		await act(async () => {});

		// One push from showDrawer, at most a couple of settle-time re-pushes.
		expect(mockDrawer.updateContent.mock.calls.length).toBeLessThan(4);
	});

	it("goes to 'Creating…' and takes no second press", async () => {
		mockHooks.decisions = [decision()];
		let finishCreate: () => void = () => {};
		mockHooks.createNewDecision.mockImplementation(
			() =>
				new Promise((resolve) => {
					finishCreate = () => resolve(null);
				}),
		);

		render(<Harness />);
		await act(async () => {});

		const user = userEvent.setup();
		await user.press(screen.getByLabelText("Create Decision"));
		await user.type(screen.getByLabelText("Title"), "Tacos?");
		// A vote needs two options before it can be created.
		await user.press(screen.getByLabelText("Add Custom Option"));
		await user.type(screen.getByLabelText("Custom option 1"), "Tacos");
		await user.press(screen.getByLabelText("Add Custom Option"));
		await user.type(screen.getByLabelText("Custom option 2"), "Ramen");
		await user.press(screen.getByLabelText("Confirm options"));

		// The pill and the sheet's submit share the label; the sheet is second.
		const submit = screen.getAllByLabelText("Create Decision");
		expect(submit).toHaveLength(2);
		await user.press(submit[1]);

		// The create is still in flight, and the sheet on screen knows it.
		const pending = screen.getByLabelText("Creating…");
		expect(pending.props.accessibilityState).toMatchObject({ disabled: true });

		await user.press(pending);
		expect(mockHooks.createNewDecision).toHaveBeenCalledTimes(1);

		await act(async () => {
			finishCreate();
		});
	});
});

/* -------------------------------------------------------------- filtering - */

describe("filtering the queue", () => {
	const yours = decision({ id: "y1", title: "Where are we eating?" });
	const theirs = decision({
		id: "t1",
		title: "Beach trip in May",
		creator_id: "user-1",
		partner_id: "user-2",
		createdBy: "Chase",
	});
	const decided = decision({
		id: "c1",
		title: "Which couch?",
		status: "completed",
		decidedBy: "Sam",
	});

	beforeEach(() => {
		mockHooks.decisions = [yours, theirs, decided];
	});

	const shownTitles = () =>
		["Where are we eating?", "Beach trip in May", "Which couch?"].filter(
			(title) => screen.queryByText(title) !== null,
		);

	it("shows everything with no chip selected", async () => {
		await renderScreen();
		expect(shownTitles()).toEqual(["Where are we eating?", "Beach trip in May", "Which couch?"]);
	});

	it("a chip narrows the list to its bucket, and reports itself selected", async () => {
		await renderScreen();
		await userEvent.setup().press(screen.getByLabelText("Sam's turn, 1 decision"));

		expect(shownTitles()).toEqual(["Beach trip in May"]);
		expect(screen.getByLabelText("Sam's turn, 1 decision").props.accessibilityState).toEqual({
			selected: true,
		});
	});

	it("tapping the selected chip again shows everything", async () => {
		await renderScreen();
		const user = userEvent.setup();
		await user.press(screen.getByLabelText("Decided, 1 decision"));
		expect(shownTitles()).toEqual(["Which couch?"]);

		await user.press(screen.getByLabelText("Decided, 1 decision"));
		expect(shownTitles()).toEqual(["Where are we eating?", "Beach trip in May", "Which couch?"]);
	});

	it("a card that changes bucket while you look stays put", async () => {
		await renderScreen();
		await userEvent.setup().press(screen.getByLabelText("Your turn, 1 decision"));
		expect(shownTitles()).toEqual(["Where are we eating?"]);

		// Sam's realtime update lands: the decision is now decided.
		mockHooks.decisions = [{ ...yours, status: "completed", decidedBy: "Chase" }, theirs, decided];
		await act(async () => {
			screen.rerender(<Home />);
		});

		expect(shownTitles()).toEqual(["Where are we eating?"]);
		expect(screen.getByLabelText("Your turn, 0 decisions")).toBeTruthy();
	});

	it("an empty bucket says so, and its tile clears the filter", async () => {
		mockHooks.decisions = [yours, decided];
		await renderScreen();
		const user = userEvent.setup();
		await user.press(screen.getByLabelText("Sam's turn, 0 decisions"));

		// The tile waits for the filtered-out cards to finish fading.
		await user.press(await screen.findByText("Sam's all caught up"));
		expect(screen.queryByTestId("decision-queue-no-matches")).toBeNull();
		expect(shownTitles()).toEqual(["Where are we eating?", "Which couch?"]);
	});

	it("search narrows by title, and folds into a pill the chips then narrow", async () => {
		mockHooks.decisions = [
			yours,
			theirs,
			decided,
			decision({ id: "y2", title: "Beach towels", status: "completed", decidedBy: "Sam" }),
		];
		await renderScreen();
		const user = userEvent.setup();

		await user.press(screen.getByLabelText("Search decisions"));
		await user.type(screen.getByTestId("queue-search-input"), "beach", { submitEditing: true });

		expect(screen.queryByText("Where are we eating?")).toBeNull();
		expect(screen.getByText("Beach trip in May")).toBeTruthy();
		expect(screen.getByText("Beach towels")).toBeTruthy();

		// The field folded away; the query is a pill and the counts follow it.
		expect(screen.queryByTestId("queue-search-input")).toBeNull();
		expect(screen.getByLabelText("Search: beach. Edit search")).toBeTruthy();
		await user.press(screen.getByLabelText("Decided, 1 decision"));
		expect(screen.queryByText("Beach trip in May")).toBeNull();
		expect(screen.getByText("Beach towels")).toBeTruthy();

		await user.press(screen.getByLabelText("Clear search"));
		expect(screen.getByText("Which couch?")).toBeTruthy();
	});

	it("a search with no match offers to start that decision", async () => {
		await renderScreen();
		const user = userEvent.setup();
		await user.press(screen.getByLabelText("Search decisions"));
		await user.type(screen.getByTestId("queue-search-input"), "pizza");

		await user.press(await screen.findByText("No decisions match “pizza”"));
		expect(mockDrawer.showDrawer).toHaveBeenCalledWith(
			"Create Decision",
			expect.anything(),
			expect.objectContaining({ type: "createDecision" }),
		);
	});

	it("cancel throws the search away", async () => {
		await renderScreen();
		const user = userEvent.setup();
		await user.press(screen.getByLabelText("Search decisions"));
		// Keyboard still up: `type` would otherwise end with a blur, which folds
		// the field into its pill.
		await user.type(screen.getByTestId("queue-search-input"), "couch", { skipBlur: true });
		expect(shownTitles()).toEqual(["Which couch?"]);

		await user.press(screen.getByLabelText("Cancel search"));
		expect(screen.queryByTestId("queue-search-input")).toBeNull();
		expect(shownTitles()).toEqual(["Where are we eating?", "Beach trip in May", "Which couch?"]);
	});
});

/* ----------------------------------------------------------------- drafts - */

/**
 * Save as draft (migration 028). The drawer is wired up as a miniature
 * `BottomDrawer` again: it keeps the node and title it was last handed, and
 * `close()` is the close circle / scrim — the `onRequestClose` the sheet was
 * opened with, which is what the real provider's `requestClose` calls.
 */
describe("closing the create sheet, and drafts", () => {
	let pushSheet: ((node: React.ReactNode) => void) | null = null;
	let sheetTitle = "";
	let guard: (() => void) | undefined;

	function Harness() {
		const [sheet, setSheet] = React.useState<React.ReactNode>(null);
		pushSheet = setSheet;
		return (
			<>
				<Home />
				{sheet}
			</>
		);
	}

	const close = () => act(() => guard?.());

	beforeEach(() => {
		mockDrawer.showDrawer.mockImplementation(
			(
				title: string,
				node: React.ReactNode,
				options?: { type?: string; onRequestClose?: () => void },
			) => {
				mockDrawer.isVisible = true;
				mockDrawer.drawerType = options?.type ?? null;
				sheetTitle = title;
				guard = options?.onRequestClose;
				pushSheet?.(node);
			},
		);
		mockDrawer.updateContent.mockImplementation((node: React.ReactNode, title?: string) => {
			if (title !== undefined) sheetTitle = title;
			pushSheet?.(node);
		});
		mockDrawer.hideDrawer.mockImplementation(() => {
			mockDrawer.isVisible = false;
			mockDrawer.drawerType = null;
			guard = undefined;
			pushSheet?.(null);
		});
	});

	afterEach(() => {
		mockDrawer.showDrawer.mockReset();
		mockDrawer.updateContent.mockReset();
		mockDrawer.hideDrawer.mockReset();
		mockHooks.createNewDecision.mockReset();
		pushSheet = null;
		guard = undefined;
	});

	async function openSheet() {
		render(<Harness />);
		await act(async () => {});
		const user = userEvent.setup();
		await user.press(screen.getByLabelText("Create Decision"));
		return user;
	}

	it("closes an empty sheet straight away, asking nothing", async () => {
		const user = await openSheet();
		await user.press(screen.getByLabelText("Cancel"));

		expect(mockDrawer.hideDrawer).toHaveBeenCalled();
		expect(screen.queryByTestId("save-draft-prompt")).toBeNull();
		expect(mockDrafts.saveDraft).not.toHaveBeenCalled();
	});

	it("asks with exactly three choices once something is typed", async () => {
		const user = await openSheet();
		await user.type(screen.getByLabelText("Title"), "Dinner Friday");
		await close();

		expect(mockDrawer.hideDrawer).not.toHaveBeenCalled();
		const prompt = screen.getByTestId("save-draft-prompt");
		expect(sheetTitle).toBe("Save as a draft?");
		// The three choices, in order, and nothing else that can be pressed.
		const labels = within(prompt)
			.getAllByLabelText(/.+/)
			.filter((node) => typeof node.props.onPress === "function" || node.props.role === "button")
			.map((node) => node.props.accessibilityLabel);
		expect([...new Set(labels)]).toEqual(["Keep editing", "Save as draft", "Discard"]);
		expect(within(prompt).getByText(/“Dinner Friday” isn’t shared yet/)).toBeTruthy();
	});

	it("the form's own Cancel asks too", async () => {
		const user = await openSheet();
		await user.type(screen.getByLabelText("Title"), "Dinner Friday");
		await user.press(screen.getByLabelText("Cancel"));

		expect(screen.getByTestId("save-draft-prompt")).toBeTruthy();
		expect(mockDrawer.hideDrawer).not.toHaveBeenCalled();
	});

	it("Keep editing goes back to the form with everything still in it", async () => {
		const user = await openSheet();
		await user.type(screen.getByLabelText("Title"), "Dinner Friday");
		await close();
		await user.press(screen.getByLabelText("Keep editing"));

		expect(screen.queryByTestId("save-draft-prompt")).toBeNull();
		expect(screen.getByLabelText("Title").props.value).toBe("Dinner Friday");
		expect(sheetTitle).toBe("Create Decision");
	});

	it("closing the prompt itself means Keep editing, never discard", async () => {
		const user = await openSheet();
		await user.type(screen.getByLabelText("Title"), "Dinner Friday");
		await close();
		await close();

		expect(screen.queryByTestId("save-draft-prompt")).toBeNull();
		expect(screen.getByLabelText("Title").props.value).toBe("Dinner Friday");
		expect(mockDrawer.hideDrawer).not.toHaveBeenCalled();
	});

	it("Save as draft saves the form, including a custom option still being typed, then closes", async () => {
		const user = await openSheet();
		await user.type(screen.getByLabelText("Title"), "Dinner Friday");
		await user.press(screen.getByLabelText("Add Custom Option"));
		// Not confirmed, and no blur — a phone's close circle does not blur.
		await user.type(screen.getByLabelText("Custom option 1"), "Tacos", { skipBlur: true });
		await close();
		await user.press(screen.getByLabelText("Save as draft"));

		expect(mockDrafts.saveDraft).toHaveBeenCalledTimes(1);
		const [saved, draftId] = mockDrafts.saveDraft.mock.calls[0];
		expect(saved.title).toBe("Dinner Friday");
		expect(saved.customOptions.map((o: { title: string }) => o.title)).toEqual(["Tacos"]);
		expect(draftId).toBeNull();
		expect(mockDrawer.hideDrawer).toHaveBeenCalled();
	});

	it("a failed save says why and keeps the sheet open", async () => {
		mockDrafts.saveDraft.mockResolvedValue(
			"Drafts aren't ready yet. Try again after the next update.",
		);
		const user = await openSheet();
		await user.type(screen.getByLabelText("Title"), "Dinner Friday");
		await close();
		await user.press(screen.getByLabelText("Save as draft"));

		expect(screen.getByTestId("save-draft-error")).toBeTruthy();
		expect(mockDrawer.hideDrawer).not.toHaveBeenCalled();
		await user.press(screen.getByLabelText("Keep editing"));
		expect(screen.getByLabelText("Title").props.value).toBe("Dinner Friday");
	});

	it("Discard closes without saving anything", async () => {
		const user = await openSheet();
		await user.type(screen.getByLabelText("Title"), "Dinner Friday");
		await close();
		await user.press(screen.getByLabelText("Discard"));

		expect(mockDrafts.saveDraft).not.toHaveBeenCalled();
		expect(mockDrafts.removeDraft).not.toHaveBeenCalled();
		expect(mockDrawer.hideDrawer).toHaveBeenCalled();
	});

	describe("with a saved draft", () => {
		const draftData = {
			title: "Anniversary trip",
			description: "Somewhere warm",
			dueDate: "",
			decisionType: "vote",
			selectedOptionListId: "",
			selectedOptions: [],
			customOptions: [
				{ id: "c1", title: "Lisbon", selected: false },
				{ id: "c2", title: "Kyoto", selected: false },
			],
		};

		beforeEach(() => {
			mockDrafts.drafts = [{ id: "draft-1", data: draftData, updatedAt: new Date().toISOString() }];
		});

		it("shows it in the queue, marked as a draft", async () => {
			render(<Harness />);
			await act(async () => {});

			const section = screen.getByTestId("drafts-section");
			expect(within(section).getByText("Drafts")).toBeTruthy();
			expect(within(section).getByText("Only you can see these")).toBeTruthy();
			expect(within(section).getByTestId("draft-badge")).toBeTruthy();
			expect(within(section).getByText("Anniversary trip")).toBeTruthy();
			expect(within(section).getByText("Vote · 2 options")).toBeTruthy();
		});

		it("hides drafts while a status chip is on", async () => {
			mockHooks.decisions = [decision()];
			render(<Harness />);
			await act(async () => {});
			const user = userEvent.setup();
			await user.press(screen.getByLabelText("Your turn, 1 decision"));

			expect(screen.queryByTestId("drafts-section")).toBeNull();
		});

		it("reopens it prefilled, and publishing it removes the draft", async () => {
			mockHooks.createNewDecision.mockResolvedValue({ id: "new" });
			render(<Harness />);
			await act(async () => {});
			const user = userEvent.setup();

			await user.press(screen.getByLabelText("Continue draft: Anniversary trip"));
			expect(screen.getByLabelText("Title").props.value).toBe("Anniversary trip");
			expect(screen.getByText("Lisbon")).toBeTruthy();

			const submit = screen.getAllByLabelText("Create Decision");
			await user.press(submit[submit.length - 1]);

			expect(mockHooks.createNewDecision).toHaveBeenCalledWith(
				expect.objectContaining({ title: "Anniversary trip" }),
			);
			expect(mockDrafts.removeDraft).toHaveBeenCalledWith("draft-1");
		});

		it("closing it unchanged asks nothing — it is already saved", async () => {
			render(<Harness />);
			await act(async () => {});
			const user = userEvent.setup();
			await user.press(screen.getByLabelText("Continue draft: Anniversary trip"));
			await close();

			expect(screen.queryByTestId("save-draft-prompt")).toBeNull();
			expect(mockDrawer.hideDrawer).toHaveBeenCalled();
		});

		it("changed, it saves over the same draft", async () => {
			render(<Harness />);
			await act(async () => {});
			const user = userEvent.setup();
			await user.press(screen.getByLabelText("Continue draft: Anniversary trip"));
			await user.type(screen.getByLabelText("Title"), " in May");
			await close();

			expect(sheetTitle).toBe("Save your changes?");
			await user.press(screen.getByLabelText("Save as draft"));
			expect(mockDrafts.saveDraft).toHaveBeenCalledWith(
				expect.objectContaining({ title: "Anniversary trip in May" }),
				"draft-1",
			);
		});

		it("changed, Discard throws the draft away", async () => {
			render(<Harness />);
			await act(async () => {});
			const user = userEvent.setup();
			await user.press(screen.getByLabelText("Continue draft: Anniversary trip"));
			await user.type(screen.getByLabelText("Title"), "!");
			await close();
			await user.press(screen.getByLabelText("Discard draft"));

			expect(mockDrafts.removeDraft).toHaveBeenCalledWith("draft-1");
			expect(mockDrafts.saveDraft).not.toHaveBeenCalled();
		});

		it("the trash asks first, then the draft leaves", async () => {
			render(<Harness />);
			await act(async () => {});
			const user = userEvent.setup();
			await user.press(screen.getByLabelText("Discard draft: Anniversary trip"));

			expect(sheetTitle).toBe("Discard this draft?");
			expect(mockDrafts.removeDraft).not.toHaveBeenCalled();
			expect(
				screen.getByText("“Anniversary trip” will be deleted. Your partner never saw it."),
			).toBeTruthy();

			await user.press(screen.getByLabelText("Delete"));
			await waitFor(() => expect(mockDrafts.removeDraft).toHaveBeenCalledWith("draft-1"));
		});
	});
});

/* ---------------------------------------------------------- notifications - */

describe("push notifications", () => {
	// eslint-disable-next-line @typescript-eslint/no-require-imports
	const { useFocusEffect } = require("expo-router");
	// eslint-disable-next-line @typescript-eslint/no-require-imports
	const { isDecisionOnScreen, setDecisionsOnScreen } = require("@/lib/notifications");

	afterEach(() => setDecisionsOnScreen([]));

	it("a vote is when the pre-prompt is offered, with the partner's name", async () => {
		mockHooks.handleVote.mockResolvedValueOnce(undefined);
		mockHooks.decisions = [
			decision({
				options: [
					{ id: "o1", title: "Tacos", selected: true },
					{ id: "o2", title: "Ramen", selected: false },
				],
			}),
		];
		await renderScreen();

		await userEvent.press(screen.getByTestId("decision-card-cta"));
		await waitFor(() => expect(mockNotifications.noteFirstAction).toHaveBeenCalledWith("Sam"));
	});

	it("so is a poll vote", async () => {
		mockHooks.handlePollVote.mockResolvedValueOnce(undefined);
		mockHooks.decisions = [
			decision({
				type: "poll",
				options: [
					{ id: "o1", title: "Tacos", selected: true },
					{ id: "o2", title: "Ramen", selected: false },
				],
			}),
		];
		await renderScreen();

		await userEvent.press(screen.getByTestId("decision-card-cta"));
		await waitFor(() => expect(mockNotifications.noteFirstAction).toHaveBeenCalledWith("Sam"));
	});

	it("only selecting an option is not", async () => {
		mockHooks.decisions = [decision()];
		await renderScreen();
		await userEvent.press(screen.getByLabelText("Tacos"));
		expect(mockNotifications.noteFirstAction).not.toHaveBeenCalled();
	});

	describe("a create", () => {
		let pushSheet: ((node: React.ReactNode) => void) | null = null;

		function Harness() {
			const [sheet, setSheet] = React.useState<React.ReactNode>(null);
			pushSheet = setSheet;
			return (
				<>
					<Home />
					{sheet}
				</>
			);
		}

		beforeEach(() => {
			mockDrawer.showDrawer.mockImplementation(
				(_title: string, node: React.ReactNode, options?: { type?: string }) => {
					mockDrawer.isVisible = true;
					mockDrawer.drawerType = options?.type ?? null;
					pushSheet?.(node);
				},
			);
			mockDrawer.updateContent.mockImplementation((node: React.ReactNode) => pushSheet?.(node));
		});

		afterEach(() => {
			mockDrawer.showDrawer.mockReset();
			mockDrawer.updateContent.mockReset();
			mockHooks.createNewDecision.mockReset();
			pushSheet = null;
		});

		async function createOne() {
			render(<Harness />);
			await act(async () => {});
			const user = userEvent.setup();
			await user.press(screen.getByLabelText("Create Decision"));
			await user.type(screen.getByLabelText("Title"), "Tacos?");
			await user.press(screen.getByLabelText("Add Custom Option"));
			await user.type(screen.getByLabelText("Custom option 1"), "Tacos");
			await user.press(screen.getByLabelText("Add Custom Option"));
			await user.type(screen.getByLabelText("Custom option 2"), "Ramen");
			await user.press(screen.getByLabelText("Confirm options"));
			await user.press(screen.getAllByLabelText("Create Decision")[1]);
			await act(async () => {});
		}

		it("that lands offers the pre-prompt", async () => {
			mockHooks.createNewDecision.mockResolvedValue({ id: "new" });
			await createOne();
			expect(mockNotifications.noteFirstAction).toHaveBeenCalledWith("Sam");
		});

		it("that fails does not", async () => {
			mockHooks.createNewDecision.mockResolvedValue(null);
			await createOne();
			expect(mockNotifications.noteFirstAction).not.toHaveBeenCalled();
		});
	});

	it("a tapped notification opens its decision: everything shown, that card open", async () => {
		mockHooks.decisions = [
			decision({ id: "d1", expanded: false }),
			decision({ id: "d2", title: "Which couch?", expanded: false }),
		];
		mockNotifications.pendingDecisionId = "d2";
		await renderScreen();

		expect(mockNotifications.clearPendingDecision).toHaveBeenCalledTimes(1);
		const update = mockHooks.setDecisions.mock.calls.at(-1)?.[0] as (d: UIDecision[]) => UIDecision[];
		expect(update(mockHooks.decisions).map((d) => [d.id, d.expanded])).toEqual([
			["d1", false],
			["d2", true],
		]);
	});

	it("waits for a decision the queue does not have yet", async () => {
		mockHooks.decisions = [decision({ id: "d1" })];
		mockNotifications.pendingDecisionId = "d-new";
		await renderScreen();

		// Realtime may still be bringing it in; nothing is cleared or opened yet.
		expect(mockNotifications.clearPendingDecision).not.toHaveBeenCalled();
		expect(mockHooks.setDecisions).not.toHaveBeenCalled();
	});

	it("waits for the queue to load", async () => {
		mockHooks.loading = true;
		mockHooks.decisions = [decision({ id: "d1" })];
		mockNotifications.pendingDecisionId = "d1";
		await renderScreen();
		expect(mockNotifications.clearPendingDecision).not.toHaveBeenCalled();
	});

	it("while focused, its open cards are 'on screen' for the foreground banner", async () => {
		mockHooks.decisions = [
			decision({ id: "d1", expanded: true }),
			decision({ id: "d2", expanded: false }),
		];
		await renderScreen();

		const focus = (useFocusEffect as jest.Mock).mock.calls.at(-1)?.[0] as () => () => void;
		const blur = focus();
		expect(isDecisionOnScreen("d1")).toBe(true);
		expect(isDecisionOnScreen("d2")).toBe(false);

		blur();
		expect(isDecisionOnScreen("d1")).toBe(false);
	});
});
