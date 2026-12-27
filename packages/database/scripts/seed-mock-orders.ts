import { createDatabase } from "../src/index.js";
import { insertMockOrderFixtures } from "./mock-order-fixtures.js";

const main = async () => {
  const url = process.env.DATABASE_URL;

  if (!url) throw new Error("DATABASE_URL is required");

  const client = createDatabase(url);

  try {
    const inserted = await client.db.$transaction((tx) =>
      insertMockOrderFixtures(tx, new Date()),
    );

    console.log(JSON.stringify({ inserted }));
  } finally {
    await client.close();
  }
};

main().catch(() => {
  console.error(
    "Mock order seed failed. Check the database configuration and migrations.",
  );
  process.exitCode = 1;
});
