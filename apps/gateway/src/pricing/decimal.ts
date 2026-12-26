const scale = 1_000_000_000n;

// Inputs are validated decimal strings, never floating-point money values.
export const decimalUnits = (value: string): bigint => {
  const [whole, fraction = ""] = value.split(".");

  return BigInt(whole!) * scale + BigInt(fraction.padEnd(9, "0"));
};

export const formatUnits = (units: bigint): string =>
  `${units / scale}.${String(units % scale).padStart(9, "0")}`;

export const canonicalDecimal = (value: string): string =>
  formatUnits(decimalUnits(value));
