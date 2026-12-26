export type PiiKind = "email" | "phone" | "aadhaar" | "pan";
export type RedactionCounts = Record<PiiKind, number>;

export interface PiiMatch {
  start: number;
  end: number;
  kind: PiiKind;
  priority: number;
}

export const emptyCounts = (): RedactionCounts => ({
  email: 0,
  phone: 0,
  aadhaar: 0,
  pan: 0,
});

export class PiiRedactionError extends Error {
  constructor(
    readonly code:
      | "pii_protected_field"
      | "pii_unsafe_structure"
      | "pii_redaction_limit"
      | "pii_redaction_unavailable",
    readonly status: 400 | 503 = 400,
  ) {
    super(code);
    this.name = "PiiRedactionError";
  }
}
