import { createDatabase, createMockRefundActions } from "@tomato/database";
import { z } from "zod";
import { createAgentGateway } from "./gateway-client.js";
import { createRefundApp } from "./http/refund-app.js";

const secrets = z.string().regex(/^[A-Za-z0-9_-]{43,128}$/);
const settings = z
  .object({
    DATABASE_URL: z.string().min(1),
    REFUND_AGENT_GATEWAY_ORIGIN: z.string().min(1),
    REFUND_AGENT_TEAM_KEY: z.string().min(1),
    REFUND_AGENT_ALLOW_COMPOSE_GATEWAY: z
      .enum(["true", "false"])
      .default("false"),
    REFUND_PUBLIC_ORIGIN: z.url(),
    REFUND_DEMO_ALEX_CODE: secrets,
    REFUND_DEMO_SAM_CODE: secrets,
    REFUND_AGENT_HOST: z.string().min(1).default("127.0.0.1"),
    REFUND_AGENT_PORT: z.coerce.number().int().min(1).max(65535).default(4002),
  })
  .refine((env) => env.REFUND_DEMO_ALEX_CODE !== env.REFUND_DEMO_SAM_CODE);

const main = async () => {
  const config = settings.parse(process.env);
  const publicUrl = new URL(config.REFUND_PUBLIC_ORIGIN);
  const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(
    publicUrl.hostname,
  );

  if (
    publicUrl.origin !== config.REFUND_PUBLIC_ORIGIN ||
    !(
      publicUrl.protocol === "https:" ||
      (loopback && publicUrl.protocol === "http:")
    )
  ) {
    throw new Error(
      "Set an HTTPS public origin or a loopback development origin",
    );
  }

  const gateway = createAgentGateway({
    origin: config.REFUND_AGENT_GATEWAY_ORIGIN,
    teamKey: config.REFUND_AGENT_TEAM_KEY,
    allowComposeGateway: config.REFUND_AGENT_ALLOW_COMPOSE_GATEWAY === "true",
  });
  const database = createDatabase(config.DATABASE_URL);
  const app = createRefundApp({
    gateway,
    actions: createMockRefundActions(database.db),
    listOrderIds: async (customerId) => {
      const rows = await database.db.mockOrder.findMany({
        where: { customerId },
        select: { id: true },
        orderBy: { id: "asc" },
        take: 20,
      });

      return rows.map((row) => row.id);
    },
    codes: {
      "demo-alex": config.REFUND_DEMO_ALEX_CODE,
      "demo-sam": config.REFUND_DEMO_SAM_CODE,
    },
    publicOrigin: publicUrl.origin,
  });
  const server = app.listen(config.REFUND_AGENT_PORT, config.REFUND_AGENT_HOST);

  server.once("listening", () =>
    console.log("Refund agent service is listening"),
  );
  server.once("error", () => {
    console.error("Refund agent could not listen");
    process.exitCode = 1;
    void database.close();
  });

  const stop = () => {
    server.close(() => void database.close());
  };

  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
};

main().catch(() => {
  console.error("Refund agent configuration is invalid");
  process.exitCode = 1;
});
