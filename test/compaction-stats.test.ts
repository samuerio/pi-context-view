/**
 * Compaction accounting stays a pure function of the branch: synthetic entries
 * pin the count, the summary cost, and the freed estimate, including the entries
 * whose retained range cannot be measured.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { CompactionEntry, SessionEntry } from "@earendil-works/pi-coding-agent";

import { computeCompactionStats } from "../src/compaction-stats.ts";

/** A user message entry whose text is `chars` characters, so pi's chars/4 estimate is exact. */
function message(id: string, chars: number, parentId: string | null = null): SessionEntry {
	return {
		type: "message",
		id,
		parentId,
		timestamp: "2026-07-11T12:00:00.000Z",
		message: { role: "user", content: "x".repeat(chars), timestamp: Date.UTC(2026, 6, 11, 12) },
	};
}

/** A compaction entry that kept `firstKeptEntryId` and recorded `tokensBefore`. */
function compaction(
	id: string,
	tokensBefore: number,
	firstKeptEntryId: string,
	options: { readonly summaryChars?: number; readonly cost?: number } = {},
): CompactionEntry {
	return {
		type: "compaction",
		id,
		parentId: null,
		timestamp: "2026-07-11T12:00:00.000Z",
		summary: "s".repeat(options.summaryChars ?? 0),
		firstKeptEntryId,
		tokensBefore,
		usage: options.cost === undefined
			? undefined
			: {
				input: 0,
				output: 0,
				cacheRead: 0,
				cacheWrite: 0,
				totalTokens: 0,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: options.cost },
			},
	};
}

test("compaction stats count entries, sum summary cost, and estimate freed tokens", () => {
	const branch: SessionEntry[] = [
		message("a", 4_000),
		message("b", 4_000, "a"),
		compaction("c1", 20_000, "a", { summaryChars: 400, cost: 0.01 }),
	];
	// Preserved tail: 2,000 estimated tokens (8,000 chars); summary: 100; overhead: 3,000
	const stats = computeCompactionStats(branch, 3_000);
	assert.equal(stats?.count, 1);
	assert.equal(stats?.savedTokens, 20_000 - (2_000 + 100 + 3_000));
	assert.equal(stats?.summaryCost, 0.01);
});

test("compaction stats add a second compaction only for its own retained range", () => {
	const branch: SessionEntry[] = [
		message("a", 4_000),
		compaction("c1", 20_000, "a", { summaryChars: 400, cost: 0.01 }),
		message("b", 8_000),
		compaction("c2", 30_000, "b", { summaryChars: 400, cost: 0.02 }),
	];
	const stats = computeCompactionStats(branch, 1_000);
	// c1 keeps [a]; c2 names b, so it retains only [b]
	assert.equal(stats?.count, 2);
	assert.equal(stats?.savedTokens, (20_000 - (1_000 + 100 + 1_000)) + (30_000 - (2_000 + 100 + 1_000)));
	assert.equal(stats?.summaryCost, 0.03);
});

test("compaction stats count an unmeasurable compaction without inflating the freed estimate", () => {
	const offBranch: SessionEntry[] = [
		message("a", 4_000),
		compaction("c1", 20_000, "missing-entry", { summaryChars: 400, cost: 0.5 }),
	];
	const forward: SessionEntry[] = [
		message("a", 4_000),
		// The retained range starts at the compaction itself, which frees nothing measurable
		compaction("c1", 20_000, "c1", { summaryChars: 400, cost: 0.25 }),
	];
	for (const branch of [offBranch, forward]) {
		const stats = computeCompactionStats(branch, 1_000);
		assert.equal(stats?.count, 1);
		assert.equal(stats?.savedTokens, 0);
		assert.equal(stats?.summaryCost, branch === offBranch ? 0.5 : 0.25);
	}
});

test("compaction stats clamp to zero when the retained tail alone exceeds tokensBefore", () => {
	const branch: SessionEntry[] = [
		message("a", 40_000),
		compaction("c1", 1_000, "a", { summaryChars: 400 }),
	];
	assert.equal(computeCompactionStats(branch, 2_000)?.savedTokens, 0);
});

test("compaction stats are absent without a compaction", () => {
	assert.equal(computeCompactionStats([message("a", 400)], 1_000), undefined);
	assert.equal(computeCompactionStats([], 0), undefined);
});

test("compaction stats tolerate a session entry without a usage cost", () => {
	const branch: SessionEntry[] = [
		message("a", 4_000),
		{ ...compaction("c1", 20_000, "a"), usage: undefined },
	];
	const stats = computeCompactionStats(branch, 1_000);
	assert.equal(stats?.count, 1);
	assert.equal(stats?.summaryCost, 0);
	assert.equal(stats?.summaryCostKnown, false, "an entry without usage reports an unknown cost, not zero");
	assert.ok((stats?.savedTokens ?? 0) > 0);
});

test("compaction stats skip retained system messages, which pi's projection drops", () => {
	const systemMessage: SessionEntry = {
		type: "message",
		id: "sys",
		parentId: "a",
		timestamp: "2026-07-11T12:00:00.000Z",
		message: { role: "system", content: "x".repeat(200_000), timestamp: Date.UTC(2026, 6, 11, 12) },
	};
	const withSystem: SessionEntry[] = [
		message("a", 40_000),
		systemMessage,
		compaction("c1", 60_000, "a", { summaryChars: 400 }),
	];
	const withoutSystem: SessionEntry[] = [
		message("a", 40_000),
		compaction("c1", 60_000, "a", { summaryChars: 400 }),
	];
	assert.equal(
		computeCompactionStats(withSystem, 2_000)?.savedTokens,
		computeCompactionStats(withoutSystem, 2_000)?.savedTokens,
		"a retained system message adds nothing to the kept tail",
	);
});
