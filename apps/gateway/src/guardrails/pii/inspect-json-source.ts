import { PiiRedactionError } from "./pii.types.js";

const canonicalNumber = (token: string) => {
  const [coefficient = "", exponentText = "0"] = token.toLowerCase().split("e");
  const negative = coefficient.startsWith("-");
  const [whole = "", fraction = ""] = coefficient.replace(/^-/, "").split(".");
  const digits = (whole + fraction).replace(/^0+/, "");

  if (!digits) return negative ? "-0" : "0";

  const significant = digits.replace(/0+$/, "");
  const exponent =
    Number(exponentText) - fraction.length + digits.length - significant.length;

  return `${negative ? "-" : ""}${significant}e${exponent}`;
};

// Runs only after native JSON.parse has established valid syntax. This inspects source
// information parsing would discard; it does not rebuild JSON or implement a second parser.
export const inspectJsonSource = (
  source: string,
  visit: (relativeDepth: number) => void,
) => {
  const frames: (
    | { kind: "object"; keys: Set<string>; expectsKey: boolean }
    | { kind: "array" }
  )[] = [];
  const number = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;
  let position = 0;

  while (position < source.length) {
    const character = source[position]!;

    if (/\s/.test(character)) {
      position += 1;

      continue;
    }

    visit(frames.length);

    if (character === '"') {
      const start = position;

      position += 1;

      while (position < source.length && source[position] !== '"')
        position += source[position] === "\\" ? 2 : 1;

      position += 1;

      const frame = frames.at(-1);

      if (frame?.kind === "object" && frame.expectsKey) {
        const key = JSON.parse(source.slice(start, position)) as string;

        if (frame.keys.has(key))
          throw new PiiRedactionError("pii_unsafe_structure");

        frame.keys.add(key);
        frame.expectsKey = false;
      }

      continue;
    }

    if (character === "-" || /[0-9]/.test(character)) {
      number.lastIndex = position;

      const match = number.exec(source);

      if (!match) throw new PiiRedactionError("pii_unsafe_structure");

      const token = match[0];
      const exponent = token.split(/[eE]/)[1] ?? "0";

      if (token.length > 1024 || exponent.replace(/^[+-]/, "").length > 6)
        throw new PiiRedactionError("pii_redaction_limit");

      const parsed = Number(token);

      if (
        !Number.isFinite(parsed) ||
        canonicalNumber(token) !== canonicalNumber(String(parsed))
      )
        throw new PiiRedactionError("pii_unsafe_structure");

      position = number.lastIndex;

      continue;
    }

    if (character === "{")
      frames.push({ kind: "object", keys: new Set(), expectsKey: true });
    else if (character === "[") frames.push({ kind: "array" });
    else if (character === "}" || character === "]") frames.pop();
    else if (character === ",") {
      const frame = frames.at(-1);

      if (frame?.kind === "object") frame.expectsKey = true;
    }

    if (character === "t" || character === "n") position += 4;
    else if (character === "f") position += 5;
    else position += 1;
  }
};
