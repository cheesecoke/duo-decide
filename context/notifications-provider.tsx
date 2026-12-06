import * as React from "react";
import { AppState } from "react-native";
import { useRouter } from "expo-router";

import {
	NotificationPrompt,
	NOTIFICATION_PROMPT_TITLE,
} from "@/components/notifications/notification-prompt";
import { useDrawer } from "@/context/drawer-provider";
import { useAuth } from "@/context/supabase-provider";
import {
	DEFAULT_NOTIFICATION_PREFERENCES,
	type NotificationEvent,
	type NotificationPreferences,
	type PushPermission,
} from "@/lib/notification-preferences";
import {
	foregroundBehavior,
	getPushPermission,
	hasSeenPromptLocally,
	isPushSupported,
	loadNotificationSettings,
	markPromptSeen,
	notificationsModule,
	openNotificationSettings,
	requestPushPermission,
	saveNotificationPreferences,
	shouldOfferPrompt,
	syncPushToken,
	targetFromResponse,
} from "@/lib/notifications";

/**
 * NotificationsProvider — push notifications, wired into the running app.
 *
 * Mounted in `app/_layout.tsx`, inside `AuthProvider` and `DrawerProvider`
 * and above the navigator, rather than in the protected shell: the settings
 * sheet is rendered by the root Stack's `header` (components/layout/Header),
 * which is outside the protected shell's tree, and it has to read and change
 * the same state. Everything here is inert until there is a session, and on
 * anything but iOS it never gets past `isPushSupported()`.
 *
 * What it does, signed in, on iOS:
 *
 * - **Silent registration.** If iOS already allows notifications, the token
 *   is registered on every launch, every sign-in, when iOS rotates it, and
 *   when the app comes back from iOS Settings with the switch turned on.
 * - **The pre-prompt.** `noteFirstAction()` is called by the queue after a
 *   create or a vote. The first time — iOS never asked, the prompt never
 *   answered — the "Know when it's your turn" sheet follows. Only its yes
 *   shows iOS's own prompt; yes or not now, the answer is stamped so it
 *   never comes back. Settings is the way in after that.
 * - **Taps.** A tapped push (warm, or the one that cold-started the app)
 *   sets `pendingDecisionId` and goes to the queue, which opens that card.
 * - **Foreground.** A push about a card that is open on the queue right now
 *   arrives without a banner (`foregroundBehavior`).
 *
 * Every call underneath fails soft (lib/notifications.ts): until the server
 * half ships, this provider changes nothing anyone can see except the sheet
 * and the settings section.
 */

/** After the create sheet has gone, a breath before the next sheet rises. */
const PROMPT_DELAY_MS = 600;

type NotificationsContextValue = {
	/** True on iOS with the native module: the only place push works. */
	supported: boolean;
	permission: PushPermission;
	preferences: NotificationPreferences;
	/** A request or a save is in flight. */
	busy: boolean;
	/** Why the last preference save did not land, or `null`. */
	error: string | null;
	/** Undetermined → iOS's prompt. Denied → iOS Settings. */
	enable: () => void;
	openSettings: () => void;
	setPreference: (event: NotificationEvent, on: boolean) => void;
	/**
	 * A create or a vote just happened: maybe offer the pre-prompt. The
	 * partner's name, when there is one, goes into its copy.
	 */
	noteFirstAction: (partnerName?: string | null) => void;
	/** The decision a tapped push asked to open; the queue clears it. */
	pendingDecisionId: string | null;
	clearPendingDecision: () => void;
};

const INERT: NotificationsContextValue = {
	supported: false,
	permission: "unsupported",
	preferences: DEFAULT_NOTIFICATION_PREFERENCES,
	busy: false,
	error: null,
	enable: () => {},
	openSettings: () => {},
	setPreference: () => {},
	noteFirstAction: () => {},
	pendingDecisionId: null,
	clearPendingDecision: () => {},
};

const NotificationsContext = React.createContext<NotificationsContextValue>(INERT);

/** Inert outside the provider, so screens and stories need none. */
export function useNotifications(): NotificationsContextValue {
	return React.useContext(NotificationsContext);
}

export const SAVE_FAILED_MESSAGE = "Couldn't save that. Try again in a moment.";

export function NotificationsProvider({ children }: { children: React.ReactNode }) {
	const { session } = useAuth();
	const userId = session?.user?.id ?? null;
	const router = useRouter();
	const {
		showDrawer,
		hideDrawer,
		updateContent,
		isVisible: drawerVisible,
		drawerType,
	} = useDrawer();

	const supported = isPushSupported();
	const [permission, setPermission] = React.useState<PushPermission>(
		supported ? "undetermined" : "unsupported",
	);
	const [preferences, setPreferences] = React.useState<NotificationPreferences>(
		DEFAULT_NOTIFICATION_PREFERENCES,
	);
	const [promptSeenAt, setPromptSeenAt] = React.useState<string | null>(null);
	const [seenLocally, setSeenLocally] = React.useState(false);
	const [busy, setBusy] = React.useState(false);
	const [error, setError] = React.useState<string | null>(null);
	const [pendingDecisionId, setPendingDecisionId] = React.useState<string | null>(null);
	/** A create or vote asked for the prompt; it waits for the drawer to be free. */
	const [promptWanted, setPromptWanted] = React.useState(false);
	const [promptPartner, setPromptPartner] = React.useState<string | null>(null);
	const offeredThisSession = React.useRef(false);
	/**
	 * Read inside async work and listeners, so a late answer can never act
	 * for a user who has since signed out.
	 */
	const userRef = React.useRef(userId);
	const permissionRef = React.useRef(permission);
	const preferencesRef = React.useRef(preferences);
	const drawerRef = React.useRef({ drawerVisible, drawerType, hideDrawer });
	React.useEffect(() => {
		userRef.current = userId;
		permissionRef.current = permission;
		preferencesRef.current = preferences;
		drawerRef.current = { drawerVisible, drawerType, hideDrawer };
	});

	/* -- the foreground handler: once, for the app's life ------------------- */

	React.useEffect(() => {
		const native = notificationsModule();
		if (!native) return;
		try {
			native.setNotificationHandler({
				handleNotification: async (notification) =>
					foregroundBehavior(notification.request.content.data),
			});
		} catch (caught) {
			console.warn("[notifications] could not set the foreground handler", caught);
		}
	}, []);

	/* -- sign-in: settings, permission, silent registration ------------------ */

	React.useEffect(() => {
		offeredThisSession.current = false;
		setPromptWanted(false);
		setError(null);
		setPreferences(DEFAULT_NOTIFICATION_PREFERENCES);
		setPromptSeenAt(null);
		setSeenLocally(false);
		if (!userId) {
			setPendingDecisionId(null);
			return;
		}

		let cancelled = false;
		(async () => {
			const [settings, local, current] = await Promise.all([
				loadNotificationSettings(userId),
				hasSeenPromptLocally(userId),
				getPushPermission(),
			]);
			if (cancelled) return;
			setPreferences(settings.preferences);
			setPromptSeenAt(settings.promptSeenAt);
			setSeenLocally(local);
			setPermission(current);
			if (current === "granted") await syncPushToken(current);
		})().catch((caught) => console.warn("[notifications] sign-in sync failed", caught));

		return () => {
			cancelled = true;
		};
	}, [userId]);

	/* -- back from iOS Settings: the switch may have moved ------------------- */

	React.useEffect(() => {
		if (!supported) return;
		const subscription = AppState.addEventListener?.("change", (state) => {
			if (state !== "active" || !userRef.current) return;
			void getPushPermission().then((next) => {
				const previous = permissionRef.current;
				permissionRef.current = next;
				setPermission(next);
				if (next === "granted" && previous !== "granted") void syncPushToken(next);
			});
		});
		return () => subscription?.remove?.();
	}, [supported]);

	/* -- iOS rotated the token ---------------------------------------------- */

	React.useEffect(() => {
		const native = notificationsModule();
		if (!native || !userId) return;
		let subscription: { remove: () => void } | undefined;
		// Fetching the Expo token asks iOS for the device token, and iOS
		// answers through this same listener. Re-syncing on every event would
		// loop, so only a device token different from the last one counts. The
		// first one seen is the one the sign-in sync just registered.
		let lastDeviceToken: string | null = null;
		try {
			subscription = native.addPushTokenListener((token) => {
				const data = typeof token?.data === "string" ? token.data : null;
				if (!data || data === lastDeviceToken) return;
				const first = lastDeviceToken === null;
				lastDeviceToken = data;
				if (!first) void syncPushToken();
			});
		} catch (caught) {
			console.warn("[notifications] could not listen for token changes", caught);
		}
		return () => subscription?.remove();
	}, [userId]);

	/* -- taps: warm and cold -------------------------------------------------- */

	const handled = React.useRef(new Set<string>());

	/** A tap on a push should not land behind our own sheet. */
	const hideDrawerIfOurs = React.useCallback(() => {
		const current = drawerRef.current;
		if (current.drawerVisible && current.drawerType === "notificationPrompt") current.hideDrawer();
	}, []);

	const openFromResponse = React.useCallback(
		(response: Parameters<typeof targetFromResponse>[0]) => {
			if (!userRef.current) return;
			const { id, target } = targetFromResponse(response);
			if (!target) return;
			if (id) {
				if (handled.current.has(id)) return;
				handled.current.add(id);
			}
			setPendingDecisionId(target.decisionId);
			// The queue is the tab at "/"; it opens the card once it has it.
			// On a cold start the navigator may not be ready yet, and the
			// app lands on the queue anyway.
			try {
				hideDrawerIfOurs();
				router.navigate("/");
			} catch (caught) {
				console.warn("[notifications] could not open the queue", caught);
			}
		},
		[router, hideDrawerIfOurs],
	);

	React.useEffect(() => {
		const native = notificationsModule();
		if (!native || !userId) return;
		let subscription: { remove: () => void } | undefined;
		try {
			subscription = native.addNotificationResponseReceivedListener(openFromResponse);
		} catch (caught) {
			console.warn("[notifications] could not listen for taps", caught);
		}
		// The push that launched the app from cold, if one did.
		native
			.getLastNotificationResponseAsync()
			.then((response) => {
				if (!response) return;
				openFromResponse(response);
				return native.clearLastNotificationResponseAsync?.();
			})
			.catch((caught) => console.warn("[notifications] could not read the launch push", caught));
		return () => subscription?.remove();
	}, [userId, openFromResponse]);

	/* -- the pre-prompt ------------------------------------------------------ */

	const noteFirstAction = React.useCallback(
		(partnerName?: string | null) => {
			if (!userRef.current) return;
			if (
				!shouldOfferPrompt({
					permission,
					promptSeenAt,
					seenLocally,
					offeredThisSession: offeredThisSession.current,
				})
			) {
				return;
			}
			offeredThisSession.current = true;
			setPromptPartner(partnerName ?? null);
			setPromptWanted(true);
		},
		[permission, promptSeenAt, seenLocally],
	);

	const stampSeen = React.useCallback(() => {
		const id = userRef.current;
		if (!id) return;
		setSeenLocally(true);
		setPromptSeenAt(new Date().toISOString());
		void markPromptSeen(id);
	}, []);

	const declinePrompt = React.useCallback(() => {
		stampSeen();
		hideDrawer();
	}, [stampSeen, hideDrawer]);

	const acceptPrompt = React.useCallback(async () => {
		setBusy(true);
		stampSeen();
		const next = await requestPushPermission();
		setPermission(next);
		setBusy(false);
		hideDrawer();
		if (next === "granted") await syncPushToken(next);
	}, [stampSeen, hideDrawer]);

	const renderPrompt = React.useCallback(
		() => (
			<NotificationPrompt
				partnerName={promptPartner}
				busy={busy}
				onAccept={() => void acceptPrompt()}
				onDecline={declinePrompt}
			/>
		),
		[promptPartner, busy, acceptPrompt, declinePrompt],
	);

	// Waits for whatever sheet the action came from to finish closing, then
	// gives it a moment before this one rises (one native Modal at a time).
	// Another sheet opening in that moment wins, and this waits again.
	React.useEffect(() => {
		if (!promptWanted || drawerVisible) return;
		const timer = setTimeout(() => {
			if (drawerRef.current.drawerVisible) return;
			setPromptWanted(false);
			showDrawer(NOTIFICATION_PROMPT_TITLE, renderPrompt(), {
				type: "notificationPrompt",
				// The scrim and the close circle are "not now".
				onRequestClose: declinePrompt,
			});
		}, PROMPT_DELAY_MS);
		return () => clearTimeout(timer);
	}, [promptWanted, drawerVisible, showDrawer, renderPrompt, declinePrompt]);

	React.useEffect(() => {
		if (drawerVisible && drawerType === "notificationPrompt") updateContent(renderPrompt());
	}, [drawerVisible, drawerType, renderPrompt, updateContent]);

	/* -- settings ------------------------------------------------------------ */

	const enable = React.useCallback(async () => {
		if (permission === "denied") {
			await openNotificationSettings();
			return;
		}
		if (permission !== "undetermined") return;
		setBusy(true);
		stampSeen();
		const next = await requestPushPermission();
		setPermission(next);
		setBusy(false);
		if (next === "granted") await syncPushToken(next);
	}, [permission, stampSeen]);

	const setPreference = React.useCallback(async (event: NotificationEvent, on: boolean) => {
		const id = userRef.current;
		if (!id) return;
		const previous = preferencesRef.current;
		const next = { ...previous, [event]: on };
		// Optimistic: the switch moves now, and moves back if the write fails.
		setPreferences(next);
		setError(null);
		const saved = await saveNotificationPreferences(id, next);
		if (!saved && userRef.current === id) {
			setPreferences((current) =>
				current[event] === on ? { ...current, [event]: previous[event] } : current,
			);
			setError(SAVE_FAILED_MESSAGE);
		}
	}, []);

	const clearPendingDecision = React.useCallback(() => setPendingDecisionId(null), []);

	const value = React.useMemo<NotificationsContextValue>(
		() => ({
			supported,
			permission,
			preferences,
			busy,
			error,
			enable: () => void enable(),
			openSettings: () => void openNotificationSettings(),
			setPreference: (event, on) => void setPreference(event, on),
			noteFirstAction,
			pendingDecisionId,
			clearPendingDecision,
		}),
		[
			supported,
			permission,
			preferences,
			busy,
			error,
			enable,
			setPreference,
			noteFirstAction,
			pendingDecisionId,
			clearPendingDecision,
		],
	);

	return <NotificationsContext.Provider value={value}>{children}</NotificationsContext.Provider>;
}
