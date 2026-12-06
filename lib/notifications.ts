import AsyncStorage from "@react-native-async-storage/async-storage";
import { Linking, Platform } from "react-native";
import type * as NotificationsModule from "expo-notifications";

import { supabase } from "@/config/supabase";
import {
	isNotificationEvent,
	normalizePreferences,
	type NotificationEvent,
	type NotificationPreferences,
	type PushPermission,
} from "@/lib/notification-preferences";

/**
 * iOS push notifications — the client half (duo-docs
 * ideation/2026-12-05-ios-push-notifications-scope.md).
 *
 * The server sends; this file asks iOS for permission, fetches this device's
 * Expo push token, hands it to `register_push_token` (migration 029), removes
 * it again on sign-out, and reads and writes the four per-event preferences
 * on `profiles` (migration 030).
 *
 * ## Fail soft, everywhere
 *
 * Until the server migrations are applied the RPC and both columns do not
 * exist, and an old dev client has no native module at all. So every export
 * here catches, logs one `[notifications]` warning, and returns a neutral
 * value. Nothing in this file may throw into a screen, and nothing may hold a
 * screen up: the app behaves exactly as it did before notifications existed.
 *
 * ## iOS only
 *
 * `notificationsModule()` is the single gate: it is `null` on web, in
 * Storybook, on Android, and on a build without the native module, and every
 * function below is a no-op when it is. The module is required lazily for the
 * same reason — web never loads it.
 */

type Notifications = typeof NotificationsModule;

/** The server's two shapes, from the contract with migrations 029 / 030. */
const REGISTER_RPC = "register_push_token";
const TOKENS_TABLE = "push_tokens";

/** How long sign-out waits for the token row to go before signing out anyway. */
export const UNREGISTER_TIMEOUT_MS = 3000;

/** AsyncStorage key: the pre-prompt was answered on this device, for this user. */
const PROMPT_SEEN_KEY = "duo_notifications_prompt_seen_";

/* -------------------------------------------------------------------------- */
/* the native gate                                                            */
/* -------------------------------------------------------------------------- */

let nativeModule: Notifications | null | undefined;

function warn(message: string, error?: unknown) {
	console.warn(`[notifications] ${message}`, error ?? "");
}

/** `expo-notifications` on iOS, or `null` anywhere push cannot work. */
export function notificationsModule(): Notifications | null {
	if (Platform.OS !== "ios") return null;
	if (nativeModule === undefined) {
		try {
			// Lazy on purpose: web and Storybook never load it, and a dev client
			// built before the module was added throws here rather than at boot.
			// eslint-disable-next-line @typescript-eslint/no-require-imports
			nativeModule = require("expo-notifications") as Notifications;
		} catch (error) {
			warn("expo-notifications is not in this build", error);
			nativeModule = null;
		}
	}
	return nativeModule;
}

export function isPushSupported(): boolean {
	return notificationsModule() !== null;
}

/* -------------------------------------------------------------------------- */
/* permission                                                                 */
/* -------------------------------------------------------------------------- */

/** IosAuthorizationStatus, without importing the enum on web. */
const IOS_STATUS = { notDetermined: 0, denied: 1, authorized: 2, provisional: 3, ephemeral: 4 };

type PermissionLike = {
	granted?: boolean;
	status?: string;
	ios?: { status?: number } | null;
};

/** iOS's answer, folded into the four states the UI draws. */
export function toPushPermission(response: PermissionLike | null | undefined): PushPermission {
	if (!response) return "undetermined";
	const iosStatus = response.ios?.status;
	if (
		response.granted ||
		iosStatus === IOS_STATUS.authorized ||
		iosStatus === IOS_STATUS.provisional ||
		iosStatus === IOS_STATUS.ephemeral
	) {
		return "granted";
	}
	if (iosStatus === IOS_STATUS.notDetermined) return "undetermined";
	if (iosStatus === IOS_STATUS.denied || response.status === "denied") return "denied";
	return "undetermined";
}

/** Where this device stands, without asking. */
export async function getPushPermission(): Promise<PushPermission> {
	const native = notificationsModule();
	if (!native) return "unsupported";
	try {
		return toPushPermission(await native.getPermissionsAsync());
	} catch (error) {
		warn("could not read the permission", error);
		return "undetermined";
	}
}

/**
 * Shows iOS's own prompt — once in the app's life; after that iOS answers
 * with the stored choice and shows nothing. Call it only from a "yes".
 */
export async function requestPushPermission(): Promise<PushPermission> {
	const native = notificationsModule();
	if (!native) return "unsupported";
	try {
		return toPushPermission(
			await native.requestPermissionsAsync({
				ios: { allowAlert: true, allowBadge: true, allowSound: true },
			}),
		);
	} catch (error) {
		warn("the permission request failed", error);
		return "undetermined";
	}
}

/** Duo's page in iOS Settings, the only way back from `denied`. */
export async function openNotificationSettings(): Promise<void> {
	try {
		await Linking.openSettings();
	} catch (error) {
		warn("could not open Settings", error);
	}
}

/* -------------------------------------------------------------------------- */
/* the token                                                                  */
/* -------------------------------------------------------------------------- */

/** The token this device registered this session; sign-out removes its row. */
let currentToken: string | null = null;

export function getCurrentPushToken(): string | null {
	return currentToken;
}

type ConstantsLike = {
	expoConfig?: { extra?: { eas?: { projectId?: string } } } | null;
	easConfig?: { projectId?: string } | null;
	deviceName?: string | null;
};

function constants(): ConstantsLike | null {
	try {
		// eslint-disable-next-line @typescript-eslint/no-require-imports
		const loaded = require("expo-constants");
		return (loaded?.default ?? loaded) as ConstantsLike;
	} catch {
		return null;
	}
}

/** The EAS project the token belongs to (app.json `extra.eas.projectId`). */
export function getProjectId(): string | null {
	const config = constants();
	return config?.expoConfig?.extra?.eas?.projectId ?? config?.easConfig?.projectId ?? null;
}

/** What `push_tokens.device_label` shows: the phone's own name, or "iPhone". */
export function deviceLabel(): string {
	const name = constants()?.deviceName?.trim();
	return name ? name.slice(0, 80) : "iPhone";
}

/** This device's Expo push token, or `null` (simulator, no network, no permission). */
export async function fetchPushToken(): Promise<string | null> {
	const native = notificationsModule();
	if (!native) return null;
	const projectId = getProjectId();
	if (!projectId) {
		warn("no EAS projectId in app config");
		return null;
	}
	try {
		const { data } = await native.getExpoPushTokenAsync({ projectId });
		return typeof data === "string" && data ? data : null;
	} catch (error) {
		warn("could not fetch the push token", error);
		return null;
	}
}

/**
 * Hands `token` to the server for the signed-in user. The RPC reassigns a
 * token that last belonged to someone else (a shared or handed-down phone).
 */
export async function registerPushToken(token: string): Promise<boolean> {
	try {
		const { error } = await supabase.rpc(REGISTER_RPC, { p_token: token, p_label: deviceLabel() });
		if (error) {
			warn("register_push_token failed", error.message ?? error);
			return false;
		}
		currentToken = token;
		return true;
	} catch (error) {
		warn("register_push_token threw", error);
		return false;
	}
}

/**
 * The silent path: if iOS already allows notifications, fetch the token and
 * register it. Run on every launch and sign-in, and whenever iOS hands out a
 * new token. Never asks for anything. `known` skips the read when the
 * caller has just been told the answer (iOS's dialog said yes).
 */
export async function syncPushToken(known?: PushPermission): Promise<string | null> {
	if ((known ?? (await getPushPermission())) !== "granted") return null;
	const token = await fetchPushToken();
	if (!token) return null;
	return (await registerPushToken(token)) ? token : null;
}

function withTimeout<T>(work: Promise<T>, ms: number, fallback: T): Promise<T> {
	return new Promise((resolve) => {
		const timer = setTimeout(() => resolve(fallback), ms);
		work.then(
			(value) => {
				clearTimeout(timer);
				resolve(value);
			},
			() => {
				clearTimeout(timer);
				resolve(fallback);
			},
		);
	});
}

/**
 * Sign-out: deletes this device's row while the session can still pass RLS,
 * so the next person on this phone never sees the last one's decisions.
 * Bounded by `UNREGISTER_TIMEOUT_MS` — a slow network must not hold the
 * sign-out button. Account deletion needs nothing: the row goes with the
 * profile (ON DELETE CASCADE).
 */
export async function unregisterPushToken(
	timeoutMs: number = UNREGISTER_TIMEOUT_MS,
): Promise<void> {
	if (!isPushSupported()) return;
	const work = (async () => {
		const token =
			currentToken ?? ((await getPushPermission()) === "granted" ? await fetchPushToken() : null);
		if (!token) return;
		const { error } = await supabase.from(TOKENS_TABLE).delete().eq("expo_token", token);
		if (error) warn("could not remove the push token", error.message ?? error);
	})().catch((error) => warn("removing the push token threw", error));

	await withTimeout(work, timeoutMs, undefined);
	currentToken = null;
}

/* -------------------------------------------------------------------------- */
/* preferences and the prompt stamp                                           */
/* -------------------------------------------------------------------------- */

export type NotificationSettingsRow = {
	preferences: NotificationPreferences;
	/** When the pre-prompt was answered, from any device. */
	promptSeenAt: string | null;
	/** False when the columns could not be read (migration 030 not applied). */
	available: boolean;
};

/** The signed-in user's preferences; all on when the read fails. */
export async function loadNotificationSettings(userId: string): Promise<NotificationSettingsRow> {
	try {
		const { data, error } = await supabase
			.from("profiles")
			.select("notification_preferences, notification_prompt_seen_at")
			.eq("id", userId)
			.single();
		if (error || !data) {
			if (error) warn("could not read notification settings", error.message ?? error);
			return { preferences: normalizePreferences(null), promptSeenAt: null, available: false };
		}
		const row = data as {
			notification_preferences?: unknown;
			notification_prompt_seen_at?: string | null;
		};
		return {
			preferences: normalizePreferences(row.notification_preferences),
			promptSeenAt: row.notification_prompt_seen_at ?? null,
			available: true,
		};
	} catch (error) {
		warn("reading notification settings threw", error);
		return { preferences: normalizePreferences(null), promptSeenAt: null, available: false };
	}
}

/** Writes all four keys. `false` when the write did not land. */
export async function saveNotificationPreferences(
	userId: string,
	preferences: NotificationPreferences,
): Promise<boolean> {
	try {
		const { error } = await supabase
			.from("profiles")
			.update({ notification_preferences: preferences })
			.eq("id", userId);
		if (error) {
			warn("could not save notification preferences", error.message ?? error);
			return false;
		}
		return true;
	} catch (error) {
		warn("saving notification preferences threw", error);
		return false;
	}
}

export async function hasSeenPromptLocally(userId: string): Promise<boolean> {
	try {
		return (await AsyncStorage.getItem(PROMPT_SEEN_KEY + userId)) === "true";
	} catch {
		return false;
	}
}

/**
 * The pre-prompt was answered (yes or not now): stamp it on the profile so it
 * never comes back on any device, and on this device too, so it stays gone
 * even while the column does not exist yet.
 */
export async function markPromptSeen(userId: string, now: Date = new Date()): Promise<void> {
	try {
		await AsyncStorage.setItem(PROMPT_SEEN_KEY + userId, "true");
	} catch {
		// The server stamp below still holds it.
	}
	try {
		const { error } = await supabase
			.from("profiles")
			.update({ notification_prompt_seen_at: now.toISOString() })
			.eq("id", userId);
		if (error) warn("could not stamp notification_prompt_seen_at", error.message ?? error);
	} catch (error) {
		warn("stamping notification_prompt_seen_at threw", error);
	}
}

/**
 * Whether a create or a vote should be followed by the pre-prompt. Only when
 * iOS has never asked (granted needs nothing, denied is Settings' job), only
 * if the prompt was never answered here or on another device, and only once
 * a session.
 */
export function shouldOfferPrompt({
	permission,
	promptSeenAt,
	seenLocally,
	offeredThisSession,
}: {
	permission: PushPermission;
	promptSeenAt: string | null;
	seenLocally: boolean;
	offeredThisSession: boolean;
}): boolean {
	return permission === "undetermined" && !promptSeenAt && !seenLocally && !offeredThisSession;
}

/* -------------------------------------------------------------------------- */
/* payloads, routing and the foreground banner                                */
/* -------------------------------------------------------------------------- */

export type NotificationTarget = { decisionId: string; event: NotificationEvent | null };

/** `{event, decisionId}` off a push's `data`, or `null` for anything else. */
export function targetFromData(data: unknown): NotificationTarget | null {
	if (!data || typeof data !== "object") return null;
	const { decisionId, event } = data as { decisionId?: unknown; event?: unknown };
	if (typeof decisionId !== "string" || !decisionId.trim()) return null;
	return { decisionId, event: isNotificationEvent(event) ? event : null };
}

type ResponseLike = {
	notification?: { request?: { identifier?: string; content?: { data?: unknown } } };
};

/** The tapped notification's id (for de-duplication) and its target. */
export function targetFromResponse(response: ResponseLike | null | undefined): {
	id: string | null;
	target: NotificationTarget | null;
} {
	const request = response?.notification?.request;
	return { id: request?.identifier ?? null, target: targetFromData(request?.content?.data) };
}

/**
 * The decisions the person is looking at right now: the expanded cards on
 * the focused queue. The queue screen keeps this current; a push about one
 * of them arrives without a banner, because realtime is already redrawing it
 * in front of them.
 */
const onScreen = new Set<string>();

export function setDecisionsOnScreen(ids: Iterable<string>): void {
	onScreen.clear();
	for (const id of ids) onScreen.add(id);
}

export function isDecisionOnScreen(decisionId: string): boolean {
	return onScreen.has(decisionId);
}

/** iOS's `UNNotificationPresentationOptions` for a push that lands while Duo is open. */
export function foregroundBehavior(data: unknown): {
	shouldShowBanner: boolean;
	shouldShowList: boolean;
	shouldPlaySound: boolean;
	shouldSetBadge: boolean;
} {
	const target = targetFromData(data);
	const show = !(target && isDecisionOnScreen(target.decisionId));
	return {
		shouldShowBanner: show,
		shouldShowList: show,
		shouldPlaySound: show,
		shouldSetBadge: false,
	};
}

/** Test seam: forget the cached module, the token and the on-screen set. */
export function resetNotificationsForTests(): void {
	nativeModule = undefined;
	currentToken = null;
	onScreen.clear();
}

export type { NotificationEvent, NotificationPreferences, PushPermission };
