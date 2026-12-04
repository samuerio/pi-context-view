/**
 * Terminal sanitizers and number formatters shared by command reporting and the
 * views. Every string that reaches the terminal from outside this extension —
 * captured content, configuration files, error messages — passes through here
 * first.
 */

const TERMINAL_STRING_START = /\u001B[\]PX^_]|[\u0090\u0098\u009D\u009E\u009F]/g;
const TERMINAL_STRING_END = /\u0007|\u001B\\|\u009C/g;
const TERMINAL_CSI_SEQUENCE = /(?:\u001B\[|\u009B)[\u0030-\u003F]*[\u0020-\u002F]*[\u0040-\u007E]/g;
const TERMINAL_ESCAPE_SEQUENCE = /\u001B[\u0020-\u002F]*[\u0030-\u007E]/g;
const TERMINAL_CONTROL_CHARACTER = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;

/** Normalize line endings and remove terminal control sequences, keeping tabs and spacing. */
export function normalizeMultilineText(text: string): string {
	const normalized = text
		.replaceAll("\r\n", "\n")
		.replaceAll("\r", "\n");
	return stripTerminalStrings(normalized)
		.replace(TERMINAL_CSI_SEQUENCE, "")
		.replace(TERMINAL_ESCAPE_SEQUENCE, "")
		.replace(TERMINAL_CONTROL_CHARACTER, "");
}

/** Normalize whitespace and remove terminal control sequences from raw preview text. */
export function normalizePreviewText(text: string): string {
	return normalizeMultilineText(text).replaceAll("\t", "    ");
}

/** Remove complete terminal strings without rescanning an unterminated suffix for every start. */
function stripTerminalStrings(text: string): string {
	const parts: string[] = [];
	let offset = 0;
	TERMINAL_STRING_START.lastIndex = 0;
	let start: RegExpExecArray | null;
	while ((start = TERMINAL_STRING_START.exec(text)) !== null) {
		TERMINAL_STRING_END.lastIndex = TERMINAL_STRING_START.lastIndex;
		if (TERMINAL_STRING_END.exec(text) === null) break;
		parts.push(text.slice(offset, start.index));
		offset = TERMINAL_STRING_END.lastIndex;
		TERMINAL_STRING_START.lastIndex = offset;
	}
	// Preserve an incomplete string for the existing escape/control sanitizers
	parts.push(text.slice(offset));
	return parts.join("");
}

/** Sanitize dynamic text for one terminal line and collapse embedded whitespace. */
export function normalizeInlineText(text: string): string {
	return normalizePreviewText(text).replace(/\s+/g, " ").trim();
}

/** Compact token count: 951, 3.7k, 43.8k, 1M. */
export function formatTokens(tokens: number): string {
	if (tokens < 1_000) return `${tokens}`;
	if (tokens < 1_000_000) return `${trimTrailingZero((tokens / 1_000).toFixed(1))}k`;
	return `${trimTrailingZero((tokens / 1_000_000).toFixed(1))}M`;
}

/** Percentage with one decimal below 10%: 0.4%, 4.2%, 96%. */
export function formatPercent(ratio: number): string {
	const percent = ratio * 100;
	if (percent >= 10) return `${Math.round(percent)}%`;
	return `${trimTrailingZero(percent.toFixed(1))}%`;
}

/** Cost at the precision its magnitude needs: $0.00, $0.0124, $0.123, $1.24. */
export function formatUsd(cost: number): string {
	if (!Number.isFinite(cost) || cost <= 0) return "$0.00";
	if (cost >= 1) return `$${cost.toFixed(2)}`;
	if (cost >= 0.1) return `$${cost.toFixed(3)}`;
	return `$${cost.toFixed(4)}`;
}

/** Drop a redundant ".0" fraction from a fixed-point rendering. */
function trimTrailingZero(value: string): string {
	return value.endsWith(".0") ? value.slice(0, -2) : value;
}
