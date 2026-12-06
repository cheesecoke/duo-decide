// Migration 028 (decision drafts) on the real schema: every migration applied
// to PGlite (all-migrations.mjs), then the queue's draft reads and writes run
// through RLS as the signed-in user. The one rule under test: a draft belongs
// to its author, and their partner can never see or touch it.
// `npm run test:sql`.
import assert from "node:assert/strict";
import fs from "node:fs";

import { MIGRATIONS, asAdmin, asUser, migratedDb } from "./all-migrations.mjs";

const A = "00000000-0000-0000-0000-0000000000a1";
const B = "00000000-0000-0000-0000-0000000000b2";
const OUTSIDER = "00000000-0000-0000-0000-0000000000c3";
const COUPLE = "c0000000-0000-0000-0000-000000000028";
const A_DRAFT = "d0000000-0000-0000-0000-0000000000a1";

/** The queue's read (lib/decision-drafts.ts getMyDrafts) — no user filter, RLS alone. */
const DRAFTS = `SELECT id, user_id, data->>'title' AS title FROM public.decision_drafts ORDER BY updated_at DESC`;

const rows = async (db, q) => (await db.query(q)).rows;
const n = async (db, q) => Number((await db.query(q)).rows[0].n);

async function fresh() {
	const db = await migratedDb();
	await db.exec(`
    INSERT INTO auth.users (id, email) VALUES ('${A}','a@x.com'),('${B}','b@x.com'),('${OUTSIDER}','c@x.com');
    INSERT INTO public.couples (id, user1_id, user2_id) VALUES ('${COUPLE}','${A}','${B}');
    UPDATE public.profiles SET couple_id='${COUPLE}' WHERE id IN ('${A}','${B}');
    INSERT INTO public.decision_drafts (id, user_id, data) VALUES
      ('${A_DRAFT}','${A}','{"title":"Anniversary trip","decisionType":"poll"}');
  `);
	return db;
}

let passed = 0;
async function test(name, fn) {
	await fn();
	passed++;
	console.log("  ✓", name);
}

console.log(`decision drafts (${MIGRATIONS[0]} → ${MIGRATIONS.at(-1)})`);

await test("028 applies to a fresh database, can run twice, and stays out of realtime", async () => {
	assert.ok(MIGRATIONS.includes("028_decision_drafts.sql"));
	const db = await migratedDb();
	await db.exec(
		fs.readFileSync(new URL("../migrations/028_decision_drafts.sql", import.meta.url), "utf8"),
	);
	assert.equal(
		await n(
			db,
			"SELECT count(*)::int AS n FROM pg_publication_tables WHERE pubname='supabase_realtime' AND tablename='decision_drafts'",
		),
		0,
	);
});

await test("the author sees their draft; the partner, an outsider and a signed-out caller do not", async () => {
	const db = await fresh();
	await asUser(db, A);
	assert.deepEqual(await rows(db, DRAFTS), [{ id: A_DRAFT, user_id: A, title: "Anniversary trip" }]);
	await asUser(db, B);
	assert.deepEqual(await rows(db, DRAFTS), []);
	await asUser(db, OUTSIDER);
	assert.deepEqual(await rows(db, DRAFTS), []);
	await asUser(db, null);
	await assert.rejects(db.query(DRAFTS));
});

await test("a draft saves under the signed-in author by default, and can be updated", async () => {
	const db = await fresh();
	await asUser(db, B);
	await db.exec(`INSERT INTO public.decision_drafts (data) VALUES ('{"title":"Dinner"}')`);
	assert.deepEqual(
		(await rows(db, DRAFTS)).map((r) => [r.user_id, r.title]),
		[[B, "Dinner"]],
	);
	await db.exec(`UPDATE public.decision_drafts SET data='{"title":"Dinner Friday"}'`);
	assert.equal((await rows(db, DRAFTS))[0].title, "Dinner Friday");
	// A's draft was never in reach of B's unfiltered update.
	await asAdmin(db);
	assert.equal(
		(
			await rows(db, `SELECT data->>'title' AS t FROM public.decision_drafts WHERE id='${A_DRAFT}'`)
		)[0].t,
		"Anniversary trip",
	);
});

await test("nobody can write a draft as someone else, or hand theirs over", async () => {
	const db = await fresh();
	await asUser(db, B);
	await assert.rejects(
		db.exec(`INSERT INTO public.decision_drafts (user_id, data) VALUES ('${A}','{"title":"Spoof"}')`),
	);
	await asUser(db, A);
	await assert.rejects(
		db.exec(`UPDATE public.decision_drafts SET user_id='${B}' WHERE id='${A_DRAFT}'`),
	);
});

await test("the partner can neither change nor delete the author's draft", async () => {
	const db = await fresh();
	await asUser(db, B);
	await db.exec(`UPDATE public.decision_drafts SET data='{"title":"Hacked"}' WHERE id='${A_DRAFT}'`);
	await db.exec(`DELETE FROM public.decision_drafts WHERE id='${A_DRAFT}'`);
	await asAdmin(db);
	assert.deepEqual(await rows(db, DRAFTS), [{ id: A_DRAFT, user_id: A, title: "Anniversary trip" }]);
});

await test("the author can discard their own draft (a hard delete)", async () => {
	const db = await fresh();
	await asUser(db, A);
	await db.exec(`DELETE FROM public.decision_drafts WHERE id='${A_DRAFT}'`);
	await asAdmin(db);
	assert.equal(await n(db, "SELECT count(*)::int AS n FROM public.decision_drafts"), 0);
});

await test("a draft must be a JSON object", async () => {
	const db = await fresh();
	await asUser(db, A);
	await assert.rejects(
		db.exec(`INSERT INTO public.decision_drafts (data) VALUES ('"just a string"')`),
	);
	await assert.rejects(db.exec(`INSERT INTO public.decision_drafts (data) VALUES ('[1,2]')`));
});

await test("deleting the author's account deletes their drafts; the partner's stay", async () => {
	const db = await fresh();
	await asAdmin(db);
	await db.exec(
		`INSERT INTO public.decision_drafts (user_id, data) VALUES ('${B}','{"title":"B keeps this"}')`,
	);
	await asUser(db, A);
	await db.exec("SELECT public.delete_my_account()");
	await asAdmin(db);
	assert.deepEqual(
		(await rows(db, DRAFTS)).map((r) => [r.user_id, r.title]),
		[[B, "B keeps this"]],
	);
});

console.log(`\n${passed} passed`);
