import { setTimeout as sleep } from "node:timers/promises";
import {
  type HookState,
  publicReleaseOrigin,
  verifyPublicEndpoints,
} from "./release-probes.js";

type Snapshot = Awaited<ReturnType<typeof verifyPublicEndpoints>>;
type Transition = "healthy" | "degraded" | "recovered" | "unchanged";

interface MonitorOptions {
  samples: number;
  intervalSeconds: number;
  signal: AbortSignal;
}

interface Tick {
  sample: number;
  transition: Transition;
  snapshot: Snapshot;
}

const limits = (samples: number, intervalSeconds: number) =>
  Number.isInteger(samples) &&
  samples >= 1 &&
  samples <= 120 &&
  Number.isInteger(intervalSeconds) &&
  intervalSeconds >= 30 &&
  intervalSeconds <= 300 &&
  (samples - 1) * intervalSeconds <= 14_400;

export const monitorRelease = async (
  options: MonitorOptions,
  check: () => Promise<Snapshot>,
  observe: (tick: Tick) => void,
  wait: (ms: number, signal: AbortSignal) => Promise<void> = (ms, signal) =>
    sleep(ms, undefined, { signal }),
) => {
  const { samples, intervalSeconds, signal } = options;

  if (!limits(samples, intervalSeconds))
    throw new Error("Invalid monitor window");

  let completed = 0;
  let failures = 0;
  let lastStatus: Snapshot["status"] | null = null;

  while (completed < samples && !signal.aborted) {
    if (completed) {
      try {
        await wait(intervalSeconds * 1000, signal);
      } catch (error) {
        if (signal.aborted) break;

        throw error;
      }
    }

    if (signal.aborted) break;

    const snapshot = await check();
    const failed = snapshot.status === "failed";
    const transition =
      lastStatus === snapshot.status
        ? "unchanged"
        : failed
          ? "degraded"
          : lastStatus === "failed"
            ? "recovered"
            : "healthy";

    completed += 1;

    if (failed) failures += 1;

    observe({ sample: completed, transition, snapshot });
    lastStatus = snapshot.status;
  }

  return {
    samplesCompleted: completed,
    failedSamples: failures,
    lastStatus,
    interrupted: completed < samples,
    paidInferenceRequests: 0 as const,
  };
};

export const readMonitorArguments = (args: string[]) => {
  const [value, ...flags] = args;

  if (!value) throw new Error("Provide the authorized public HTTPS origin");

  const origin = publicReleaseOrigin(value);
  const options = new Map<string, string>();
  let hooks: HookState = "enabled";

  for (const flag of flags) {
    const parsed = /^--(samples|interval-seconds)=(\d{1,3})$/.exec(flag);

    if (flag === "--hooks-disabled" && hooks === "enabled") {
      hooks = "disabled";

      continue;
    }

    if (!parsed || options.has(parsed[1]!))
      throw new Error("Unrecognized or repeated monitor option");

    options.set(parsed[1]!, parsed[2]!);
  }

  const samples = Number(options.get("samples") ?? 5);
  const intervalSeconds = Number(options.get("interval-seconds") ?? 60);

  if (!limits(samples, intervalSeconds))
    throw new Error(
      "Use 1–120 samples, a 30–300 second interval, and a waiting window of at most four hours",
    );

  return { origin, hooks, samples, intervalSeconds };
};

const main = async () => {
  const input = readMonitorArguments(process.argv.slice(2));
  const abort = new AbortController();
  const stop = () => abort.abort();

  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);

  try {
    const summary = await monitorRelease(
      { ...input, signal: abort.signal },
      () => verifyPublicEndpoints(input.origin, input.hooks),
      (tick) => console.log(JSON.stringify(tick)),
    );

    console.log(JSON.stringify({ summary }));

    if (summary.failedSamples) process.exitCode = 1;
    else if (summary.interrupted) process.exitCode = 2;
  } finally {
    process.removeListener("SIGINT", stop);
    process.removeListener("SIGTERM", stop);
  }
};

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : "Release monitor failed",
    );
    process.exitCode = 1;
  }
}
