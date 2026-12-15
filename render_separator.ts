import { firstBodyLine, proseLines } from "./problem_note_contract";

export interface SourceSection {
  text: string;
  lineStart: number;
  lineEnd: number;
}

/** Map the authored first *** to its own rendered rule, never any earlier hr.
 * If source information or the correspondence is unavailable, leave Markdown
 * visible. A thematic break is not authority to hide someone else's prose.
 */
export function findAuthoredSeparator(el: HTMLElement, info: SourceSection | null): HTMLHRElement | null {
  if (!info) return null;
  const lines = info.text.replace(/\r\n?/g, "\n").split("\n");
  let separator = -1;
  const rules: number[] = [];
  for (const index of proseLines(lines, firstBodyLine(lines))) {
    if (index > info.lineEnd) break;
    const line = lines[index].trim();
    if (line === "***" && separator === -1) separator = index;
    if (index < info.lineStart) continue;
    if (/^(?:\*\s*){3,}$/.test(line) || /^(?:-\s*){3,}$/.test(line) || /^(?:_\s*){3,}$/.test(line)) rules.push(index);
  }
  const rendered = el.tagName === "HR" ? [el as HTMLHRElement] : Array.from(el.querySelectorAll<HTMLHRElement>("hr"));
  // Setext headings, embeds and raw HTML can make source/DOM correspondence
  // ambiguous; do not guess which rendered element owns the separator.
  if (rules.length !== rendered.length) return null;
  const position = rules.indexOf(separator);
  return position < 0 ? null : rendered[position];
}
