import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Notifications from "expo-notifications";
import { Linking, Platform } from "react-native";

import {
	DEFAULT_NOTIFICATION_PREFERENCES,
	eventCopy,
	NOTIFICATION_EVENTS,
	normalizePreferences,
} from "@/lib/notification-preferences";
import {
	deviceLabel,
	fetchPushToken,
	foregroundBehavior,
	getCurrentPushToken,
	getProjectId,
	getPushPermission,
	hasSeenPromptLocally,
	isPushSupported,
	loadNotificationSettings,
	markPromptSeen,
	openNotificationSettings,
	registerPushToken,
	requestPushPermission,
	resetNotificationsForTests,
	saveNotificationPreferences,
	setDecisionsOnScreen,
	shouldOfferPrompt,
	syncPushToken,
	targetFromData,
	targetFromResponse,
	toPushPermission,
	unregisterPushToken,
} from "@/lib/notifications";

/**
 * lib/notifications.ts — the client half of iOS push.
 *
 * The server half (migrations 029/030, the edge function) is not applied yet,
 * so the property that matters most is the one asserted all through here:
 * every call fails soft. An RPC that does not exist, a column that does not
 * exist, a native module that throws — each returns a neutral value and
 * never throws into a screen.
 *
 * `expo-notifications` and `expo-constants` are the setup.ts mocks (iOS,
 * never asked, "Test iPhone"); Supabase is a small recorder defined here so
 * each test can say what the server answers.
 */

type Result = { data?: unknown; error: { message: string } | null };
type Call = { table: string; op: string; payload?: unknown; filters: [string, unknown][] };

const mockCalls: Call[] = [];
let mockResults: Record<string, Result | Promise<Result>> = {};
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

const native = Notifications as unknown as Record<string, jest.Mock>;

const GRANTED = { granted: true, status: "granted", ios: { status: 2 } };
const DENIED = { granted: false, status: "denied", ios: { status: 1 } };
const UNDETERMINED = { granted: false, status: "undetermined", ios: { status: 0 } };

let warn: jest.SpyInstance;

beforeEach(() => {
	resetNotificationsForTests();
	mockCalls.length = 0;
	mockResults = {};
	(Platform as { OS: string }).OS = "ios";
	native.getPermissionsAsync.mockResolvedValue(UNDETERMINED);
	native.getExpoPushTokenAsync.mockResolvedValue({ type: "expo", data: "ExponentPushToken[abc]" });
	mockRpc.mockResolvedValue({ data: null, error: null });
	warn = jest.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
	warn.mockRestore();
	(Platform as { OS: string }).OS = "ios";
});

describe("the iOS gate", () => {
	it("is open on iOS", () => {
		expect(isPushSupported()).toBe(true);
	});

	it.each(["web", "android"])("is shut on %s, and every call is a no-op", async (os) => {
		(Platform as { OS: string }).OS = os;
		resetNotificationsForTests();

		expect(isPushSupported()).toBe(false);
		expect(await getPushPermission()).toBe("unsupported");
		expect(await requestPushPermission()).toBe("unsupported");
		expect(await fetchPushToken()).toBeNull();
		expect(await syncPushToken()).toBeNull();
		await unregisterPushToken();

		expect(native.getPermissionsAsync).not.toHaveBeenCalled();
		expect(native.requestPermissionsAsync).not.toHaveBeenCalled();
		expect(mockRpc).not.toHaveBeenCalled();
		expect(mockCalls).toHaveLength(0);
	});
});

describe("permission", () => {
	it.each([
		[GRANTED, "granted"],
		[{ granted: false, status: "undetermined", ios: { status: 3 } }, "granted"], // provisional
		[{ granted: false, status: "undetermined", ios: { status: 4 } }, "granted"], // ephemeral
		[DENIED, "denied"],
		[{ granted: false, status: "denied" }, "denied"],
		[UNDETERMINED, "undetermined"],
		[null, "undetermined"],
	])("%j reads as %s", (response, expected) => {
		expect(toPushPermission(response)).toBe(expected);
	});

	it("reads without asking", async () => {
		native.getPermissionsAsync.mockResolvedValueOnce(DENIED);
		expect(await getPushPermission()).toBe("denied");
		expect(native.requestPermissionsAsync).not.toHaveBeenCalled();
	});

	it("asks for alerts, badges and sounds, and reports the answer", async () => {
		native.requestPermissionsAsync.mockResolvedValueOnce(GRANTED);
		expect(await requestPushPermission()).toBe("granted");
		expect(native.requestPermissionsAsync).toHaveBeenCalledWith({
			ios: { allowAlert: true, allowBadge: true, allowSound: true },
		});
	});

	it("fails soft when the native call throws", async () => {
		native.getPermissionsAsync.mockRejectedValueOnce(new Error("no module"));
		native.requestPermissionsAsync.mockRejectedValueOnce(new Error("no module"));
		expect(await getPushPermission()).toBe("undetermined");
		expect(await requestPushPermission()).toBe("undetermined");
	});

	it("opens Duo's page in iOS Settings, and survives a refusal", async () => {
		await openNotificationSettings();
		expect(Linking.openSettings).toHaveBeenCalledTimes(1);

		(Linking.openSettings as jest.Mock).mockRejectedValueOnce(new Error("nope"));
		await expect(openNotificationSettings()).resolves.toBeUndefined();
	});
});

describe("the token", () => {
	it("is fetched for the app's EAS project", async () => {
		expect(getProjectId()).toBe("test-project-id");
		expect(await fetchPushToken()).toBe("ExponentPushToken[abc]");
		expect(native.getExpoPushTokenAsync).toHaveBeenCalledWith({ projectId: "test-project-id" });
	});

	it("is null on a simulator (the fetch throws)", async () => {
		native.getExpoPushTokenAsync.mockRejectedValueOnce(new Error("simulator"));
		expect(await fetchPushToken()).toBeNull();
	});

	it("labels the device with the phone's own name", () => {
		expect(deviceLabel()).toBe("Test iPhone");
	});

	it("registers through register_push_token with the token and the label", async () => {
		expect(await registerPushToken("ExponentPushToken[abc]")).toBe(true);
		expect(mockRpc).toHaveBeenCalledWith("register_push_token", {
			p_token: "ExponentPushToken[abc]",
			p_label: "Test iPhone",
		});
		expect(getCurrentPushToken()).toBe("ExponentPushToken[abc]");
	});

	it("fails soft when the RPC does not exist yet", async () => {
		mockRpc.mockResolvedValueOnce({
			data: null,
			error: { message: "Could not find the function public.register_push_token" },
		});
		expect(await registerPushToken("ExponentPushToken[abc]")).toBe(false);
		expect(getCurrentPushToken()).toBeNull();

		mockRpc.mockRejectedValueOnce(new Error("network"));
		await expect(registerPushToken("ExponentPushToken[abc]")).resolves.toBe(false);
	});

	it("registers silently only when iOS already allows it", async () => {
		expect(await syncPushToken()).toBeNull();
		expect(native.getExpoPushTokenAsync).not.toHaveBeenCalled();
		expect(native.requestPermissionsAsync).not.toHaveBeenCalled();
		expect(mockRpc).not.toHaveBeenCalled();

		native.getPermissionsAsync.mockResolvedValue(GRANTED);
		expect(await syncPushToken()).toBe("ExponentPushToken[abc]");
		expect(mockRpc).toHaveBeenCalledTimes(1);
		// Never asks: a silent path is silent.
		expect(native.requestPermissionsAsync).not.toHaveBeenCalled();
	});
});

describe("sign-out", () => {
	it("deletes this device's own row by token, then forgets it", async () => {
		await registerPushToken("ExponentPushToken[abc]");
		await unregisterPushToken();

		expect(mockCalls).toEqual([
			{
				table: "push_tokens",
				op: "delete",
				filters: [["expo_token", "ExponentPushToken[abc]"]],
			},
		]);
		expect(getCurrentPushToken()).toBeNull();
	});

	it("fetches the token to delete when this session never registered one", async () => {
		native.getPermissionsAsync.mockResolvedValue(GRANTED);
		await unregisterPushToken();
		expect(mockCalls[0]).toMatchObject({
			op: "delete",
			filters: [["expo_token", "ExponentPushToken[abc]"]],
		});
	});

	it("has nothing to delete without a token or a permission", async () => {
		await unregisterPushToken();
		expect(mockCalls).toHaveLength(0);
	});

	it("fails soft when the table does not exist yet", async () => {
		await registerPushToken("ExponentPushToken[abc]");
		mockResults["push_tokens.delete"] = {
			error: { message: 'relation "push_tokens" does not exist' },
		};
		await expect(unregisterPushToken()).resolves.toBeUndefined();
	});

	it("never holds sign-out past its timeout", async () => {
		await registerPushToken("ExponentPushToken[abc]");
		mockResults["push_tokens.delete"] = new Promise(() => {}); // a network that never answers
		const started = Date.now();
		await unregisterPushToken(20);
		expect(Date.now() - started).toBeLessThan(1000);
		expect(getCurrentPushToken()).toBeNull();
	});
});

describe("preferences", () => {
	it("a missing key, a null and a non-boolean all mean on; only false is off", () => {
		expect(normalizePreferences(null)).toEqual(DEFAULT_NOTIFICATION_PREFERENCES);
		expect(normalizePreferences("nonsense")).toEqual(DEFAULT_NOTIFICATION_PREFERENCES);
		expect(
			normalizePreferences({ new_decision: false, round_progressed: "no", decision_completed: null }),
		).toEqual({
			new_decision: false,
			round_progressed: true,
			decision_completed: true,
			deadline_approaching: true,
		});
	});

	it("reads both columns off the profile", async () => {
		mockResults["profiles.select"] = {
			data: {
				notification_preferences: { deadline_approaching: false },
				notification_prompt_seen_at: "2026-12-05T10:00:00.000Z",
			},
			error: null,
		};
		expect(await loadNotificationSettings("user-1")).toEqual({
			preferences: { ...DEFAULT_NOTIFICATION_PREFERENCES, deadline_approaching: false },
			promptSeenAt: "2026-12-05T10:00:00.000Z",
			available: true,
		});
		expect(mockCalls[0]).toMatchObject({
			table: "profiles",
			payload: "notification_preferences, notification_prompt_seen_at",
			filters: [["id", "user-1"]],
		});
	});

	it("reads as all on when the columns do not exist yet", async () => {
		mockResults["profiles.select"] = {
			data: null,
			error: { message: "column profiles.notification_preferences does not exist" },
		};
		expect(await loadNotificationSettings("user-1")).toEqual({
			preferences: DEFAULT_NOTIFICATION_PREFERENCES,
			promptSeenAt: null,
			available: false,
		});
	});

	it("writes all four keys, and reports a failed write", async () => {
		const next = { ...DEFAULT_NOTIFICATION_PREFERENCES, round_progressed: false };
		expect(await saveNotificationPreferences("user-1", next)).toBe(true);
		expect(mockCalls[0]).toMatchObject({
			table: "profiles",
			op: "update",
			payload: { notification_preferences: next },
			filters: [["id", "user-1"]],
		});

		mockResults["profiles.update"] = { error: { message: "column does not exist" } };
		expect(await saveNotificationPreferences("user-1", next)).toBe(false);
	});

	it("has warm copy for every event, naming the partner where it fits", () => {
		for (const event of NOTIFICATION_EVENTS) {
			const copy = eventCopy(event, "Sam");
			expect(copy.title).toBeTruthy();
			expect(copy.detail).toBeTruthy();
		}
		expect(eventCopy("new_decision", "Sam").detail).toContain("Sam");
		expect(eventCopy("new_decision", null).detail).toContain("your partner");
		expect(eventCopy("round_progressed", null).title).toBe("It's your turn");
	});
});

describe("the pre-prompt: when, and only once", () => {
	const base = {
		permission: "undetermined" as const,
		promptSeenAt: null,
		seenLocally: false,
		offeredThisSession: false,
	};

	it("is offered after a first action when iOS has never asked", () => {
		expect(shouldOfferPrompt(base)).toBe(true);
	});

	it.each([
		["iOS already allows it", { permission: "granted" as const }],
		["iOS was told no (Settings' job now)", { permission: "denied" as const }],
		["there is no push here (web)", { permission: "unsupported" as const }],
		["it was answered on any device", { promptSeenAt: "2026-12-01T00:00:00Z" }],
		["it was answered on this one", { seenLocally: true }],
		["it was already offered this session", { offeredThisSession: true }],
	])("is not offered when %s", (_why, override) => {
		expect(shouldOfferPrompt({ ...base, ...override })).toBe(false);
	});

	it("stamps the answer on the profile and on this device", async () => {
		const now = new Date("2026-12-05T12:00:00.000Z");
		await markPromptSeen("user-1", now);

		expect(AsyncStorage.setItem).toHaveBeenCalledWith("duo_notifications_prompt_seen_user-1", "true");
		expect(mockCalls[0]).toMatchObject({
			table: "profiles",
			op: "update",
			payload: { notification_prompt_seen_at: "2026-12-05T12:00:00.000Z" },
			filters: [["id", "user-1"]],
		});
	});

	it("keeps the local stamp when the column does not exist yet", async () => {
		mockResults["profiles.update"] = { error: { message: "column does not exist" } };
		await expect(markPromptSeen("user-1")).resolves.toBeUndefined();
		expect(AsyncStorage.setItem).toHaveBeenCalled();

		(AsyncStorage.getItem as jest.Mock).mockResolvedValueOnce("true");
		expect(await hasSeenPromptLocally("user-1")).toBe(true);
		expect(await hasSeenPromptLocally("user-2")).toBe(false);
	});
});

describe("payloads and routing", () => {
	it("reads {event, decisionId} off a push", () => {
		expect(targetFromData({ event: "round_progressed", decisionId: "d1" })).toEqual({
			decisionId: "d1",
			event: "round_progressed",
		});
		expect(targetFromData({ event: "something_new", decisionId: "d1" })).toEqual({
			decisionId: "d1",
			event: null,
		});
	});

	it.each([[null], [undefined], ["d1"], [{}], [{ decisionId: "" }], [{ decisionId: 42 }]])(
		"ignores a payload with no decision: %j",
		(data) => {
			expect(targetFromData(data)).toBeNull();
		},
	);

	it("takes the id and the target off a tap", () => {
		const response = {
			actionIdentifier: "expo.modules.notifications.actions.DEFAULT",
			notification: {
				date: 0,
				request: {
					identifier: "n-1",
					content: { data: { event: "decision_completed", decisionId: "d9" } },
				},
			},
		};
		expect(targetFromResponse(response)).toEqual({
			id: "n-1",
			target: { decisionId: "d9", event: "decision_completed" },
		});
		expect(targetFromResponse(null)).toEqual({ id: null, target: null });
	});
});

describe("the foreground banner", () => {
	const shown = {
		shouldShowBanner: true,
		shouldShowList: true,
		shouldPlaySound: true,
		shouldSetBadge: false,
	};
	const quiet = {
		shouldShowBanner: false,
		shouldShowList: false,
		shouldPlaySound: false,
		shouldSetBadge: false,
	};

	it("shows a push while Duo is open", () => {
		expect(foregroundBehavior({ event: "new_decision", decisionId: "d1" })).toEqual(shown);
	});

	it("stays quiet about a decision that is open on the queue right now", () => {
		setDecisionsOnScreen(["d1", "d2"]);
		expect(foregroundBehavior({ event: "round_progressed", decisionId: "d1" })).toEqual(quiet);
		expect(foregroundBehavior({ event: "round_progressed", decisionId: "d3" })).toEqual(shown);

		// The queue lost focus.
		setDecisionsOnScreen([]);
		expect(foregroundBehavior({ event: "round_progressed", decisionId: "d1" })).toEqual(shown);
	});

	it("shows a push it cannot place", () => {
		setDecisionsOnScreen(["d1"]);
		expect(foregroundBehavior(undefined)).toEqual(shown);
	});
});
