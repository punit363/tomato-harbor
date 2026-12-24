import { config } from "@repo/eslint-config/base";
import globals from "globals";
export default [
  ...config,
  { ignores: ["src/generated/**"] },
  { languageOptions: { globals: globals.node } },
];
