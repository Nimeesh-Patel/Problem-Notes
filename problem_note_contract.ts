export interface ProblemNoteStructure {
	hasSeparator: boolean;
	problem: string | null;
	conjecture: string | null;
	reviewable: boolean;
	separatorLine: number | null;
}

export function firstBodyLine(lines: string[]): number {
	if (!/^\uFEFF?---[ \t]*$/.test(lines[0] ?? "")) return 0;
	const close = lines.findIndex((line, index) => index > 0 && /^---[ \t]*$/.test(line));
	return close < 0 ? 0 : close + 1;
}

/** Inline code cannot open a fence, and closing runs must be long enough. */
export function* proseLines(lines: string[], start: number) {
	let width = 0;
	for (let index = start; index < lines.length; index++) {
		const line = lines[index].trim();
		const marker = /^(`{3,})([^`]*)$/.exec(line);
		if (marker) {
			if (!width) width = marker[1].length;
			else if (!marker[2] && marker[1].length >= width) width = 0;
		} else if (!width) yield index;
	}
}

/** Minimal, semantic-free structure shared with Perspirator and Interest. */
export function parseProblemNoteStructure(source: string): ProblemNoteStructure {
	const lines = source.replace(/\r\n?/g, "\n").split("\n");
	const bodyStart = firstBodyLine(lines);
	let separatorLine: number | null = null;
	for (const index of proseLines(lines, bodyStart)) {
		if (lines[index].trim() === "***") {
			separatorLine = index;
			break;
		}
	}

	if (separatorLine === null) {
		return {
			hasSeparator: false,
			problem: null,
			conjecture: null,
			reviewable: false,
			separatorLine: null,
		};
	}
	const problem = lines.slice(bodyStart, separatorLine).join("\n").trim();
	const conjecture = lines.slice(separatorLine + 1).join("\n").trim();
	return {
		hasSeparator: true,
		problem,
		conjecture,
		reviewable: true,
		separatorLine,
	};
}
