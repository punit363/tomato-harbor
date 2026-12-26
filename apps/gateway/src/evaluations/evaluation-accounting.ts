import type { TraceEvent } from "@tomato/contracts";

export interface EvaluationAccounting {
  nanorupees: bigint;
  uncertain: boolean;
  reservations: Set<string>;
  pricingVersions: Set<string>;
}

export const observeEvaluationAccounting = (
  accounting: EvaluationAccounting,
  event: Partial<TraceEvent>,
) => {
  if (event.kind !== "budget") return;

  if (event.status === "settled") {
    if (
      !event.reservationId ||
      !event.totalNanorupees ||
      !/^(0|[1-9][0-9]*)$/.test(event.totalNanorupees)
    ) {
      accounting.uncertain = true;

      return;
    }

    if (accounting.reservations.has(event.reservationId)) return;

    accounting.reservations.add(event.reservationId);
    accounting.nanorupees += BigInt(event.totalNanorupees);

    if (event.pricingVersion)
      accounting.pricingVersions.add(event.pricingVersion);
  } else if (
    event.status === "uncertain" ||
    event.status === "release_failed"
  ) {
    accounting.uncertain = true;
  }
};
