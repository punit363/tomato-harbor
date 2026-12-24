import { config } from "@repo/eslint-config/base";
import globals from "globals";
export default [
  ...config,
  { ignores: ["drizzle/**"] },
  { languageOptions: { globals: globals.node } },
];
