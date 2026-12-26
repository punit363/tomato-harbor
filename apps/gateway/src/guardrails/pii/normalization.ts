// Devanagari and ASCII digits each occupy one UTF-16 unit: indices remain exact.
export const normalizeDigits = (text: string) =>
  text.replace(/[०-९]/g, (digit) => String(digit.charCodeAt(0) - 0x0966));
