// Bun's dotenv parser preserves JSON quotes when the complete value is single-quoted.
export const comparisonEnvironment = (values: Record<string, string>) => {
  if (
    Object.entries(values).some(
      ([key, value]) => !/^[A-Z_]+$/.test(key) || /['\r\n]/.test(value),
    )
  )
    throw new Error("Comparison environment cannot encode this configuration");

  return (
    Object.entries(values)
      .map(([key, value]) => `${key}='${value}'`)
      .join("\n") + "\n"
  );
};
