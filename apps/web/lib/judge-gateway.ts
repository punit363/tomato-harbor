export const judgeAuthorization = () => {
  const key = process.env.JUDGE_ADMIN_API_KEY;

  return key && /^[A-Za-z0-9_-]{43,128}$/.test(key)
    ? `Bearer ${key}`
    : undefined;
};

// Share a small write allowance across route bundles. Reads remain available.
const server = globalThis as typeof globalThis & {
  tomatoJudgeWrites?: { minute: number; count: number };
};

export const allowJudgeWrite = () => {
  const minute = Math.floor(Date.now() / 60_000);
  const current = server.tomatoJudgeWrites;

  if (!current || current.minute !== minute) {
    server.tomatoJudgeWrites = { minute, count: 1 };
    return true;
  }

  if (current.count >= 60) return false;

  current.count++;
  return true;
};
