export const asInr = (nanorupees: string | null | undefined) => {
  if (nanorupees == null || !/^\d+$/.test(nanorupees)) return "—";

  const digits = nanorupees.padStart(10, "0");
  const whole = digits.slice(0, -9);
  const fraction = digits.slice(-9).replace(/0+$/, "");

  return `₹${whole}${fraction ? `.${fraction}` : ""}`;
};

export const asPercent = (value: number | null | undefined) =>
  value == null ? "—" : `${(value * 100).toFixed(1)}%`;

export const asMilliseconds = (value: number | null | undefined) =>
  value == null ? "—" : `${value.toFixed(1)} ms`;
