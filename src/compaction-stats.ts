/**
 * Compaction history over the active branch: how often pi compacted, how many
 * tokens the summaries freed, and what generating them cost. Pure — the caller
 * supplies the branch and the static prompt/tool overhead, so it stays testable
 * without a Pi runtime and needs no captured snapshot.
 */
import type { CompactionEntry, SessionEntry } from "@earendil-works/pi-coding-agent";
import { estimateTokens, sessionEntryToContextMessages } from "@earendil-works/pi-coding-agent";

/** What the usage view reports about the branch's compactions. */
export interface CompactionStats {
	/** Compaction entries on the branch, including those whose freed estimate is unavailable. */
	readonly count: number;
	/** Estimated tokens the compactions freed; `0` when no entry could be measured. */
	readonly savedTokens: number;
	/** Provider-reported cost of generating the summaries. */
	readonly summaryCost: number;
	/** Whether any compaction recorded a cost; old sessions may record none. */
	readonly summaryCostKnown: boolean;
}

/**
 * Compaction statistics over a branch in chronological order, or `undefined`
 * when the branch holds no compaction.
 *
 * `saved` is `tokensBefore - (summary + kept tail + static overhead)`: the
 * recorded `tokensBefore` came from real usage, which already counted the system
 * prompt and tool definitions, so the after side adds that overhead back.
 * `tokensBefore` was measured with the prompt and tools of its own time, while
 * the overhead comes from the current request, so the result is an estimate —
 * which is why the view prints it as approximate. An entry whose
 * `firstKeptEntryId` does not resolve to an earlier entry on this branch still
 * counts toward `count` and `summaryCost` but contributes no freed estimate,
 * rather than inflating it.
 */
export function computeCompactionStats(
	branch: readonly SessionEntry[],
	staticOverhead: number,
): CompactionStats | undefined {
	const indexById = new Map(branch.map((entry, index) => [entry.id, index] as const));

	let count = 0;
	let savedTokens = 0;
	let summaryCost = 0;
	let summaryCostKnown = false;
	for (let index = 0; index < branch.length; index++) {
		const entry = branch[index];
		if (entry?.type !== "compaction") continue;
		count++;
		const cost = summaryCostOf(entry);
		if (cost !== undefined) {
			summaryCost += cost;
			summaryCostKnown = true;
		}
		const saved = freedTokens(branch, indexById, entry, index, staticOverhead);
		if (saved !== undefined) savedTokens += saved;
	}

	return count === 0 ? undefined : { count, savedTokens, summaryCost, summaryCostKnown };
}

/** Tokens one compaction freed, or undefined when its retained range is unknown on this branch. */
function freedTokens(
	branch: readonly SessionEntry[],
	indexById: ReadonlyMap<string, number>,
	entry: CompactionEntry,
	index: number,
	staticOverhead: number,
): number | undefined {
	// Old sessions may lack the field entirely; the draft type also allows null
	const firstKeptEntryId: unknown = entry.firstKeptEntryId;
	if (typeof firstKeptEntryId !== "string") return undefined;
	const keptIndex = indexById.get(firstKeptEntryId);
	if (keptIndex === undefined || keptIndex >= index) return undefined;

	let keptTail = 0;
	for (let kept = keptIndex; kept < index; kept++) {
		const keptEntry = branch[kept];
		if (keptEntry === undefined) continue;
		// Pi's projection drops retained system messages: their prompt and tool
		// state is carried by the compaction's checkpoint, not by the kept tail.
		if (keptEntry.type === "message" && keptEntry.message.role === "system") continue;
		// Pi's own estimator, which already reads nested compaction and branch summaries by their text
		for (const message of sessionEntryToContextMessages(keptEntry)) {
			keptTail += estimateTokens(message);
		}
	}
	// The summary is a single text block, so pi's chars/4 heuristic applies directly
	const summaryTokens = Math.ceil((entry.summary?.length ?? 0) / 4);
	const before = finiteOrZero(entry.tokensBefore);
	return Math.max(0, before - (summaryTokens + keptTail + staticOverhead));
}

/**
 * Provider-reported cost of one summary, tolerating the number form older
 * sessions recorded. `undefined` when the entry recorded no usage at all, so an
 * unknown cost is never reported as free.
 */
function summaryCostOf(entry: CompactionEntry): number | undefined {
	// Old sessions may store no usage at all or a plain number instead of a cost breakdown
	const cost: unknown = entry.usage?.cost;
	if (typeof cost === "number") return Number.isFinite(cost) ? cost : 0;
	if (typeof cost === "object" && cost !== null) {
		const total: unknown = (cost as { total?: unknown }).total;
		return typeof total === "number" && Number.isFinite(total) ? total : 0;
	}
	return undefined;
}

/** Accept only a finite, positive count from possibly old session data. */
function finiteOrZero(value: unknown): number {
	return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}
