// Pure helpers for send-push-notification. No Deno or npm imports, so Jest can
// test them (supabase/functions/_shared/__tests__/push.test.ts).
//
// The database triggers (migration 032) and the deadline cron (033) POST one
// PushJob per recipient. The function checks the recipient's preference,
// turns the job into Expo push messages for each of their devices, sends them
// in batches, and reads Expo's tickets and receipts to drop dead tokens.

export const EXPO_SEND_URL = "https://exp.host/--/api/v2/push/send";
export const EXPO_RECEIPTS_URL = "https://exp.host/--/api/v2/push/getReceipts";
/** Expo accepts at most 100 messages per send request… */
export const EXPO_SEND_BATCH = 100;
/** …and at most 1000 ticket ids per receipts request. */
export const EXPO_RECEIPTS_BATCH = 1000;

/** The header the database sends the shared secret in. */
export const SECRET_HEADER = "x-push-secret";

export const PUSH_EVENTS = [
	"new_decision",
	"round_progressed",
	"decision_completed",
	"deadline_approaching",
] as const;
export type PushEvent = (typeof PUSH_EVENTS)[number];

export function isPushEvent(value: unknown): value is PushEvent {
	return typeof value === "string" && (PUSH_EVENTS as readonly string[]).includes(value);
}

/**
 * Does this person want this event? Everything is on by default (product
 * rule), so only an explicit `false` turns an event off; a missing key, a
 * missing object or anything malformed counts as yes. Mirrors
 * public.notification_wanted() in migration 030.
 */
export function wantsEvent(preferences: unknown, event: PushEvent): boolean {
	if (!preferences || typeof preferences !== "object" || Array.isArray(preferences)) return true;
	return (preferences as Record<string, unknown>)[event] !== false;
}

/** What the database sends for one recipient. */
export interface PushJob {
	recipientId: string;
	event: PushEvent;
	decisionId: string;
	decisionTitle: string;
	/** The round the poll has just moved to (round_progressed only). */
	round: number | null;
	/** The decided option's title (decision_completed only, when known). */
	winningOption: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parsePushJob(body: unknown): { job: PushJob } | { error: string } {
	if (!body || typeof body !== "object") return { error: "Body must be a JSON object" };
	const b = body as Record<string, unknown>;
	if (typeof b.recipientId !== "string" || !UUID.test(b.recipientId)) {
		return { error: "recipientId must be a uuid" };
	}
	if (typeof b.decisionId !== "string" || !UUID.test(b.decisionId)) {
		return { error: "decisionId must be a uuid" };
	}
	if (!isPushEvent(b.event)) return { error: "Unknown event" };
	const round = typeof b.round === "number" && Number.isInteger(b.round) ? b.round : null;
	const winningOption = typeof b.winningOption === "string" ? b.winningOption : null;
	return {
		job: {
			recipientId: b.recipientId,
			decisionId: b.decisionId,
			event: b.event,
			decisionTitle: typeof b.decisionTitle === "string" ? b.decisionTitle : "",
			round,
			winningOption,
		},
	};
}

/** One line of user text, safe for a lock screen: no control characters, capped. */
export function cleanText(value: string, max: number): string {
	const flat = value
		.replace(/[\u0000-\u001f\u007f]+/g, " ")
		.replace(/\s+/g, " ")
		.trim();
	return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

/**
 * The words on the lock screen. Title: a few warm words. Body: the
 * decision's title and what happened to it. Never a vote, never which option
 * either partner picked mid-round; only a decided decision names its winner.
 */
export function composeMessage(job: PushJob): { title: string; body: string } {
	const name = cleanText(job.decisionTitle, 80);
	const quoted = name ? `“${name}”` : "A decision";
	switch (job.event) {
		case "new_decision":
			return { title: "Your turn", body: `${quoted} is waiting on your pick.` };
		case "round_progressed":
			return job.round === 3
				? { title: "Round 3: your call", body: `${quoted} comes down to you.` }
				: { title: "On to round 2", body: `${quoted} is down to two. Pick again.` };
		case "decision_completed": {
			const winner = job.winningOption ? cleanText(job.winningOption, 60) : "";
			return {
				title: "It’s decided",
				body: winner ? `${quoted} is settled: ${winner}.` : `${quoted} is settled.`,
			};
		}
		case "deadline_approaching":
			return { title: "Due within a day", body: `${quoted} still needs your pick.` };
	}
}

export interface ExpoMessage {
	to: string;
	title: string;
	body: string;
	/** What the app reads when the notification is tapped, to open the decision. */
	data: { event: PushEvent; decisionId: string };
	sound: "default";
	priority: "high";
}

export function buildExpoMessages(tokens: string[], job: PushJob): ExpoMessage[] {
	const { title, body } = composeMessage(job);
	return tokens.map((to) => ({
		to,
		title,
		body,
		data: { event: job.event, decisionId: job.decisionId },
		sound: "default",
		priority: "high",
	}));
}

export function chunk<T>(items: T[], size: number): T[][] {
	const out: T[][] = [];
	for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
	return out;
}

/** A push ticket or receipt as Expo returns it. */
interface ExpoResult {
	status?: unknown;
	id?: unknown;
	message?: unknown;
	details?: { error?: unknown; expoPushToken?: unknown } | null;
}

const isDeviceNotRegistered = (r: ExpoResult) =>
	r.status === "error" && r.details?.error === "DeviceNotRegistered";

export interface PendingReceipt {
	ticketId: string;
	expoToken: string;
}

export interface TicketOutcome {
	/** Accepted by Expo: check their receipts later. */
	pending: PendingReceipt[];
	/** Tokens Expo says no longer reach a device: delete them. */
	deadTokens: string[];
	ok: number;
	errors: number;
}

/**
 * Read the tickets from one send request. Expo returns them in the same order
 * as the messages sent, one each.
 */
export function readTickets(messages: ExpoMessage[], tickets: unknown): TicketOutcome {
	const out: TicketOutcome = { pending: [], deadTokens: [], ok: 0, errors: 0 };
	const list = Array.isArray(tickets) ? (tickets as ExpoResult[]) : [];
	messages.forEach((message, i) => {
		const ticket = list[i];
		if (!ticket || typeof ticket !== "object") {
			out.errors++;
			return;
		}
		if (ticket.status === "ok") {
			out.ok++;
			if (typeof ticket.id === "string") {
				out.pending.push({ ticketId: ticket.id, expoToken: message.to });
			}
			return;
		}
		out.errors++;
		if (isDeviceNotRegistered(ticket)) {
			const token =
				typeof ticket.details?.expoPushToken === "string" ? ticket.details.expoPushToken : message.to;
			if (!out.deadTokens.includes(token)) out.deadTokens.push(token);
		}
	});
	return out;
}

export interface ReceiptOutcome {
	/** Tickets Expo answered for (delivered or failed): forget them. */
	settled: string[];
	deadTokens: string[];
	ok: number;
	errors: number;
}

/** Read a getReceipts response (`data`: ticket id → receipt) against the tickets asked about. */
export function readReceipts(pending: PendingReceipt[], receipts: unknown): ReceiptOutcome {
	const out: ReceiptOutcome = { settled: [], deadTokens: [], ok: 0, errors: 0 };
	const byId =
		receipts && typeof receipts === "object" ? (receipts as Record<string, ExpoResult>) : {};
	for (const { ticketId, expoToken } of pending) {
		const receipt = byId[ticketId];
		// Not ready yet (or already expired): leave it for the next pass.
		if (!receipt || typeof receipt !== "object") continue;
		out.settled.push(ticketId);
		if (receipt.status === "ok") {
			out.ok++;
			continue;
		}
		out.errors++;
		if (isDeviceNotRegistered(receipt) && !out.deadTokens.includes(expoToken)) {
			out.deadTokens.push(expoToken);
		}
	}
	return out;
}

/**
 * Compare the caller's secret with ours without leaking, through timing,
 * how much of it matched. False when either side is missing.
 */
export function secretMatches(
	given: string | null | undefined,
	expected: string | undefined,
): boolean {
	if (!given || !expected) return false;
	const a = new TextEncoder().encode(given);
	const b = new TextEncoder().encode(expected);
	let diff = a.length ^ b.length;
	for (let i = 0; i < b.length; i++) diff |= (a[i] ?? 0) ^ b[i];
	return diff === 0;
}
