import assert from "node:assert/strict";
import { test } from "node:test";
import { redactText } from "../src/guardrails/pii/redact-text.js";
import { normalizeDigits } from "../src/guardrails/pii/normalization.js";

for (const [input, expected, kind] of [
  ["Contact test@example.com.", "Contact [EMAIL].", "email"],
  ["Contact first.last+help@example.co.in", "Contact [EMAIL]", "email"],
  ["Phone 9876543210", "Phone [PHONE]", "phone"],
  ["Phone +91 98765 43210", "Phone [PHONE]", "phone"],
  ["Phone 09876543210", "Phone [PHONE]", "phone"],
  ["Phone +1 (212) 555-0123", "Phone [PHONE]", "phone"],
  ["Phone 987-654-3210", "Phone [PHONE]", "phone"],
  ["Aadhaar 1234 5678 9012", "Aadhaar [AADHAAR]", "aadhaar"],
  ["Aadhaar 1234-5678-9012", "Aadhaar [AADHAAR]", "aadhaar"],
  ["Aadhaar 123456789012", "Aadhaar [AADHAAR]", "aadhaar"],
  ["PAN ABCDE1234F", "PAN [PAN]", "pan"],
  ["PAN abcde1234f", "PAN [PAN]", "pan"],
  ["मेरा मोबाइल नंबर ९८७६५४३२१० है।", "मेरा मोबाइल नंबर [PHONE] है।", "phone"],
  ["Mobile +९१ ९८७६५ ४३२१०", "Mobile [PHONE]", "phone"],
  ["आधार १२३४ ५६७८ ९०१२", "आधार [AADHAAR]", "aadhaar"],
  ["PAN ABCDE१२३४F", "PAN [PAN]", "pan"],
  ["Mixed ९8७6५4३2१0", "Mixed [PHONE]", "phone"],
  ["😀 test@example.com नमस्ते", "😀 [EMAIL] नमस्ते", "email"],
  ["123456789012@example.com", "[EMAIL]", "email"],
  ["ABCDE1234F@example.com", "[EMAIL]", "email"],
] as const) {
  test(`redacts supported ${kind} format: ${input}`, () => {
    const result = redactText(input);

    assert.equal(result.text, expected);
    assert.equal(result.counts[kind], 1);
    assert.equal(
      Object.values(result.counts).reduce((sum, count) => sum + count, 0),
      1,
    );
    assert.equal(redactText(result.text).text, result.text);
    assert.ok(
      Object.values(redactText(result.text).counts).every(
        (count) => count === 0,
      ),
    );
  });
}

for (const input of [
  "Order 193 costs ₹499",
  "Order 1234567",
  "2026-12-26T12:35:00Z",
  "Token prefix9876543210suffix",
  "12345678901234567890",
  "ABC1234F",
  "test@@example.com",
  "test@example..com",
  "Amount 12.50",
  "[PHONE] [EMAIL] [AADHAAR] [PAN]",
  "यह सामान्य हिंदी वाक्य है।",
  "ORDER_9876543210",
]) {
  test(`preserves nonmatching input: ${input}`, () => {
    const result = redactText(input);

    assert.equal(result.text, input);
    assert.ok(Object.values(result.counts).every((count) => count === 0));
  });
}

test("normalization preserves original text indices including surrounding surrogate pairs", () => {
  const input = "😀 ९८७६५४३२१० नमस्ते";
  const normalized = normalizeDigits(input);

  assert.equal(normalized, "😀 9876543210 नमस्ते");
  assert.equal(normalized.length, input.length);
  assert.equal(redactText(input).text, "😀 [PHONE] नमस्ते");
});

test("multiple occurrences count replacements, not overlapping detector matches", () => {
  const result = redactText(
    "+91 9876543210; test@example.com; test@example.com; 1234 5678 9012; ABCDE1234F",
  );

  assert.equal(result.text, "[PHONE]; [EMAIL]; [EMAIL]; [AADHAAR]; [PAN]");
  assert.deepEqual(result.counts, { email: 2, phone: 1, aadhaar: 1, pan: 1 });
});

test("bounded matching handles large nonmatching runs without partial redaction", () => {
  const input = "x".repeat(250000) + "1".repeat(250000);

  assert.equal(redactText(input).text, input);
});

test("bulk identifiers cannot allocate an unbounded overlap/sort buffer", () => {
  assert.throws(() => redactText("9876543210;".repeat(10001)), {
    message: "pii_redaction_limit",
  });
});
