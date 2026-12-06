/**
 * Push notification preferences — the pure half of `lib/notifications.ts`.
 *
 * Nothing here touches a native module, so the settings sheet, the pre-prompt
 * and their stories can import it on web and in Storybook. Everything that
 * talks to iOS or Supabase lives in `lib/notifications.ts`.
 *
 * The four events match `profiles.notification_preferences` (migration 030)
 * key for key, and the `event` field of a push payload. **A missing key means
 * on**: communication between partners is on by default, and a row written
 * before an event existed must not silence it.
 */

export const NOTIFICATION_EVENTS = [
	"new_decision",
	"round_progressed",
	"decision_completed",
	"deadline_approaching",
] as const;

export type NotificationEvent = (typeof NOTIFICATION_EVENTS)[number];

export type NotificationPreferences = Record<NotificationEvent, boolean>;

/** Every event on: what a new account, and a missing or broken column, means. */
export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
	new_decision: true,
	round_progressed: true,
	decision_completed: true,
	deadline_approaching: true,
};

export function isNotificationEvent(value: unknown): value is NotificationEvent {
	return typeof value === "string" && (NOTIFICATION_EVENTS as readonly string[]).includes(value);
}

/**
 * The jsonb column as the app reads it: only an explicit `false` turns an
 * event off. Anything else — a missing key, `null`, a string, a whole column
 * that is not an object — reads as on.
 */
export function normalizePreferences(raw: unknown): NotificationPreferences {
	const source = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
	const result = { ...DEFAULT_NOTIFICATION_PREFERENCES };
	for (const event of NOTIFICATION_EVENTS) {
		if (source[event] === false) result[event] = false;
	}
	return result;
}

/**
 * Where this device stands with iOS:
 *
 * - `granted` — iOS will show Duo's notifications (provisional counts).
 * - `denied` — the person said no, here or in iOS Settings; only Settings
 *   can turn it back on.
 * - `undetermined` — iOS has never asked. The pre-prompt's moment.
 * - `unsupported` — web, Storybook, jest, Android: no push on this surface.
 */
export type PushPermission = "granted" | "denied" | "undetermined" | "unsupported";

/** The copy for each event's toggle: a warm title and what it means. */
export function eventCopy(
	event: NotificationEvent,
	partnerName: string | null,
): { title: string; detail: string } {
	const them = partnerName?.trim() || "your partner";
	switch (event) {
		case "new_decision":
			return {
				title: "A new decision for you",
				detail: `When ${them} starts one you can weigh in on`,
			};
		case "round_progressed":
			return { title: "It's your turn", detail: "When a poll moves on and needs your pick" };
		case "decision_completed":
			return { title: "A decision is made", detail: "When you two land on an answer" };
		case "deadline_approaching":
			return { title: "Deadline coming up", detail: "A heads-up before time runs out" };
	}
}
