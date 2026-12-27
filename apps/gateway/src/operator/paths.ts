export const operatorPaths = [
  "team-spend",
  "providers",
  "expensive-requests",
  "cache",
  "budgets",
] as const;

export type OperatorPath = (typeof operatorPaths)[number];

export const isOperatorRead = (method: string, path: string) =>
  method === "GET" &&
  operatorPaths.some((entry) => path === `/operator/${entry}`);
