import { root } from "./disposable-stores.js";

const steps = [
  {
    title: "Sticky A/B, fallback, and independently metered shadow comparison",
    args: ["infrastructure/verification/experiment-check.ts"],
  },
  {
    title: "Read-only MCP stdio subprocess, discovery, and all five tools",
    args: ["infrastructure/verification/mcp-check.ts"],
  },
  {
    title: "Hindi and mixed-script protection at the provider boundary",
    args: ["test", "apps/gateway/test/hindi-bonus.test.ts"],
  },
];
const env = Object.fromEntries(
  Object.entries(process.env).filter(
    ([name]) =>
      !/^(?:OPENAI_|GEMINI_|ADMIN_API_KEY$|MCP_READ_API_KEY$|SHADOW_TEAM_KEY$)/.test(
        name,
      ),
  ),
);

const main = async () => {
  for (const step of steps) {
    console.log(`\n${step.title}`);

    const child = Bun.spawn([process.execPath, "--no-env-file", ...step.args], {
      cwd: root,
      env,
      stdout: "inherit",
      stderr: "inherit",
    });

    if ((await child.exited) !== 0)
      throw new Error(`Bonus verification failed: ${step.title}`);
  }

  console.log(
    "\nAll three bonus demonstrations passed locally with fixture providers and zero paid inference.",
  );
};

await main();
