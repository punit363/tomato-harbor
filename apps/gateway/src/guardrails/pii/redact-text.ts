import { detectPii } from "./detectors.js";
import { emptyCounts, type PiiMatch } from "./pii.types.js";

export const redactText = (text: string) => {
  const matches = detectPii(text).sort(
    (a, b) => a.start - b.start || a.priority - b.priority || b.end - a.end,
  );
  const resolved: PiiMatch[] = [];

  // Merge overlapping spans, choosing the most specific classification; never rescan replacements.
  for (const match of matches) {
    const previous = resolved.at(-1);

    if (!previous || match.start >= previous.end) {
      resolved.push({ ...match });

      continue;
    }

    previous.end = Math.max(previous.end, match.end);

    if (match.priority < previous.priority) {
      previous.kind = match.kind;
      previous.priority = match.priority;
    }
  }

  const counts = emptyCounts();
  const parts: string[] = [];
  let cursor = 0;

  for (const match of resolved) {
    parts.push(
      text.slice(cursor, match.start),
      `[${match.kind.toUpperCase()}]`,
    );
    counts[match.kind] += 1;
    cursor = match.end;
  }

  parts.push(text.slice(cursor));

  return { text: parts.join(""), counts };
};
