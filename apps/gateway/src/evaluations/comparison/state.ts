import {
  chmod,
  lstat,
  mkdir,
  open,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";

export const comparisonStateSchema = z.strictObject({
  configDigest: z.string().regex(/^[a-f0-9]{64}$/),
  idempotencyKey: z.uuid(),
  phase: z.enum(["new", "creating_team", "configuring", "ready", "launched"]),
  teamId: z.uuid().optional(),
  apiKey: z
    .string()
    .regex(/^tm_[A-Za-z0-9_-]{43}$/)
    .optional(),
  runId: z.uuid().optional(),
});

export type ComparisonState = z.infer<typeof comparisonStateSchema>;

export const openComparisonState = async (directory: string) => {
  await mkdir(directory, { recursive: true, mode: 0o700 });

  if (
    !(await lstat(directory)).isDirectory() ||
    (await lstat(directory)).isSymbolicLink()
  )
    throw new Error("Unsafe comparison receipt directory");

  await chmod(directory, 0o700);

  const lock = await open(join(directory, "operation.lock"), "wx", 0o600);
  const receipt = join(directory, "private-receipt.json");

  return {
    read: async (): Promise<ComparisonState | undefined> => {
      try {
        const stat = await lstat(receipt);

        if (
          !stat.isFile() ||
          stat.isSymbolicLink() ||
          stat.size > 8192 ||
          (stat.mode & 0o077) !== 0
        )
          throw new Error("Unsafe comparison receipt");

        return comparisonStateSchema.parse(
          JSON.parse(await readFile(receipt, "utf8")),
        );
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT")
          return undefined;

        // Parsing errors may include private receipt values; deliberately discard the cause.
        // eslint-disable-next-line preserve-caught-error
        throw new Error("Comparison receipt is invalid or unsafe");
      }
    },

    write: async (value: ComparisonState) => {
      const parsed = comparisonStateSchema.parse(value);
      const temporary = join(directory, `.receipt-${randomUUID()}`);

      await writeFile(temporary, JSON.stringify(parsed), {
        mode: 0o600,
        flag: "wx",
      });
      await rename(temporary, receipt);
    },

    close: async () => {
      await lock.close();
      await rm(join(directory, "operation.lock"));
    },
  };
};
