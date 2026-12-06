// Migrations 029 (push tokens) and 030 (notification preferences) on the real
// schema: every migration applied to PGlite (all-migrations.mjs), then the
// app's reads and writes run through RLS as the signed-in user.
// `npm run test:sql`.
import assert from "node:assert/strict";
import fs from "node:fs";

import { MIGRATIONS, asAdmin, asUser, migratedDb } from "./all-migrations.mjs";

const A = "00000000-0000-0000-0000-0000000029a1";
const B = "00000000-0000-0000-0000-0000000029b2";
const OUTSIDER = "00000000-0000-0000-0000-0000000029c3";
const COUPLE = "c0000000-0000-0000-0000-000000000029";
const A_TOKEN = "ExponentPushToken[aaaaaaaaaaaaaaaaaaaaaa]";
const SHARED_PHONE = "ExponentPushToken[shared-phone_0123456789]";

const ALL_ON = {
	new_decision: true,
	round_progressed: true,
	decision_completed: true,
	deadline_approaching: true,
};

const rows = async (db, q, params) => (await db.query(q, params)).rows;
const n = async (db, q) => Number((await db.query(q)).rows[0].n);
const register = (db, token, label = null) =>
	db
		.query("SELECT public.register_push_token($1, $2) AS id", [token, label])
		.then((r) => r.rows[0].id);

async function rejects(promise, code) {
	await assert.rejects(promise, (e) => {
		if (code) assert.equal(e.code, code, `expected ${code}, got ${e.code}: ${e.message}`);
		return true;
	});
}

async function fresh() {
	const db = await migratedDb();
	await db.exec(`
    INSERT INTO auth.users (id, email) VALUES ('${A}','a@x.com'),('${B}','b@x.com'),('${OUTSIDER}','c@x.com');
    INSERT INTO public.couples (id, user1_id, user2_id) VALUES ('${COUPLE}','${A}','${B}');
    UPDATE public.profiles SET couple_id='${COUPLE}', display_name = split_part(email, '@', 1)
      WHERE id IN ('${A}','${B}');
    INSERT INTO public.push_tokens (user_id, expo_token, device_label) VALUES ('${A}','${A_TOKEN}','A''s iPhone');
  `);
	return db;
}

let passed = 0;
async function test(name, fn) {
	await fn();
	passed++;
	console.log("  ✓", name);
}

console.log(`push tokens + notification preferences (${MIGRATIONS[0]} → ${MIGRATIONS.at(-1)})`);

await test("029 and 030 apply to a fresh database and can run twice", async () => {
	assert.ok(MIGRATIONS.includes("029_push_tokens.sql"));
	assert.ok(MIGRATIONS.includes("030_notification_preferences.sql"));
	const db = await migratedDb();
	for (const f of ["029_push_tokens.sql", "030_notification_preferences.sql"]) {
		await db.exec(fs.readFileSync(new URL(`../migrations/${f}`, import.meta.url), "utf8"));
	}
});

// ---------------------------------------------------------------------------
// push_tokens RLS
// ---------------------------------------------------------------------------

await test("the owner sees their token; the partner, an outsider and a signed-out caller do not", async () => {
	const db = await fresh();
	const q = "SELECT user_id, expo_token FROM public.push_tokens";
	await asUser(db, A);
	assert.deepEqual(await rows(db, q), [{ user_id: A, expo_token: A_TOKEN }]);
	await asUser(db, B);
	assert.deepEqual(await rows(db, q), []);
	await asUser(db, OUTSIDER);
	assert.deepEqual(await rows(db, q), []);
	await asUser(db, null);
	await assert.rejects(db.query(q));
});

await test("a plain insert saves under the caller; nobody can insert as someone else", async () => {
	const db = await fresh();
	await asUser(db, B);
	await db.exec(`INSERT INTO public.push_tokens (expo_token) VALUES ('ExponentPushToken[bbbb]')`);
	assert.deepEqual(await rows(db, "SELECT user_id, platform FROM public.push_tokens"), [
		{ user_id: B, platform: "ios" },
	]);
	await rejects(
		db.exec(
			`INSERT INTO public.push_tokens (user_id, expo_token) VALUES ('${A}','ExponentPushToken[spoof]')`,
		),
	);
});

await test("platform must be ios", async () => {
	const db = await fresh();
	await asUser(db, B);
	await rejects(
		db.exec(
			`INSERT INTO public.push_tokens (expo_token, platform) VALUES ('ExponentPushToken[droid]','android')`,
		),
	);
});

await test("the partner can neither change nor delete the owner's token, nor take it with an update", async () => {
	const db = await fresh();
	await asUser(db, B);
	await db.exec(`UPDATE public.push_tokens SET device_label='hacked', user_id='${B}'`);
	await db.exec(`DELETE FROM public.push_tokens`);
	await asAdmin(db);
	assert.deepEqual(await rows(db, "SELECT user_id, device_label FROM public.push_tokens"), [
		{ user_id: A, device_label: "A's iPhone" },
	]);
	// …and the owner cannot give theirs away either.
	await asUser(db, A);
	await rejects(db.exec(`UPDATE public.push_tokens SET user_id='${B}'`));
});

await test("the owner can delete their own token (sign-out)", async () => {
	const db = await fresh();
	await asUser(db, A);
	await db.exec(`DELETE FROM public.push_tokens WHERE expo_token='${A_TOKEN}'`);
	await asAdmin(db);
	assert.equal(await n(db, "SELECT count(*)::int AS n FROM public.push_tokens"), 0);
});

await test("deleting an account deletes its tokens", async () => {
	const db = await fresh();
	await asUser(db, A);
	await db.exec("SELECT public.delete_my_account()");
	await asAdmin(db);
	assert.equal(await n(db, "SELECT count(*)::int AS n FROM public.push_tokens"), 0);
});

// ---------------------------------------------------------------------------
// register_push_token
// ---------------------------------------------------------------------------

await test("register inserts a new token for the caller and returns its id", async () => {
	const db = await fresh();
	await asUser(db, B);
	const id = await register(db, "ExponentPushToken[bbbbbbbbbbbb]", "B's iPhone");
	assert.match(id, /^[0-9a-f-]{36}$/);
	assert.deepEqual(
		await rows(db, "SELECT id, user_id, platform, device_label FROM public.push_tokens"),
		[{ id, user_id: B, platform: "ios", device_label: "B's iPhone" }],
	);
});

await test("registering the same token again keeps one row and bumps last_seen_at", async () => {
	const db = await fresh();
	await asAdmin(db);
	await db.exec(`UPDATE public.push_tokens SET last_seen_at = now() - interval '3 days'`);
	await asUser(db, A);
	const id1 = (await rows(db, "SELECT id FROM public.push_tokens"))[0].id;
	const id2 = await register(db, A_TOKEN);
	assert.equal(id2, id1);
	const [row] = await rows(
		db,
		"SELECT device_label, last_seen_at > now() - interval '1 minute' AS fresh FROM public.push_tokens",
	);
	// No label sent: the one it had is kept.
	assert.deepEqual(row, { device_label: "A's iPhone", fresh: true });
});

await test("a shared phone: signing in as someone else moves the token to them", async () => {
	const db = await fresh();
	await asUser(db, A);
	await register(db, SHARED_PHONE, "Kitchen iPad");
	// A signs out without the app deleting the row; B signs in on the same phone.
	await asUser(db, B);
	await register(db, SHARED_PHONE);
	await asAdmin(db);
	assert.deepEqual(
		await rows(
			db,
			`SELECT user_id, device_label FROM public.push_tokens WHERE expo_token='${SHARED_PHONE}'`,
		),
		// The new owner does not inherit A's label.
		[{ user_id: B, device_label: null }],
	);
	assert.equal(
		await n(
			db,
			`SELECT count(*)::int AS n FROM public.push_tokens WHERE expo_token='${SHARED_PHONE}'`,
		),
		1,
	);
	// A no longer sees it; B does.
	await asUser(db, A);
	assert.equal(
		(await rows(db, `SELECT 1 FROM public.push_tokens WHERE expo_token='${SHARED_PHONE}'`)).length,
		0,
	);
});

await test("register refuses a signed-out caller, and anything that is not an Expo token", async () => {
	const db = await fresh();
	await asUser(db, null);
	await rejects(register(db, "ExponentPushToken[x]"), "42501");
	await asUser(db, B);
	await rejects(register(db, ""), "22023");
	await rejects(register(db, null), "22023");
	await rejects(register(db, "hello"), "22023");
	await rejects(register(db, "ExponentPushToken[]"), "22023");
	await rejects(register(db, `ExponentPushToken[${"a".repeat(300)}]`), "22023");
	// Both Expo spellings are accepted.
	await register(db, "ExpoPushToken[abc-DEF_123]");
});

await test("register cleans and caps the device label", async () => {
	const db = await fresh();
	await asUser(db, B);
	await register(db, "ExponentPushToken[label]", `  Bob's\nphone${"x".repeat(200)}`);
	const [{ device_label }] = await rows(db, "SELECT device_label FROM public.push_tokens");
	assert.equal(device_label.length, 80);
	assert.ok(device_label.startsWith("Bob's phone"));
});

// ---------------------------------------------------------------------------
// notification preferences
// ---------------------------------------------------------------------------

await test("every profile, existing or new, starts with all four events on and no prompt seen", async () => {
	// A profile that existed before 030 ran…
	const db = await migratedDb({ upTo: "029_push_tokens.sql" });
	await db.exec(`INSERT INTO auth.users (id, email) VALUES ('${A}','a@x.com')`);
	await db.exec(
		fs.readFileSync(
			new URL("../migrations/030_notification_preferences.sql", import.meta.url),
			"utf8",
		),
	);
	// …and one made after.
	await db.exec(`INSERT INTO auth.users (id, email) VALUES ('${B}','b@x.com')`);
	assert.deepEqual(
		await rows(
			db,
			`SELECT id, notification_preferences AS p, notification_prompt_seen_at AS seen
       FROM public.profiles WHERE id IN ('${A}','${B}') ORDER BY id`,
		),
		[
			{ id: A, p: ALL_ON, seen: null },
			{ id: B, p: ALL_ON, seen: null },
		],
	);
});

await test("a person can turn one event off, and stamp the prompt, on their own profile", async () => {
	const db = await fresh();
	await asUser(db, A);
	await db.exec(`UPDATE public.profiles
    SET notification_preferences = notification_preferences || '{"round_progressed": false}',
        notification_prompt_seen_at = now()
    WHERE id = '${A}'`);
	const [row] = await rows(
		db,
		`SELECT notification_preferences AS p, notification_prompt_seen_at IS NOT NULL AS seen
     FROM public.profiles WHERE id='${A}'`,
	);
	assert.deepEqual(row, { p: { ...ALL_ON, round_progressed: false }, seen: true });
});

await test("nobody can change their partner's preferences (or anything else on their profile)", async () => {
	const db = await fresh();
	await asUser(db, B);
	// B can see A's profile (couple read policy)…
	assert.equal((await rows(db, `SELECT id FROM public.profiles WHERE id='${A}'`)).length, 1);
	// …but an update to it touches nothing.
	await db.exec(`UPDATE public.profiles
    SET notification_preferences = '{"new_decision": false}', display_name = 'hacked'
    WHERE id = '${A}'`);
	await asUser(db, OUTSIDER);
	await db.exec(`UPDATE public.profiles SET notification_preferences = '{}' WHERE id = '${A}'`);
	await asAdmin(db);
	assert.deepEqual(
		await rows(
			db,
			`SELECT notification_preferences AS p, display_name FROM public.profiles WHERE id='${A}'`,
		),
		[{ p: ALL_ON, display_name: "a" }],
	);
	// Nor can B move their own row onto A's id.
	await asUser(db, B);
	await rejects(db.exec(`UPDATE public.profiles SET id = '${A}' WHERE id = '${B}'`));
});

await test("the app's own-profile writes still work without the dropped policy", async () => {
	const db = await fresh();
	await asUser(db, B);
	// app/setup-partner.tsx and context/supabase-provider.tsx
	await db.exec(`INSERT INTO public.profiles (id, email, display_name) VALUES ('${B}','b@x.com','Bea')
    ON CONFLICT (id) DO UPDATE SET display_name = EXCLUDED.display_name`);
	await db.exec(`UPDATE public.profiles SET couple_id = '${COUPLE}' WHERE id = '${B}'`);
	assert.equal(
		(await rows(db, `SELECT display_name FROM public.profiles WHERE id='${B}'`))[0].display_name,
		"Bea",
	);
});

await test("preferences must be a JSON object", async () => {
	const db = await fresh();
	await asUser(db, A);
	await rejects(
		db.exec(`UPDATE public.profiles SET notification_preferences = '[]' WHERE id='${A}'`),
	);
	await rejects(
		db.exec(`UPDATE public.profiles SET notification_preferences = 'true' WHERE id='${A}'`),
	);
});

await test("notification_wanted: only an explicit false turns an event off; missing keys are on", async () => {
	const db = await fresh();
	const wanted = async (prefs, event) =>
		(
			await rows(db, "SELECT public.notification_wanted($1::jsonb, $2) AS w", [
				prefs === null ? null : JSON.stringify(prefs),
				event,
			])
		)[0].w;
	assert.equal(await wanted(ALL_ON, "new_decision"), true);
	assert.equal(await wanted({ ...ALL_ON, new_decision: false }, "new_decision"), false);
	assert.equal(await wanted({ ...ALL_ON, new_decision: false }, "round_progressed"), true);
	assert.equal(await wanted({}, "deadline_approaching"), true);
	assert.equal(await wanted(null, "deadline_approaching"), true);
	assert.equal(await wanted({ new_decision: "false" }, "new_decision"), true);
	assert.equal(await wanted({ new_decision: null }, "new_decision"), true);
});

// ---------------------------------------------------------------------------
// push_tickets (031): server-only
// ---------------------------------------------------------------------------

await test("031 applies twice; the app can neither read nor write push tickets", async () => {
	const db = await fresh();
	await db.exec(
		fs.readFileSync(new URL("../migrations/031_push_tickets.sql", import.meta.url), "utf8"),
	);
	await db.exec(
		`INSERT INTO public.push_tickets (ticket_id, expo_token) VALUES ('t-1','${A_TOKEN}')`,
	);
	await asUser(db, A);
	assert.deepEqual(await rows(db, "SELECT * FROM public.push_tickets"), []);
	await rejects(
		db.exec(`INSERT INTO public.push_tickets (ticket_id, expo_token) VALUES ('t-2','${A_TOKEN}')`),
	);
});

await test("a token's tickets go with it (sign-out, dead token, account deletion)", async () => {
	const db = await fresh();
	await db.exec(
		`INSERT INTO public.push_tickets (ticket_id, expo_token) VALUES ('t-1','${A_TOKEN}')`,
	);
	await asUser(db, A);
	await db.exec(`DELETE FROM public.push_tokens WHERE expo_token='${A_TOKEN}'`);
	await asAdmin(db);
	assert.equal(await n(db, "SELECT count(*)::int AS n FROM public.push_tickets"), 0);
});

console.log(`\n${passed} passed`);
