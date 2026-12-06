import {
	EXPO_SEND_BATCH,
	buildExpoMessages,
	chunk,
	cleanText,
	composeMessage,
	isPushEvent,
	parsePushJob,
	readReceipts,
	readTickets,
	secretMatches,
	wantsEvent,
	type PushJob,
} from "../push";

const RECIPIENT = "00000000-0000-0000-0000-0000000000a1";
const DECISION = "d0000000-0000-0000-0000-000000000001";

const job = (over: Partial<PushJob> = {}): PushJob => ({
	recipientId: RECIPIENT,
	decisionId: DECISION,
	event: "new_decision",
	decisionTitle: "Where to eat?",
	round: null,
	winningOption: null,
	...over,
});

describe("isPushEvent", () => {
	it("knows the four events and nothing else", () => {
		expect(isPushEvent("new_decision")).toBe(true);
		expect(isPushEvent("round_progressed")).toBe(true);
		expect(isPushEvent("decision_completed")).toBe(true);
		expect(isPushEvent("deadline_approaching")).toBe(true);
		expect(isPushEvent("partner_voted")).toBe(false);
		expect(isPushEvent(undefined)).toBe(false);
	});
});

describe("wantsEvent", () => {
	it("is on unless the event is explicitly false", () => {
		expect(wantsEvent({ new_decision: true }, "new_decision")).toBe(true);
		expect(wantsEvent({ new_decision: false }, "new_decision")).toBe(false);
		expect(wantsEvent({ new_decision: false }, "round_progressed")).toBe(true);
	});
	it("treats missing or malformed preferences as on", () => {
		expect(wantsEvent({}, "deadline_approaching")).toBe(true);
		expect(wantsEvent(null, "deadline_approaching")).toBe(true);
		expect(wantsEvent(undefined, "new_decision")).toBe(true);
		expect(wantsEvent([false], "new_decision")).toBe(true);
		expect(wantsEvent({ new_decision: "false" }, "new_decision")).toBe(true);
		expect(wantsEvent({ new_decision: null }, "new_decision")).toBe(true);
	});
});

describe("parsePushJob", () => {
	it("accepts what the database sends", () => {
		expect(
			parsePushJob({
				recipientId: RECIPIENT,
				decisionId: DECISION,
				event: "decision_completed",
				decisionTitle: "Where to eat?",
				round: 1,
				winningOption: "Tacos",
			}),
		).toEqual({ job: job({ event: "decision_completed", round: 1, winningOption: "Tacos" }) });
	});
	it("defaults the optional fields", () => {
		expect(
			parsePushJob({ recipientId: RECIPIENT, decisionId: DECISION, event: "new_decision" }),
		).toEqual({
			job: job({ decisionTitle: "" }),
		});
	});
	it("refuses bad ids and unknown events", () => {
		expect(parsePushJob(null)).toHaveProperty("error");
		expect(parsePushJob("x")).toHaveProperty("error");
		expect(parsePushJob({ ...job(), recipientId: "nope" })).toHaveProperty("error");
		expect(parsePushJob({ ...job(), decisionId: 7 })).toHaveProperty("error");
		expect(parsePushJob({ ...job(), event: "partner_voted" })).toHaveProperty("error");
	});
});

describe("cleanText", () => {
	it("flattens control characters and whitespace", () => {
		expect(cleanText("  Where\n\tto  eat?\u0007 ", 80)).toBe("Where to eat?");
	});
	it("caps with an ellipsis", () => {
		const out = cleanText("a".repeat(200), 80);
		expect(out).toHaveLength(80);
		expect(out.endsWith("…")).toBe(true);
	});
});

describe("composeMessage", () => {
	it("new decision: your turn", () => {
		expect(composeMessage(job())).toEqual({
			title: "Your turn",
			body: "“Where to eat?” is waiting on your pick.",
		});
	});
	it("round 2 and round 3 read differently", () => {
		expect(composeMessage(job({ event: "round_progressed", round: 2 }))).toEqual({
			title: "On to round 2",
			body: "“Where to eat?” is down to two. Pick again.",
		});
		expect(composeMessage(job({ event: "round_progressed", round: 3 }))).toEqual({
			title: "Round 3: your call",
			body: "“Where to eat?” comes down to you.",
		});
	});
	it("completed names the winner when there is one", () => {
		expect(composeMessage(job({ event: "decision_completed", winningOption: "Tacos" }))).toEqual({
			title: "It’s decided",
			body: "“Where to eat?” is settled: Tacos.",
		});
		expect(composeMessage(job({ event: "decision_completed" })).body).toBe(
			"“Where to eat?” is settled.",
		);
	});
	it("deadline approaching", () => {
		expect(composeMessage(job({ event: "deadline_approaching" }))).toEqual({
			title: "Due within a day",
			body: "“Where to eat?” still needs your pick.",
		});
	});
	it("never names an option before the decision is decided", () => {
		// Even if a winningOption arrived on another event, it is not shown.
		for (const event of ["new_decision", "round_progressed", "deadline_approaching"] as const) {
			const { title, body } = composeMessage(job({ event, round: 2, winningOption: "Tacos" }));
			expect(`${title} ${body}`).not.toContain("Tacos");
		}
	});
	it("copes with an empty or hostile title", () => {
		expect(composeMessage(job({ decisionTitle: "" })).body).toBe(
			"A decision is waiting on your pick.",
		);
		expect(composeMessage(job({ decisionTitle: "Hi\r\nthere" })).body).toBe(
			"“Hi there” is waiting on your pick.",
		);
	});
});

describe("buildExpoMessages", () => {
	it("one message per device, with the deep-link data and nothing else", () => {
		const msgs = buildExpoMessages(["ExponentPushToken[a]", "ExponentPushToken[b]"], job());
		expect(msgs).toHaveLength(2);
		expect(msgs[0]).toEqual({
			to: "ExponentPushToken[a]",
			title: "Your turn",
			body: "“Where to eat?” is waiting on your pick.",
			data: { event: "new_decision", decisionId: DECISION },
			sound: "default",
			priority: "high",
		});
		expect(msgs[1].to).toBe("ExponentPushToken[b]");
	});
});

describe("chunk", () => {
	it("splits into batches Expo accepts", () => {
		const items = Array.from({ length: 250 }, (_, i) => i);
		expect(chunk(items, EXPO_SEND_BATCH).map((c) => c.length)).toEqual([100, 100, 50]);
		expect(chunk([], 100)).toEqual([]);
	});
});

describe("readTickets", () => {
	const msgs = buildExpoMessages(
		["ExponentPushToken[ok]", "ExponentPushToken[gone]", "ExponentPushToken[busy]"],
		job(),
	);

	it("keeps ok tickets for receipts and flags DeviceNotRegistered tokens", () => {
		expect(
			readTickets(msgs, [
				{ status: "ok", id: "t-1" },
				{
					status: "error",
					message: "not a registered push notification recipient",
					details: { error: "DeviceNotRegistered", expoPushToken: "ExponentPushToken[gone]" },
				},
				{ status: "error", message: "rate", details: { error: "MessageRateExceeded" } },
			]),
		).toEqual({
			pending: [{ ticketId: "t-1", expoToken: "ExponentPushToken[ok]" }],
			deadTokens: ["ExponentPushToken[gone]"],
			ok: 1,
			errors: 2,
		});
	});

	it("falls back to the message's token when the ticket does not name it", () => {
		expect(
			readTickets(msgs.slice(1, 2), [{ status: "error", details: { error: "DeviceNotRegistered" } }])
				.deadTokens,
		).toEqual(["ExponentPushToken[gone]"]);
	});

	it("counts missing tickets as errors", () => {
		expect(readTickets(msgs, undefined)).toEqual({ pending: [], deadTokens: [], ok: 0, errors: 3 });
	});
});

describe("readReceipts", () => {
	const pending = [
		{ ticketId: "t-ok", expoToken: "ExponentPushToken[ok]" },
		{ ticketId: "t-gone", expoToken: "ExponentPushToken[gone]" },
		{ ticketId: "t-later", expoToken: "ExponentPushToken[later]" },
		{ ticketId: "t-other", expoToken: "ExponentPushToken[other]" },
	];

	it("settles answered tickets, flags dead tokens, leaves unanswered ones", () => {
		expect(
			readReceipts(pending, {
				"t-ok": { status: "ok" },
				"t-gone": { status: "error", details: { error: "DeviceNotRegistered" } },
				"t-other": { status: "error", details: { error: "MessageTooBig" } },
			}),
		).toEqual({
			settled: ["t-ok", "t-gone", "t-other"],
			deadTokens: ["ExponentPushToken[gone]"],
			ok: 1,
			errors: 2,
		});
	});

	it("handles an empty or malformed response", () => {
		expect(readReceipts(pending, null)).toEqual({ settled: [], deadTokens: [], ok: 0, errors: 0 });
	});
});

describe("secretMatches", () => {
	it("matches only the exact secret", () => {
		expect(secretMatches("s3cret-value", "s3cret-value")).toBe(true);
		expect(secretMatches("s3cret-valuE", "s3cret-value")).toBe(false);
		expect(secretMatches("s3cret", "s3cret-value")).toBe(false);
		expect(secretMatches("s3cret-value-and-more", "s3cret-value")).toBe(false);
	});
	it("refuses when either side is missing", () => {
		expect(secretMatches(null, "x")).toBe(false);
		expect(secretMatches("", "")).toBe(false);
		expect(secretMatches("x", undefined)).toBe(false);
	});
});
