import { PiiRedactionError, type PiiKind, type PiiMatch } from "./pii.types.js";
import { normalizeDigits } from "./normalization.js";

const separator = "[ \\t().-]{0,3}";
const patterns: { kind: PiiKind; priority: number; expression: RegExp }[] = [
  {
    kind: "email",
    priority: 0,
    expression:
      /(?<![\p{L}\p{N}._%+-])[a-z0-9._%+-]{1,64}@[a-z0-9.-]{1,254}/giu,
  },
  {
    kind: "pan",
    priority: 1,
    expression: /(?<![\p{L}\p{N}_])[a-z]{5}[0-9]{4}[a-z](?![\p{L}\p{N}_])/giu,
  },
  {
    kind: "phone",
    priority: 2,
    expression: new RegExp(
      `(?<![\\p{L}\\p{N}_+])\\+[1-9](?:${separator}[0-9]){6,14}(?![\\p{L}\\p{N}_])`,
      "gu",
    ),
  },
  {
    kind: "aadhaar",
    priority: 3,
    expression:
      /(?<![\p{L}\p{N}_])[0-9]{4}(?:[ -]?[0-9]{4}){2}(?![\p{L}\p{N}_])/gu,
  },
  {
    kind: "phone",
    priority: 4,
    expression: new RegExp(
      `(?<![\\p{L}\\p{N}_])(?:(?:91|0)${separator})?[0-9](?:${separator}[0-9]){9}(?![\\p{L}\\p{N}_])`,
      "gu",
    ),
  },
];

export const detectPii = (text: string): PiiMatch[] => {
  const normalized = normalizeDigits(text);
  const matches: PiiMatch[] = [];

  for (const pattern of patterns) {
    for (const match of normalized.matchAll(pattern.expression)) {
      let value = match[0];

      if (pattern.kind === "email") {
        // Preserve sentence punctuation, and reject truncated/invalid DNS-style domains.
        const following = normalized[match.index + value.length];

        if (following && /[a-z0-9._-]/i.test(following)) continue;

        value = value.replace(/\.+$/, "");

        const [local, domain] = value.split("@");
        const labels = domain?.split(".") ?? [];

        if (
          !local ||
          local.startsWith(".") ||
          local.endsWith(".") ||
          local.includes("..") ||
          labels.length < 2 ||
          labels.some(
            (label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label),
          )
        )
          continue;
      }

      if (matches.length >= 10000)
        throw new PiiRedactionError("pii_redaction_limit");

      matches.push({
        start: match.index,
        end: match.index + value.length,
        kind: pattern.kind,
        priority: pattern.priority,
      });
    }
  }

  return matches;
};
