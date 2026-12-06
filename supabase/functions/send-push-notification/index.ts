/* eslint-disable import/no-unresolved -- Deno jsr imports are resolved at runtime */
// send-push-notification: the one place Duo talks to Expo's push service.
//
// Called by the database, never by the app: the notification triggers
// (migration 032) and the cron jobs (033) POST here through pg_net with the
// shared secret in the x-push-secret header. Deployed with verify_jwt off
// (supabase/config.toml) because the caller has no user JWT; the secret is the
// gate, and without PUSH_WEBHOOK_SECRET set the function refuses everything.
//
// Two requests:
//   { recipientId, event, decisionId, decisionTitle, round?, winningOption? }
//       Check the recipient's preference, load their devices, send one push
//       per device (batched), delete tokens Expo says are dead
//       (DeviceNotRegistered), and remember the accepted tickets.
//   { action: "check_receipts" }
//       Ask Expo for the receipts of tickets at least 15 minutes old, delete
//       tokens whose receipt says DeviceNotRegistered, forget settled tickets.
//
// Always answers with a JSON summary: 200 when it did what it could
// (including "skipped: preference" or "no devices"), 4xx for a bad request,
// 502 when Expo itself failed.
import { createClient } from "jsr:@supabase/supabase-js@2";

import {
	EXPO_RECEIPTS_BATCH,
	EXPO_RECEIPTS_URL,
	EXPO_SEND_BATCH,
	EXPO_SEND_URL,
	SECRET_HEADER,
	buildExpoMessages,
	chunk,
	parsePushJob,
	readReceipts,
	readTickets,
	secretMatches,
	wantsEvent,
	type PendingReceipt,
} from "../_shared/push.ts";

// Provided to every edge function by Supabase.
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
// Set with `supabase secrets set`. Must equal the vault secret push_webhook_secret.
const PUSH_WEBHOOK_SECRET = Deno.env.get("PUSH_WEBHOOK_SECRET");
// Optional: only needed if "Enhanced push security" is turned on in Expo.
const EXPO_ACCESS_TOKEN = Deno.env.get("EXPO_ACCESS_TOKEN");

/** Expo usually has a receipt within minutes, and keeps it for a day. */
const RECEIPT_MIN_AGE_MS = 15 * 60 * 1000;
const RECEIPT_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json" },
	});

const admin = () =>
	createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
		auth: { persistSession: false, autoRefreshToken: false },
	});
type Admin = ReturnType<typeof admin>;

async function expoPost(url: string, payload: unknown): Promise<Record<string, unknown>> {
	// No hand-set Accept-Encoding (Expo's curl examples have one): fetch
	// negotiates compression itself, and a hand-set one can stop it
	// decompressing the response before res.json() reads it.
	const headers: Record<string, string> = {
		Accept: "application/json",
		"Content-Type": "application/json",
	};
	if (EXPO_ACCESS_TOKEN) headers.Authorization = `Bearer ${EXPO_ACCESS_TOKEN}`;
	const res = await fetch(url, { method: "POST", headers, body: JSON.stringify(payload) });
	const body = await res.json().catch(() => ({}));
	if (!res.ok || (body && Array.isArray(body.errors) && body.errors.length)) {
		throw new Error(`Expo ${res.status}: ${JSON.stringify(body?.errors ?? body).slice(0, 500)}`);
	}
	return body ?? {};
}

async function deleteTokens(db: Admin, tokens: string[]): Promise<number> {
	if (!tokens.length) return 0;
	const { error, count } = await db
		.from("push_tokens")
		.delete({ count: "exact" })
		.in("expo_token", tokens);
	if (error) console.error("Could not delete dead push tokens:", error);
	return count ?? 0;
}

async function send(db: Admin, body: unknown): Promise<Response> {
	const parsed = parsePushJob(body);
	if ("error" in parsed) return json({ error: parsed.error }, 400);
	const { job } = parsed;

	const { data: profile, error: profileError } = await db
		.from("profiles")
		.select("notification_preferences")
		.eq("id", job.recipientId)
		.maybeSingle();
	if (profileError) {
		console.error("Could not read preferences:", profileError);
		return json({ error: "Could not read preferences" }, 500);
	}
	if (!profile) return json({ event: job.event, sent: 0, skipped: "no_profile" });
	if (!wantsEvent(profile.notification_preferences, job.event)) {
		return json({ event: job.event, sent: 0, skipped: "preference" });
	}

	const { data: rows, error: tokensError } = await db
		.from("push_tokens")
		.select("expo_token")
		.eq("user_id", job.recipientId);
	if (tokensError) {
		console.error("Could not read push tokens:", tokensError);
		return json({ error: "Could not read push tokens" }, 500);
	}
	const tokens = (rows ?? []).map((r: { expo_token: string }) => r.expo_token);
	if (!tokens.length) return json({ event: job.event, sent: 0, skipped: "no_devices" });

	const summary = { event: job.event, sent: 0, ok: 0, errors: 0, removed: 0, failedBatches: 0 };
	const pending: PendingReceipt[] = [];
	const dead: string[] = [];

	for (const batch of chunk(buildExpoMessages(tokens, job), EXPO_SEND_BATCH)) {
		summary.sent += batch.length;
		try {
			const res = await expoPost(EXPO_SEND_URL, batch);
			const outcome = readTickets(batch, res.data);
			summary.ok += outcome.ok;
			summary.errors += outcome.errors;
			pending.push(...outcome.pending);
			dead.push(...outcome.deadTokens);
		} catch (err) {
			console.error("Expo send failed:", err);
			summary.failedBatches++;
			summary.errors += batch.length;
		}
	}

	summary.removed = await deleteTokens(db, dead);
	if (pending.length) {
		const { error } = await db.from("push_tickets").upsert(
			pending.map((p) => ({ ticket_id: p.ticketId, expo_token: p.expoToken })),
			{ onConflict: "ticket_id", ignoreDuplicates: true },
		);
		// A token deleted between send and now has no row to point at; its
		// receipt no longer matters.
		if (error) console.error("Could not save push tickets:", error);
	}

	const allFailed = summary.failedBatches > 0 && summary.ok === 0 && summary.removed === 0;
	return json(summary, allFailed ? 502 : 200);
}

async function checkReceipts(db: Admin): Promise<Response> {
	const now = Date.now();
	const { data: rows, error } = await db
		.from("push_tickets")
		.select("ticket_id, expo_token, created_at")
		.lte("created_at", new Date(now - RECEIPT_MIN_AGE_MS).toISOString())
		.order("created_at", { ascending: true })
		.limit(EXPO_RECEIPTS_BATCH * 5);
	if (error) {
		console.error("Could not read push tickets:", error);
		return json({ error: "Could not read push tickets" }, 500);
	}

	const summary = { checked: 0, ok: 0, errors: 0, removed: 0, expired: 0, failedBatches: 0 };
	const settled: string[] = [];
	const dead: string[] = [];
	type Row = { ticket_id: string; expo_token: string; created_at: string };

	for (const batch of chunk((rows ?? []) as Row[], EXPO_RECEIPTS_BATCH)) {
		const pending = batch.map((r) => ({ ticketId: r.ticket_id, expoToken: r.expo_token }));
		summary.checked += batch.length;
		try {
			const res = await expoPost(EXPO_RECEIPTS_URL, { ids: pending.map((p) => p.ticketId) });
			const outcome = readReceipts(pending, res.data);
			summary.ok += outcome.ok;
			summary.errors += outcome.errors;
			settled.push(...outcome.settled);
			dead.push(...outcome.deadTokens);
			// Expo keeps receipts for a day; past that, stop asking.
			const answered = new Set(outcome.settled);
			for (const r of batch) {
				if (!answered.has(r.ticket_id) && now - Date.parse(r.created_at) > RECEIPT_MAX_AGE_MS) {
					settled.push(r.ticket_id);
					summary.expired++;
				}
			}
		} catch (err) {
			console.error("Expo receipts failed:", err);
			summary.failedBatches++;
		}
	}

	summary.removed = await deleteTokens(db, dead);
	for (const ids of chunk(settled, 500)) {
		const { error: delError } = await db.from("push_tickets").delete().in("ticket_id", ids);
		if (delError) console.error("Could not forget settled tickets:", delError);
	}

	return json(summary, summary.failedBatches > 0 && summary.ok === 0 ? 502 : 200);
}

Deno.serve(async (req) => {
	if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

	if (!PUSH_WEBHOOK_SECRET) {
		console.error("PUSH_WEBHOOK_SECRET is not set; refusing every request");
		return json({ error: "Push is not configured" }, 503);
	}
	if (!secretMatches(req.headers.get(SECRET_HEADER), PUSH_WEBHOOK_SECRET)) {
		return json({ error: "Unauthorized" }, 401);
	}

	try {
		const body = await req.json().catch(() => null);
		const db = admin();
		if (
			body &&
			typeof body === "object" &&
			(body as { action?: unknown }).action === "check_receipts"
		) {
			return await checkReceipts(db);
		}
		return await send(db, body);
	} catch (err) {
		console.error("send-push-notification failed:", err);
		return json({ error: "Push failed" }, 500);
	}
});
