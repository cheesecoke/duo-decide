import * as React from "react";
import { act, render, screen, userEvent, waitFor } from "@testing-library/react-native";
import { Text } from "react-native";
import * as Notifications from "expo-notifications";
import AsyncStorage from "@react-native-async-storage/async-storage";

/**
 * NotificationsProvider — push wired into the running app.
 *
 * The real provider, the real drawer, the real lib/notifications; mocked are
 * auth (a session or none), the router, expo-notifications (setup.ts) and
 * Supabase (a recorder here, so a test can play a server without migrations
 * 029/030). The drawer's open sheet is rendered by `DrawerOutlet`, standing
 * in for the BottomDrawer in the tabs layout.
 *
 * What is pinned: the silent path registers without asking; the pre-prompt
 * comes after a first create or vote, once, and only its yes reaches iOS;
 * either answer is stamped; a tapped push (warm or cold) opens the queue on
 * that decision, once; a switch that does not save moves back.
 */

type Result = { data?: unknown; error: { message: string } | null };
type Call = { table: string; op: string; payload?: unknown; filters: [string, unknown][] };

const mockCalls: Call[] = [];
let mockResults: Record<string, Result> = {};
const mockRpc = jest.fn<Promise<Result>, [string, Record<string, unknown>]>(() =>
	Promise.resolve({ data: null, error: null }),
);

function mockFrom(table: string) {
	const call: Call = { table, op: "", filters: [] };
	mockCalls.push(call);
	const result = () =>
		Promise.resolve(mockResults[`${table}.${call.op}`] ?? { data: null, error: null });
	const builder = {
		select: (columns: string) => ((call.op = "select"), (call.payload = columns), builder),
		update: (values: unknown) => ((call.op = "update"), (call.payload = values), builder),
		delete: () => ((call.op = "delete"), builder),
		eq: (column: string, value: unknown) => (call.filters.push([column, value]), builder),
		single: () => result(),
		then: (resolve: (value: Result) => unknown, reject: (error: unknown) => unknown) =>
			result().then(resolve, reject),
	};
	return builder;
}

jest.mock("@/config/supabase", () => ({
	supabase: {
		rpc: (fn: string, args: Record<string, unknown>) => mockRpc(fn, args),
		from: (table: string) => mockFrom(table),
	},
}));

const mockAuth: { session: unknown } = { session: { user: { id: "user-1" } } };
jest.mock("@/context/supabase-provider", () => ({ useAuth: () => mockAuth }));

const mockRouter = { navigate: jest.fn(), push: jest.fn(), replace: jest.fn(), back: jest.fn() };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { useRouter } = require("expo-router");

/* eslint-disable @typescript-eslint/no-require-imports -- after the mocks above */
const {
	NotificationsProvider,
	useNotifications,
	SAVE_FAILED_MESSAGE,
} = require("@/context/notifications-provider");
/* eslint-enable @typescript-eslint/no-require-imports */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { DrawerProvider, useDrawer } = require("@/context/drawer-provider");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { resetNotificationsForTests } = require("@/lib/notifications");

const native = Notifications as unknown as Record<string, jest.Mock>;

const GRANTED = { granted: true, status: "granted", ios: { status: 2 } };
const DENIED = { granted: false, status: "denied", ios: { status: 1 } };
const UNDETERMINED = { granted: false, status: "undetermined", ios: { status: 0 } };

type Ctx = ReturnType<typeof useNotifications>;
let ctx: Ctx;

function Probe() {
	ctx = useNotifications();
	return <Text testID="pending">{ctx.pendingDecisionId ?? "none"}</Text>;
}

/** The tabs layout's BottomDrawer, reduced to what it shows. */
function DrawerOutlet() {
	const { isVisible, title, content, requestClose } = useDrawer();
	if (!isVisible) return null;
	return (
		<>
			<Text testID="drawer-title" onPress={requestClose}>
				{title}
			</Text>
			{content}
		</>
	);
}

function renderProvider() {
	return render(
		<DrawerProvider>
			<NotificationsProvider>
				<Probe />
				<DrawerOutlet />
			</NotificationsProvider>
		</DrawerProvider>,
	);
}

/** Lets the sign-in effect's reads land. */
async function settle() {
	await act(async () => {
		await new Promise((resolve) => setTimeout(resolve, 0));
	});
}

const profileUpdates = () =>
	mockCalls.filter((call) => call.table === "profiles" && call.op === "update");

let warn: jest.SpyInstance;

beforeEach(() => {
	resetNotificationsForTests();
	mockCalls.length = 0;
	mockResults = {};
	mockAuth.session = { user: { id: "user-1" } };
	(useRouter as jest.Mock).mockImplementation(() => mockRouter);
	native.getPermissionsAsync.mockResolvedValue(UNDETERMINED);
	native.requestPermissionsAsync.mockResolvedValue(GRANTED);
	native.getExpoPushTokenAsync.mockResolvedValue({ type: "expo", data: "ExponentPushToken[abc]" });
	native.getLastNotificationResponseAsync.mockResolvedValue(null);
	native.addNotificationResponseReceivedListener.mockImplementation(() => ({ remove: jest.fn() }));
	(AsyncStorage.getItem as jest.Mock).mockResolvedValue(null);
	mockRpc.mockResolvedValue({ data: null, error: null });
	warn = jest.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => warn.mockRestore());

describe("signed in, iOS already allows it", () => {
	it("registers the token silently, and never asks", async () => {
		native.getPermissionsAsync.mockResolvedValue(GRANTED);
		renderProvider();

		await waitFor(() =>
			expect(mockRpc).toHaveBeenCalledWith("register_push_token", {
				p_token: "ExponentPushToken[abc]",
				p_label: "Test iPhone",
			}),
		);
		expect(native.requestPermissionsAsync).not.toHaveBeenCalled();
		expect(ctx.permission).toBe("granted");
	});

	it("re-registers when iOS rotates the device token, without looping on its own fetch", async () => {
		native.getPermissionsAsync.mockResolvedValue(GRANTED);
		renderProvider();
		await waitFor(() => expect(mockRpc).toHaveBeenCalledTimes(1));
		const listener = native.addPushTokenListener.mock.calls.at(-1)?.[0];

		// The device token the sign-in fetch produced, echoed back: nothing.
		await act(async () => listener({ type: "ios", data: "device-1" }));
		await act(async () => listener({ type: "ios", data: "device-1" }));
		expect(mockRpc).toHaveBeenCalledTimes(1);

		// A new one: register again.
		await act(async () => listener({ type: "ios", data: "device-2" }));
		await waitFor(() => expect(mockRpc).toHaveBeenCalledTimes(2));
	});

	it("offers no pre-prompt after an action", async () => {
		native.getPermissionsAsync.mockResolvedValue(GRANTED);
		renderProvider();
		await settle();

		act(() => ctx.noteFirstAction("Sam"));
		await act(async () => new Promise((resolve) => setTimeout(resolve, 800)));
		expect(screen.queryByTestId("drawer-title")).toBeNull();
	});
});

describe("the pre-prompt", () => {
	it("is not shown at sign-in", async () => {
		renderProvider();
		await settle();
		await act(async () => new Promise((resolve) => setTimeout(resolve, 800)));
		expect(screen.queryByTestId("drawer-title")).toBeNull();
		expect(native.requestPermissionsAsync).not.toHaveBeenCalled();
	});

	it("follows a first create or vote, named for the partner", async () => {
		renderProvider();
		await settle();

		act(() => ctx.noteFirstAction("Sam"));
		await waitFor(
			() => expect(screen.getByTestId("drawer-title")).toHaveTextContent("Know when it's your turn"),
			{
				timeout: 2000,
			},
		);
		expect(screen.getByText(/when Sam needs you/)).toBeTruthy();
		// The pre-prompt is Duo's sheet; iOS has not been asked.
		expect(native.requestPermissionsAsync).not.toHaveBeenCalled();
	});

	it("yes: asks iOS, registers, and stamps the answer", async () => {
		renderProvider();
		await settle();
		act(() => ctx.noteFirstAction(null));
		await waitFor(() => screen.getByLabelText("Turn on notifications"), { timeout: 2000 });

		await userEvent.setup().press(screen.getByLabelText("Turn on notifications"));

		await waitFor(() =>
			expect(mockRpc).toHaveBeenCalledWith("register_push_token", expect.anything()),
		);
		expect(native.requestPermissionsAsync).toHaveBeenCalledTimes(1);
		expect(ctx.permission).toBe("granted");
		expect(screen.queryByTestId("drawer-title")).toBeNull();
		expect(profileUpdates()[0].payload).toHaveProperty("notification_prompt_seen_at");
		expect(AsyncStorage.setItem).toHaveBeenCalledWith("duo_notifications_prompt_seen_user-1", "true");
	});

	it("yes, then iOS's Don't Allow: no token, and Settings shows Off", async () => {
		native.requestPermissionsAsync.mockResolvedValue(DENIED);
		renderProvider();
		await settle();
		act(() => ctx.noteFirstAction(null));
		await waitFor(() => screen.getByLabelText("Turn on notifications"), { timeout: 2000 });

		await userEvent.setup().press(screen.getByLabelText("Turn on notifications"));
		await waitFor(() => expect(ctx.permission).toBe("denied"));
		expect(mockRpc).not.toHaveBeenCalled();
	});

	it("not now: stamps it, closes, and never reaches iOS", async () => {
		renderProvider();
		await settle();
		act(() => ctx.noteFirstAction(null));
		await waitFor(() => screen.getByLabelText("Not now"), { timeout: 2000 });

		await userEvent.setup().press(screen.getByLabelText("Not now"));

		expect(screen.queryByTestId("drawer-title")).toBeNull();
		expect(native.requestPermissionsAsync).not.toHaveBeenCalled();
		await waitFor(() => expect(profileUpdates()).toHaveLength(1));
		expect(profileUpdates()[0].payload).toHaveProperty("notification_prompt_seen_at");
	});

	it("the scrim / close circle is not now", async () => {
		renderProvider();
		await settle();
		act(() => ctx.noteFirstAction(null));
		await waitFor(() => screen.getByTestId("drawer-title"), { timeout: 2000 });

		await userEvent.setup().press(screen.getByTestId("drawer-title")); // requestClose
		expect(screen.queryByTestId("drawer-title")).toBeNull();
		await waitFor(() => expect(profileUpdates()).toHaveLength(1));
		expect(native.requestPermissionsAsync).not.toHaveBeenCalled();
	});

	it("comes once: a second action after not now offers nothing", async () => {
		renderProvider();
		await settle();
		act(() => ctx.noteFirstAction(null));
		await waitFor(() => screen.getByLabelText("Not now"), { timeout: 2000 });
		await userEvent.setup().press(screen.getByLabelText("Not now"));

		act(() => ctx.noteFirstAction(null));
		await act(async () => new Promise((resolve) => setTimeout(resolve, 800)));
		expect(screen.queryByTestId("drawer-title")).toBeNull();
	});

	it("never comes once it was answered on another device", async () => {
		mockResults["profiles.select"] = {
			data: { notification_preferences: {}, notification_prompt_seen_at: "2026-12-01T00:00:00Z" },
			error: null,
		};
		renderProvider();
		await settle();

		act(() => ctx.noteFirstAction(null));
		await act(async () => new Promise((resolve) => setTimeout(resolve, 800)));
		expect(screen.queryByTestId("drawer-title")).toBeNull();
	});

	it("never comes once it was answered on this device, even with no server column", async () => {
		mockResults["profiles.select"] = { data: null, error: { message: "column does not exist" } };
		(AsyncStorage.getItem as jest.Mock).mockResolvedValue("true");
		renderProvider();
		await settle();

		act(() => ctx.noteFirstAction(null));
		await act(async () => new Promise((resolve) => setTimeout(resolve, 800)));
		expect(screen.queryByTestId("drawer-title")).toBeNull();
	});

	it("waits for the sheet the action came from to close", async () => {
		renderProvider();
		await settle();
		let drawer: ReturnType<typeof useDrawer>;
		function Grab() {
			drawer = useDrawer();
			return null;
		}
		render(
			<DrawerProvider>
				<NotificationsProvider>
					<Probe />
					<Grab />
					<DrawerOutlet />
				</NotificationsProvider>
			</DrawerProvider>,
		);
		await settle();

		act(() => drawer.showDrawer("Create Decision", <Text>form</Text>, { type: "createDecision" }));
		act(() => ctx.noteFirstAction(null));
		await act(async () => new Promise((resolve) => setTimeout(resolve, 800)));
		expect(screen.getAllByTestId("drawer-title").map((node) => node.props.children)).toContain(
			"Create Decision",
		);

		act(() => drawer.hideDrawer());
		await waitFor(
			() =>
				expect(screen.getAllByTestId("drawer-title").map((node) => node.props.children)).toContain(
					"Know when it's your turn",
				),
			{ timeout: 2000 },
		);
	});
});

describe("Settings", () => {
	it("enable, when undetermined, shows iOS's dialog and registers", async () => {
		renderProvider();
		await settle();

		await act(async () => ctx.enable());
		await waitFor(() => expect(mockRpc).toHaveBeenCalled());
		expect(native.requestPermissionsAsync).toHaveBeenCalledTimes(1);
	});

	it("enable, when denied, opens iOS Settings instead", async () => {
		native.getPermissionsAsync.mockResolvedValue(DENIED);
		// eslint-disable-next-line @typescript-eslint/no-require-imports
		const { Linking } = require("react-native");
		renderProvider();
		await waitFor(() => expect(ctx.permission).toBe("denied"));

		await act(async () => ctx.enable());
		expect(Linking.openSettings).toHaveBeenCalledTimes(1);
		expect(native.requestPermissionsAsync).not.toHaveBeenCalled();
	});

	it("loads the switches from the profile, all on when a key is missing", async () => {
		mockResults["profiles.select"] = {
			data: {
				notification_preferences: { decision_completed: false },
				notification_prompt_seen_at: null,
			},
			error: null,
		};
		renderProvider();
		await waitFor(() => expect(ctx.preferences.decision_completed).toBe(false));
		expect(ctx.preferences.new_decision).toBe(true);
	});

	it("a switch saves all four keys", async () => {
		renderProvider();
		await settle();

		await act(async () => ctx.setPreference("deadline_approaching", false));
		await waitFor(() => expect(profileUpdates()).toHaveLength(1));
		expect(profileUpdates()[0].payload).toEqual({
			notification_preferences: {
				new_decision: true,
				round_progressed: true,
				decision_completed: true,
				deadline_approaching: false,
			},
		});
		expect(ctx.preferences.deadline_approaching).toBe(false);
		expect(ctx.error).toBeNull();
	});

	it("a switch that does not save moves back and says so", async () => {
		renderProvider();
		await settle();
		mockResults["profiles.update"] = { error: { message: "column does not exist" } };

		await act(async () => ctx.setPreference("round_progressed", false));
		await waitFor(() => expect(ctx.error).toBe(SAVE_FAILED_MESSAGE));
		expect(ctx.preferences.round_progressed).toBe(true);
	});
});

describe("tapping a push", () => {
	const response = (identifier: string, decisionId: string) => ({
		actionIdentifier: "expo.modules.notifications.actions.DEFAULT",
		notification: {
			date: 0,
			request: { identifier, content: { data: { event: "round_progressed", decisionId } } },
		},
	});

	it("opens the queue on that decision, once per notification", async () => {
		renderProvider();
		await settle();
		const listener = native.addNotificationResponseReceivedListener.mock.calls.at(-1)?.[0];
		expect(listener).toBeDefined();

		act(() => listener(response("n-1", "d1")));
		expect(screen.getByTestId("pending")).toHaveTextContent("d1");
		expect(mockRouter.navigate).toHaveBeenCalledWith("/");

		act(() => ctx.clearPendingDecision());
		act(() => listener(response("n-1", "d1")));
		expect(screen.getByTestId("pending")).toHaveTextContent("none");
		expect(mockRouter.navigate).toHaveBeenCalledTimes(1);
	});

	it("opens the one that launched the app from cold", async () => {
		native.getLastNotificationResponseAsync.mockResolvedValue(response("n-cold", "d7"));
		renderProvider();

		await waitFor(() => expect(screen.getByTestId("pending")).toHaveTextContent("d7"));
		expect(native.clearLastNotificationResponseAsync).toHaveBeenCalled();
	});

	it("ignores a push with no decision in it", async () => {
		renderProvider();
		await settle();
		const listener = native.addNotificationResponseReceivedListener.mock.calls.at(-1)?.[0];
		act(() =>
			listener({ notification: { request: { identifier: "n-2", content: { data: { hello: 1 } } } } }),
		);
		expect(screen.getByTestId("pending")).toHaveTextContent("none");
		expect(mockRouter.navigate).not.toHaveBeenCalled();
	});
});

describe("signed out", () => {
	it("does nothing at all", async () => {
		mockAuth.session = null;
		renderProvider();
		await settle();

		expect(mockCalls).toHaveLength(0);
		expect(mockRpc).not.toHaveBeenCalled();
		expect(native.addNotificationResponseReceivedListener).not.toHaveBeenCalled();

		act(() => ctx.noteFirstAction(null));
		await act(async () => new Promise((resolve) => setTimeout(resolve, 800)));
		expect(screen.queryByTestId("drawer-title")).toBeNull();
	});
});
