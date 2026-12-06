// Migrations 032 (notification triggers) and 033 (deadline reminders) on the
// real schema: every migration applied to PGlite (all-migrations.mjs). The
// transport, push_http_post(), is replaced with a stub that records each
// payload, so the tests see exactly who would be notified, about what.
// The writes that fire the triggers run as the signed-in user, through RLS,
// the way the app makes them. `npm run test:sql`.
import assert from "node:assert/strict";
import fs from "node:fs";

import { MIGRATIONS, asAdmin, asUser, migratedDb } from "./all-migrations.mjs";

const A = "00000000-0000-0000-0000-0000000032a1"; // couple user1
const B = "00000000-0000-0000-0000-0000000032b2"; // couple user2
const OUTSIDER = "00000000-0000-0000-0000-0000000032c3";
const SOLO = "00000000-0000-0000-0000-0000000032d4"; // a couple with no partner yet
const COUPLE = "c0000000-0000-0000-0000-000000000032";
const OTHER_COUPLE = "c0000000-0000-0000-0000-000000000033";
const SOLO_COUPLE = "c0000000-0000-0000-0000-000000000034";
const D = (n) => `d0000000-0000-0000-0000-0000000032${String(n).padStart(2, "0")}`;
const OPT = (n) => `e0000000-0000-0000-0000-0000000032${String(n).padStart(2, "0")}`;

const file = (f) => fs.readFileSync(new URL(`../migrations/${f}`, import.meta.url), "utf8");

const STUB = `
  CREATE TABLE IF NOT EXISTS public.test_push_log (n serial PRIMARY KEY, payload jsonb NOT NULL);
  CREATE OR REPLACE FUNCTION public.push_http_post(p_payload jsonb) RETURNS void AS $$
    INSERT INTO public.test_push_log (payload) VALUES (p_payload);
  $$ LANGUAGE sql SECURITY DEFINER SET search_path = '';
  CREATE OR REPLACE FUNCTION public.push_configured() RETURNS boolean AS $$ SELECT true $$
    LANGUAGE sql SECURITY DEFINER SET search_path = '';
`;

async function fresh() {
	const db = await migratedDb();
	await db.exec(`
    INSERT INTO auth.users (id, email) VALUES
      ('${A}','a@x.com'),('${B}','b@x.com'),('${OUTSIDER}','c@x.com'),('${SOLO}','d@x.com');
    INSERT INTO public.couples (id, user1_id, user2_id) VALUES
      ('${COUPLE}','${A}','${B}'),('${OTHER_COUPLE}','${OUTSIDER}',NULL),('${SOLO_COUPLE}','${SOLO}',NULL);
    UPDATE public.profiles SET couple_id='${COUPLE}' WHERE id IN ('${A}','${B}');
    UPDATE public.profiles SET couple_id='${OTHER_COUPLE}' WHERE id='${OUTSIDER}';
    UPDATE public.profiles SET couple_id='${SOLO_COUPLE}' WHERE id='${SOLO}';
    INSERT INTO public.push_tokens (user_id, expo_token) VALUES
      ('${A}','ExponentPushToken[a]'),('${B}','ExponentPushToken[b]'),
      ('${OUTSIDER}','ExponentPushToken[c]'),('${SOLO}','ExponentPushToken[d]');
  `);
	await db.exec(STUB);
	return db;
}

const who = (id) => ({ [A]: "A", [B]: "B", [OUTSIDER]: "OUTSIDER", [SOLO]: "SOLO" })[id] ?? id;

/** What was sent since the last call, as [recipient, event, …], then clears the log. */
async function sent(db, { full = false } = {}) {
	await asAdmin(db);
	const { rows } = await db.query("SELECT payload FROM public.test_push_log ORDER BY n");
	await db.exec("DELETE FROM public.test_push_log");
	return rows.map(({ payload: p }) =>
		full ? p : [who(p.recipientId), p.event, p.round ?? null, p.winningOption ?? null],
	);
}

/** A decision as the app creates it (useDecisionManagement → createDecision). */
async function create(
	db,
	as,
	{ id, type = "vote", title = "Where to eat?", partner, couple = COUPLE },
) {
	await asUser(db, as);
	await db.query(
		`INSERT INTO public.decisions (id, couple_id, creator_id, partner_id, title, type, status, current_round)
     VALUES ($1, $2, $3, $4, $5, $6, 'pending', 1)`,
		[id, couple, as, partner ?? (as === A ? B : A), title, type],
	);
}

/** Two options, inserted as admin (the options insert is not what we test). */
async function options(db, decisionId, base) {
	await asAdmin(db);
	await db.exec(`INSERT INTO public.decision_options (id, decision_id, title) VALUES
    ('${OPT(base)}','${decisionId}','Tacos'),('${OPT(base + 1)}','${decisionId}','Ramen')`);
}

let passed = 0;
async function test(name, fn) {
	await fn();
	passed++;
	console.log("  ✓", name);
}

console.log(`push notification triggers (${MIGRATIONS[0]} → ${MIGRATIONS.at(-1)})`);

await test("032 and 033 apply to a fresh database, twice, with no pg_net, Vault or pg_cron", async () => {
	assert.ok(MIGRATIONS.includes("032_notification_triggers.sql"));
	assert.ok(MIGRATIONS.includes("033_deadline_reminders.sql"));
	const db = await migratedDb();
	await db.exec(file("032_notification_triggers.sql"));
	await db.exec(file("033_deadline_reminders.sql"));
});

// ---------------------------------------------------------------------------
// new_decision
// ---------------------------------------------------------------------------

await test("new decision: only the partner hears, whoever created it", async () => {
	const db = await fresh();
	await create(db, A, { id: D(1) });
	assert.deepEqual(await sent(db), [["B", "new_decision", null, null]]);
	await create(db, B, { id: D(2), type: "poll" });
	assert.deepEqual(await sent(db), [["A", "new_decision", null, null]]);
});

await test("the payload carries the decision's id and title, for the deep link and the copy", async () => {
	const db = await fresh();
	await create(db, A, { id: D(1), title: "Friday dinner" });
	assert.deepEqual(await sent(db, { full: true }), [
		{
			recipientId: B,
			event: "new_decision",
			decisionId: D(1),
			decisionTitle: "Friday dinner",
			round: null,
			winningOption: null,
		},
	]);
});

await test("drafts never notify; publishing one is a new decision", async () => {
	const db = await fresh();
	await asUser(db, A);
	await db.exec(`INSERT INTO public.decision_drafts (data) VALUES ('{"title":"Secret trip"}')`);
	await db.exec(`UPDATE public.decision_drafts SET data='{"title":"Secret trip!"}'`);
	await db.exec(`DELETE FROM public.decision_drafts`);
	assert.deepEqual(await sent(db), []);
	await create(db, A, { id: D(1), title: "Secret trip!" });
	assert.deepEqual(await sent(db), [["B", "new_decision", null, null]]);
});

await test("the recipient comes from the couple, never from partner_id", async () => {
	const db = await fresh();
	// A spoofs partner_id to someone outside the couple: the outsider hears nothing.
	await create(db, A, { id: D(1), partner: OUTSIDER });
	assert.deepEqual(await sent(db), [["B", "new_decision", null, null]]);
});

await test("rewriting creator_id to a stranger pushes nothing to anyone", async () => {
	const db = await fresh();
	await create(db, A, { id: D(1), type: "poll" });
	await sent(db);
	// The decisions UPDATE policy lets a member rewrite creator_id.
	await asUser(db, A);
	await db.exec(
		`UPDATE public.decisions SET creator_id='${OUTSIDER}', title='SPAM' WHERE id='${D(1)}'`,
	);
	await db.exec(`UPDATE public.decisions SET current_round = 2 WHERE id='${D(1)}'`);
	await db.exec(`UPDATE public.decisions SET status='completed' WHERE id='${D(1)}'`);
	assert.deepEqual(await sent(db), []);
	// Nor via the deadline cron.
	await asAdmin(db);
	await db.exec(`INSERT INTO public.decisions
    (id, couple_id, creator_id, partner_id, title, type, status, current_round, deadline, created_at)
    VALUES ('${D(2)}','${COUPLE}','${OUTSIDER}','${A}','SPAM','poll','pending',1,
            now() + interval '5 hours', now() - interval '3 days')`);
	await db.exec("SELECT public.send_deadline_reminders()");
	assert.deepEqual(await sent(db), []);
});

await test("nobody can make a couple row naming a stranger as their partner", async () => {
	const db = await fresh();
	const X = "c0000000-0000-0000-0000-0000000032ff";
	await asUser(db, A);
	await assert.rejects(
		db.exec(
			`INSERT INTO public.couples (id, user1_id, user2_id) VALUES ('${X}','${A}','${OUTSIDER}')`,
		),
	);
	await assert.rejects(
		db.exec(
			`INSERT INTO public.couples (id, user1_id, user2_id) VALUES ('${X}','${OUTSIDER}','${A}')`,
		),
	);
	await assert.rejects(
		db.exec(`INSERT INTO public.couples (id, user1_id) VALUES ('${X}','${OUTSIDER}')`),
	);
	// The app's own shape (app/setup-partner.tsx) still works.
	await asUser(db, SOLO);
	await db.exec(
		`INSERT INTO public.couples (id, user1_id, pending_partner_email) VALUES ('${X}','${SOLO}','p@x.com')`,
	);
});

await test("a couple row alone is not membership: the stranger's own profile must agree", async () => {
	const db = await fresh();
	// Even a couple row that names OUTSIDER (as the old policy allowed)…
	const X = "c0000000-0000-0000-0000-0000000032ee";
	await asAdmin(db);
	await db.exec(
		`INSERT INTO public.couples (id, user1_id, user2_id) VALUES ('${X}','${SOLO}','${OUTSIDER}')`,
	);
	await db.exec(`UPDATE public.profiles SET couple_id='${X}' WHERE id='${SOLO}'`);
	// …does not reach them: OUTSIDER's profile is in their own couple.
	await create(db, SOLO, { id: D(1), partner: OUTSIDER, couple: X, title: "SPAM" });
	assert.deepEqual(await sent(db), []);
});

await test("the winner named is always an option of this decision", async () => {
	const db = await fresh();
	await create(db, A, { id: D(1) });
	await create(db, A, { id: D(2) });
	await options(db, D(2), 1);
	await sent(db);
	await asUser(db, B);
	await db.exec(
		`UPDATE public.decisions SET status='completed', final_decision='${OPT(1)}' WHERE id='${D(1)}'`,
	);
	assert.deepEqual(await sent(db), [
		["A", "decision_completed", 1, null],
		["B", "decision_completed", 1, null],
	]);
});

await test("no partner yet (partner_id = creator): nobody is notified", async () => {
	const db = await fresh();
	await create(db, SOLO, { id: D(1), partner: SOLO, couple: SOLO_COUPLE });
	assert.deepEqual(await sent(db), []);
});

await test("a partner who turned new_decision off, or has no device, is not sent anything", async () => {
	const db = await fresh();
	await asUser(db, B);
	await db.exec(`UPDATE public.profiles
    SET notification_preferences = notification_preferences || '{"new_decision": false}' WHERE id='${B}'`);
	await create(db, A, { id: D(1) });
	assert.deepEqual(await sent(db), []);
	// …the other events still reach them.
	await options(db, D(1), 1);
	await asUser(db, B);
	await db.exec(
		`UPDATE public.decisions SET status='completed', final_decision='${OPT(1)}' WHERE id='${D(1)}'`,
	);
	assert.deepEqual(await sent(db), [
		["A", "decision_completed", 1, "Tacos"],
		["B", "decision_completed", 1, "Tacos"],
	]);
	// No device: A signs out everywhere, B creates.
	await asUser(db, A);
	await db.exec("DELETE FROM public.push_tokens");
	await create(db, B, { id: D(2) });
	assert.deepEqual(await sent(db), []);
});

// ---------------------------------------------------------------------------
// round_progressed
// ---------------------------------------------------------------------------

await test("poll round 1 → 2: both partners vote again, so both hear", async () => {
	const db = await fresh();
	await create(db, A, { id: D(1), type: "poll" });
	await sent(db);
	await asUser(db, B); // the second voter's client calls progressToNextRound
	await db.exec(`UPDATE public.decisions SET current_round = 2 WHERE id='${D(1)}'`);
	assert.deepEqual(await sent(db), [
		["A", "round_progressed", 2, null],
		["B", "round_progressed", 2, null],
	]);
});

await test("poll round 2 → 3: only the partner (non-creator) hears; the creator waits", async () => {
	const db = await fresh();
	await create(db, A, { id: D(1), type: "poll" });
	await create(db, B, { id: D(2), type: "poll" });
	await sent(db);
	await asUser(db, A);
	await db.exec(`UPDATE public.decisions SET current_round = 2 WHERE id IN ('${D(1)}','${D(2)}')`);
	await sent(db);
	await asUser(db, A);
	await db.exec(`UPDATE public.decisions SET current_round = 3 WHERE id='${D(1)}'`);
	assert.deepEqual(await sent(db), [["B", "round_progressed", 3, null]]);
	await asUser(db, B);
	await db.exec(`UPDATE public.decisions SET current_round = 3 WHERE id='${D(2)}'`);
	assert.deepEqual(await sent(db), [["A", "round_progressed", 3, null]]);
});

await test("a round 2 → 3 push never names an option", async () => {
	const db = await fresh();
	await create(db, A, { id: D(1), type: "poll" });
	await options(db, D(1), 1);
	await asUser(db, A);
	await db.exec(`UPDATE public.decisions SET current_round = 2 WHERE id='${D(1)}'`);
	await db.exec(`UPDATE public.decisions SET current_round = 3 WHERE id='${D(1)}'`);
	const payloads = await sent(db, { full: true });
	assert.ok(payloads.length > 0);
	for (const p of payloads) assert.equal(p.winningOption, null);
	assert.ok(!JSON.stringify(payloads).includes("Tacos"));
});

// ---------------------------------------------------------------------------
// decision_completed
// ---------------------------------------------------------------------------

await test("completed: both partners hear, with the winning option", async () => {
	const db = await fresh();
	await create(db, A, { id: D(1) });
	await options(db, D(1), 1);
	await sent(db);
	// Vote mode: B's pick completes it (completeDecision in lib/database.ts).
	await asUser(db, B);
	await db.exec(`INSERT INTO public.votes (decision_id, user_id, option_id, round)
    VALUES ('${D(1)}','${B}','${OPT(2)}',1)`);
	assert.deepEqual(await sent(db), [], "a vote alone notifies nobody");
	await asUser(db, B);
	await db.exec(`UPDATE public.decisions
    SET status='completed', decided_by='${B}', decided_at=now(), final_decision='${OPT(2)}'
    WHERE id='${D(1)}'`);
	assert.deepEqual(await sent(db), [
		["A", "decision_completed", 1, "Ramen"],
		["B", "decision_completed", 1, "Ramen"],
	]);
});

await test("completed without a recorded winner still notifies, without one", async () => {
	const db = await fresh();
	await create(db, A, { id: D(1), type: "poll" });
	await sent(db);
	await asUser(db, A);
	await db.exec(`UPDATE public.decisions SET status='completed' WHERE id='${D(1)}'`);
	assert.deepEqual(await sent(db), [
		["A", "decision_completed", 1, null],
		["B", "decision_completed", 1, null],
	]);
});

await test("other updates notify nobody: votes, edits, same round, already completed, archive, delete", async () => {
	const db = await fresh();
	await create(db, A, { id: D(1), type: "poll" });
	await options(db, D(1), 1);
	await sent(db);
	await asUser(db, A);
	await db.exec(
		`INSERT INTO public.votes (decision_id, user_id, option_id, round) VALUES ('${D(1)}','${A}','${OPT(1)}',1)`,
	);
	await db.exec(
		`UPDATE public.decisions SET title='Where to eat tonight?', description='x' WHERE id='${D(1)}'`,
	);
	await db.exec(
		`UPDATE public.decisions SET current_round = 1, status = 'pending' WHERE id='${D(1)}'`,
	);
	assert.deepEqual(await sent(db), []);
	await asUser(db, A);
	await db.exec(
		`UPDATE public.decisions SET status='completed', final_decision='${OPT(1)}' WHERE id='${D(1)}'`,
	);
	await sent(db);
	await asUser(db, A);
	await db.exec(
		`UPDATE public.decisions SET status='completed', decided_at=now() WHERE id='${D(1)}'`,
	);
	await db.exec(`SELECT public.archive_decision('${D(1)}')`);
	assert.deepEqual(await sent(db), []);
	// A deleted decision going back a round (or anything) stays silent.
	await create(db, A, { id: D(2), type: "poll" });
	await sent(db);
	await asUser(db, A);
	await db.exec(`SELECT public.soft_delete_decision('${D(2)}')`);
	await asAdmin(db);
	await db.exec(`UPDATE public.decisions SET current_round = 2 WHERE id='${D(2)}'`);
	assert.deepEqual(await sent(db), []);
});

// ---------------------------------------------------------------------------
// Failure and configuration
// ---------------------------------------------------------------------------

await test("a failing push never rolls back the decision, the vote or the round", async () => {
	const db = await fresh();
	await db.exec(`CREATE OR REPLACE FUNCTION public.push_http_post(p_payload jsonb) RETURNS void AS $$
    BEGIN RAISE EXCEPTION 'edge function on fire'; END; $$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''`);
	await create(db, A, { id: D(1), type: "poll" });
	await options(db, D(1), 1);
	await asUser(db, B);
	await db.exec(`UPDATE public.decisions SET current_round = 2 WHERE id='${D(1)}'`);
	await db.exec(
		`UPDATE public.decisions SET status='completed', final_decision='${OPT(1)}' WHERE id='${D(1)}'`,
	);
	await asAdmin(db);
	const { rows } = await db.query(
		`SELECT current_round, status FROM public.decisions WHERE id='${D(1)}'`,
	);
	assert.deepEqual(rows, [{ current_round: 2, status: "completed" }]);
});

await test("not configured (no pg_net, no Vault): the real transport is a quiet no-op", async () => {
	const db = await fresh();
	await db.exec(file("032_notification_triggers.sql")); // the real push_http_post back
	await create(db, A, { id: D(1) });
	await asAdmin(db);
	assert.equal((await db.query(`SELECT 1 FROM public.decisions WHERE id='${D(1)}'`)).rows.length, 1);
	// The deadline cron leaves reminders un-sent until push is set up.
	await db.exec(`INSERT INTO public.decisions
    (id, couple_id, creator_id, partner_id, title, type, status, current_round, deadline, created_at)
    VALUES ('${D(2)}','${COUPLE}','${A}','${B}','Due','vote','pending',1,
            now() + interval '5 hours', now() - interval '3 days')`);
	assert.equal((await db.query("SELECT public.send_deadline_reminders() AS n")).rows[0].n, 0);
	assert.equal(
		(await db.query(`SELECT deadline_reminder_sent AS s FROM public.decisions WHERE id='${D(2)}'`))
			.rows[0].s,
		false,
	);
});

await test("configured: one pg_net POST to the Vault URL, with the Vault secret in x-push-secret", async () => {
	const db = await fresh();
	// Stand-ins for Supabase's pg_net and Vault.
	await db.exec(`
    CREATE SCHEMA net;
    CREATE TABLE net.test_requests (url text, body jsonb, headers jsonb, timeout_milliseconds int);
    CREATE FUNCTION net.http_post(url text, body jsonb DEFAULT '{}', params jsonb DEFAULT '{}',
      headers jsonb DEFAULT '{}', timeout_milliseconds int DEFAULT 5000) RETURNS bigint AS $$
      INSERT INTO net.test_requests VALUES (url, body, headers, timeout_milliseconds) RETURNING 1::bigint;
    $$ LANGUAGE sql;
    CREATE SCHEMA vault;
    CREATE TABLE vault.decrypted_secrets (name text, decrypted_secret text);
  `);
	await db.exec(file("032_notification_triggers.sql"));
	const requests = async () => {
		await asAdmin(db);
		return (await db.query("SELECT * FROM net.test_requests")).rows;
	};

	// Only the URL so far: still nothing.
	await db.exec(`INSERT INTO vault.decrypted_secrets VALUES
    ('push_function_url', ' https://ref.supabase.co/functions/v1/send-push-notification ')`);
	await create(db, A, { id: D(1) });
	assert.deepEqual(await requests(), []);
	const configured = async () => (await db.query("SELECT public.push_configured() AS c")).rows[0].c;
	assert.equal(await configured(), false);

	await db.exec(`INSERT INTO vault.decrypted_secrets VALUES ('push_webhook_secret', 'shh')`);
	assert.equal(await configured(), true);
	await create(db, A, { id: D(2) });
	const reqs = await requests();
	assert.equal(reqs.length, 1);
	assert.equal(reqs[0].url, "https://ref.supabase.co/functions/v1/send-push-notification");
	assert.deepEqual(reqs[0].headers, { "Content-Type": "application/json", "x-push-secret": "shh" });
	assert.equal(reqs[0].body.recipientId, B);
	assert.equal(reqs[0].body.event, "new_decision");
	assert.equal(reqs[0].body.decisionId, D(2));
});

await test("the app cannot call the push functions directly", async () => {
	const db = await fresh();
	await db.exec(file("032_notification_triggers.sql"));
	await db.exec(file("033_deadline_reminders.sql"));
	await asUser(db, A);
	for (const call of [
		`SELECT public.push_http_post('{}')`,
		`SELECT public.notify_push('${B}', 'new_decision', '${D(1)}', 'Spam')`,
		`SELECT public.decision_partner('${COUPLE}', '${A}')`,
		`SELECT public.in_couple('${COUPLE}', '${A}')`,
		`SELECT public.push_configured()`,
		`SELECT public.send_deadline_reminders()`,
		`SELECT public.push_check_receipts()`,
	]) {
		await assert.rejects(db.query(call), (e) => e.code === "42501", call);
	}
});

// ---------------------------------------------------------------------------
// deadline_approaching (033)
// ---------------------------------------------------------------------------

/** A decision made `age` ago, due in `due`, in a given round, inserted as admin. */
async function due(
	db,
	n,
	{ type = "vote", round = 1, creator = A, dueIn = "5 hours", age = "3 days", status = "pending" },
) {
	await asAdmin(db);
	await db.exec(`INSERT INTO public.decisions
    (id, couple_id, creator_id, partner_id, title, type, status, current_round, deadline, created_at)
    VALUES ('${D(n)}','${COUPLE}','${creator}','${creator === A ? B : A}','Decision ${n}','${type}','${status}',${round},
            now() + interval '${dueIn}', now() - interval '${age}')`);
	await options(db, D(n), n * 2);
}
async function vote(db, n, user, round) {
	await asAdmin(db);
	await db.exec(`INSERT INTO public.votes (decision_id, user_id, option_id, round)
    VALUES ('${D(n)}','${user}','${OPT(n * 2)}',${round})`);
}
async function remind(db) {
	await asAdmin(db);
	await db.exec("DELETE FROM public.test_push_log");
	const { rows } = await db.query("SELECT public.send_deadline_reminders() AS n");
	const got = (await sent(db, { full: true })).map((p) => [
		p.decisionTitle,
		who(p.recipientId),
		p.event,
	]);
	return { count: rows[0].n, got: got.sort() };
}

await test("deadline: only the people who still have to vote, once per decision", async () => {
	const db = await fresh();
	await due(db, 1, { type: "vote" }); // vote: partner B only
	await due(db, 2, { type: "poll" }); // round 1, nobody voted: both
	await due(db, 3, { type: "poll" }); // round 1, A voted: B
	await vote(db, 3, A, 1);
	await due(db, 4, { type: "poll", round: 2 }); // round 2, B voted: A
	await vote(db, 4, B, 2);
	await due(db, 5, { type: "poll", round: 3 }); // round 3, creator A: B only
	await due(db, 6, { type: "poll", round: 3, creator: B }); // round 3, creator B: A only
	await due(db, 7, { type: "poll", round: 3 }); // round 3, B already voted: nobody
	await vote(db, 7, B, 3);
	await due(db, 8, { type: "poll" }); // both voted round 1 (progression pending): nobody
	await vote(db, 8, A, 1);
	await vote(db, 8, B, 1);

	const first = await remind(db);
	assert.deepEqual(first.got, [
		["Decision 1", "B", "deadline_approaching"],
		["Decision 2", "A", "deadline_approaching"],
		["Decision 2", "B", "deadline_approaching"],
		["Decision 3", "B", "deadline_approaching"],
		["Decision 4", "A", "deadline_approaching"],
		["Decision 5", "B", "deadline_approaching"],
		["Decision 6", "A", "deadline_approaching"],
	]);
	assert.equal(first.count, 7);

	// The next pass, 15 minutes later: nothing new.
	assert.deepEqual((await remind(db)).got, []);
	await asAdmin(db);
	const flagged = await db.query(
		`SELECT count(*)::int AS n FROM public.decisions WHERE deadline_reminder_sent`,
	);
	assert.equal(flagged.rows[0].n, 8);
});

await test("deadline: not yet within 24h, already past, closed, or made with less than a day to go", async () => {
	const db = await fresh();
	await due(db, 1, { dueIn: "30 hours" });
	await due(db, 2, { dueIn: "-1 hour" });
	await due(db, 3, { status: "completed" });
	await due(db, 4, { age: "2 hours" }); // made 2h ago, due in 5h: new_decision covered it
	await due(db, 5, {});
	await asAdmin(db);
	await db.exec(`UPDATE public.decisions SET archived_at = now() WHERE id='${D(5)}'`);
	await due(db, 6, {});
	await db.exec(`UPDATE public.decisions SET deleted_at = now() WHERE id='${D(6)}'`);
	await due(db, 7, { dueIn: "23 hours 50 minutes", age: "1 day 1 hour" }); // just inside both lines
	assert.deepEqual((await remind(db)).got, [["Decision 7", "B", "deadline_approaching"]]);
});

await test("deadline: moving the deadline re-arms the reminder", async () => {
	const db = await fresh();
	await due(db, 1, {});
	assert.equal((await remind(db)).got.length, 1);
	// A pushes it out a week, then it comes due again.
	await asUser(db, A);
	await db.exec(
		`UPDATE public.decisions SET deadline = now() + interval '7 days' WHERE id='${D(1)}'`,
	);
	await asAdmin(db);
	assert.equal(
		(await db.query(`SELECT deadline_reminder_sent AS s FROM public.decisions WHERE id='${D(1)}'`))
			.rows[0].s,
		false,
	);
	assert.deepEqual((await remind(db)).got, []);
	await db.exec(
		`UPDATE public.decisions SET deadline = now() + interval '3 hours' WHERE id='${D(1)}'`,
	);
	assert.equal((await remind(db)).got.length, 1);
	// Touching other columns does not re-arm it.
	await db.exec(`UPDATE public.decisions SET title='Renamed' WHERE id='${D(1)}'`);
	assert.deepEqual((await remind(db)).got, []);
});

await test("deadline: an opted-out person is skipped, and the decision still counts as reminded", async () => {
	const db = await fresh();
	await asAdmin(db);
	await db.exec(`UPDATE public.profiles
    SET notification_preferences = '{"deadline_approaching": false}' WHERE id='${B}'`);
	await due(db, 1, { type: "poll" });
	assert.deepEqual((await remind(db)).got, [["Decision 1", "A", "deadline_approaching"]]);
	await asAdmin(db);
	await db.exec(`UPDATE public.profiles SET notification_preferences = '{}' WHERE id='${B}'`);
	assert.deepEqual((await remind(db)).got, []);
});

await test("deadline: a failing push leaves the decision un-reminded, for the next pass", async () => {
	const db = await fresh();
	await due(db, 1, {});
	await db.exec(`CREATE OR REPLACE FUNCTION public.push_http_post(p_payload jsonb) RETURNS void AS $$
    BEGIN RAISE EXCEPTION 'down'; END; $$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''`);
	await asAdmin(db);
	assert.equal((await db.query("SELECT public.send_deadline_reminders() AS n")).rows[0].n, 0);
	assert.equal(
		(await db.query(`SELECT deadline_reminder_sent AS s FROM public.decisions WHERE id='${D(1)}'`))
			.rows[0].s,
		false,
	);
	await db.exec(STUB);
	assert.equal((await remind(db)).got.length, 1);
});

// ---------------------------------------------------------------------------
// Receipt sweep and scheduling
// ---------------------------------------------------------------------------

await test("receipt sweep: calls the function only when a ticket is old enough", async () => {
	const db = await fresh();
	await asAdmin(db);
	assert.equal((await db.query("SELECT public.push_check_receipts() AS c")).rows[0].c, false);
	await db.exec(
		`INSERT INTO public.push_tickets (ticket_id, expo_token) VALUES ('t-new','ExponentPushToken[a]')`,
	);
	assert.equal((await db.query("SELECT public.push_check_receipts() AS c")).rows[0].c, false);
	await db.exec(`INSERT INTO public.push_tickets (ticket_id, expo_token, created_at)
    VALUES ('t-old','ExponentPushToken[a]', now() - interval '20 minutes')`);
	assert.equal((await db.query("SELECT public.push_check_receipts() AS c")).rows[0].c, true);
	assert.deepEqual(await sent(db, { full: true }), [{ action: "check_receipts" }]);
});

await test("with pg_cron present, 033 schedules both jobs by name", async () => {
	const db = await fresh();
	await db.exec(`
    CREATE SCHEMA cron;
    CREATE TABLE cron.test_jobs (jobname text PRIMARY KEY, schedule text, command text);
    CREATE FUNCTION cron.schedule(job_name text, schedule text, command text) RETURNS bigint AS $$
      INSERT INTO cron.test_jobs VALUES (job_name, schedule, command)
      ON CONFLICT (jobname) DO UPDATE SET schedule = EXCLUDED.schedule, command = EXCLUDED.command
      RETURNING 1::bigint;
    $$ LANGUAGE sql;
  `);
	await db.exec(file("033_deadline_reminders.sql"));
	await db.exec(file("033_deadline_reminders.sql"));
	assert.deepEqual((await db.query("SELECT * FROM cron.test_jobs ORDER BY jobname")).rows, [
		{
			jobname: "duo-deadline-reminders",
			schedule: "*/15 * * * *",
			command: "SELECT public.send_deadline_reminders()",
		},
		{
			jobname: "duo-push-receipts",
			schedule: "7,22,37,52 * * * *",
			command: "SELECT public.push_check_receipts()",
		},
	]);
});

console.log(`\n${passed} passed`);
