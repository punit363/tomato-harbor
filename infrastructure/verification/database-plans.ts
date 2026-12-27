import assert from "node:assert/strict";
import { digestKey } from "../../apps/gateway/src/services/api-keys.service.js";
import type { GatewayFixture } from "./gateway-fixture.js";

type Plan = {
  "Node Type": string;
  "Index Name"?: string;
  "Actual Rows": number;
  Plans?: Plan[];
};

const summarize = (plan: Plan): string[] => [
  `${plan["Node Type"]}${plan["Index Name"] ? ` (${plan["Index Name"]})` : ""}: ${plan["Actual Rows"]}`,
  ...(plan.Plans ?? []).flatMap(summarize),
];

export const verifyDatabasePlans = async (fixture: GatewayFixture) => {
  const key = await fixture.regularKey();
  const digest = digestKey(key);
  const identity = await fixture.identity.authenticate(digest, true);

  assert.ok(identity?.chatPolicies);

  // This database belongs to the fixture. Seed realistic digest cardinality for the plan.
  await fixture.db.$executeRaw`
    INSERT INTO api_keys (team_id, digest, prefix, name)
    SELECT ${identity.teamId}::uuid, lpad(to_hex(i), 64, '0'), 'tm_fixture0', 'Plan fixture'
    FROM generate_series(1, 5000) AS i`;
  await fixture.db.$executeRaw`ANALYZE api_keys`;

  const rows = await fixture.db.$queryRaw<
    { "QUERY PLAN": { Plan: Plan; "Execution Time": number }[] }[]
  >`
    EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
    SELECT k.team_id, tp.config, rp.config
    FROM api_keys k
    JOIN teams t ON t.id = k.team_id
    LEFT JOIN team_topic_policies tp ON tp.team_id = t.id
    LEFT JOIN team_routing_policies rp ON rp.team_id = t.id
    LEFT JOIN evaluation_runs r ON r.team_id = k.team_id AND r.worker_key_id = k.id
    LEFT JOIN api_keys c ON c.team_id = r.team_id AND c.id = r.creator_key_id
    WHERE k.digest = ${digest} AND k.revoked_at IS NULL AND t.active
      AND (t.contest_expires_at IS NULL OR t.contest_expires_at > clock_timestamp())
      AND (r.id IS NULL OR (
        r.status = 'running' AND r.lease_until > clock_timestamp()
        AND r.started_at > clock_timestamp() - interval '30 minutes'
        AND c.id IS NOT NULL AND c.revoked_at IS NULL
      ))
    LIMIT 1`;
  const measured = rows[0]?.["QUERY PLAN"]?.[0];

  assert.ok(measured);
  assert.equal(measured.Plan["Actual Rows"], 1);
  console.log(
    JSON.stringify({
      identityPlan: summarize(measured.Plan),
      serverExecutionMs: measured["Execution Time"],
      fixtureKeys: 5000,
    }),
  );
};
