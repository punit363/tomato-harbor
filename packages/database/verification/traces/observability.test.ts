import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createBudgetStore } from "../../src/index.js";
import { fixture, verify } from "./observability.fixtures.js";

verify(
  "search deduplicates terminal records, isolates teams, respects exclusive upper bounds and paginates tied timestamps",
  async (t) => {
    const f = await fixture();
    const first = f.event({ status: "error" });
    const replacement = f.event({
      requestId: first.requestId,
      status: "success",
      occurredAt: "2001-01-01T13:00:00Z",
    });
    const second = f.event({ occurredAt: replacement.occurredAt });
    const third = f.event({ occurredAt: f.window.from.toISOString() });
    const excluded = [
      f.event({ occurredAt: f.window.to.toISOString() }),
      f.event({ teamId: f.otherTeamId }),
      f.event({ kind: "attempt" }),
    ];

    t.after(() => f.cleanup());

    for (const event of [first, replacement, second, third, ...excluded])
      await f.traces.persist(event);

    const page1 = await f.store.search({ ...f.window, limit: 1 });
    const page2 = await f.store.search({
      ...f.window,
      limit: 1,
      before: page1.next!,
    });
    const page3 = await f.store.search({
      ...f.window,
      limit: 1,
      before: page2.next!,
    });
    const errors = await f.store.search({
      ...f.window,
      limit: 10,
      status: "error",
    });

    assert.equal(
      new Set(
        [...page1.items, ...page2.items, ...page3.items].map(
          (event) => event.requestId,
        ),
      ).size,
      3,
    );
    assert.equal(page3.items[0]?.requestId, third.requestId);
    assert.equal(page3.next, null);
    assert.equal(errors.items.length, 0);
  },
);

verify(
  "timeline orders out-of-order attempts and budget events and identifies missing terminal histories",
  async (t) => {
    const f = await fixture();
    const terminal = f.event({ occurredAt: "2001-01-01T12:00:03Z" });
    const failed = f.event({
      requestId: terminal.requestId,
      kind: "attempt",
      provider: "openai",
      status: "error",
      ordinal: 1,
      occurredAt: "2001-01-01T12:00:01Z",
    });
    const fallback = f.event({
      requestId: terminal.requestId,
      kind: "attempt",
      provider: "gemini",
      status: "success",
      ordinal: 2,
      occurredAt: "2001-01-01T12:00:02Z",
    });
    const budget = f.event({
      requestId: terminal.requestId,
      kind: "budget",
      status: "uncertain",
      occurredAt: "2001-01-01T12:00:04Z",
    });

    t.after(() => f.cleanup());
    await f.traces.persist(terminal);
    await f.traces.persist(budget);
    await f.traces.persist(fallback);
    await f.traces.persist(failed);

    const matching = await f.store.search({
      ...f.window,
      limit: 10,
      provider: "gemini",
    });
    const result = await f.store.timeline(terminal.requestId);
    const partial = f.event({ kind: "attempt" });

    await f.traces.persist(partial);

    assert.deepEqual(
      result?.events.map((event) => event.eventId),
      [failed, fallback, terminal, budget].map((event) => event.eventId),
    );
    assert.equal(matching.items[0]?.requestId, terminal.requestId);
    assert.equal(matching.items.length, 1);
    assert.equal(result?.terminalObserved, true);
    assert.equal(result?.truncated, false);
    assert.equal(
      (await f.store.timeline(partial.requestId))?.terminalObserved,
      false,
    );
    assert.equal(await f.store.timeline(randomUUID()), null);
  },
);

verify(
  "timelines cap output at 500 events and report truncation",
  async (t) => {
    const f = await fixture();
    const base = f.event({ kind: "attempt" });

    t.after(() => f.cleanup());

    const events = Array.from({ length: 501 }, () =>
      f.event({ ...base, eventId: randomUUID() }),
    );

    // Fixture insertion uses the same database invariants without 501 separate transactions.
    await f.database.db.traceRecord.createMany({
      data: events.map((event) => ({
        eventId: event.eventId,
        requestId: event.requestId,
        teamId: f.teamId,
        kind: event.kind,
        occurredAt: new Date(event.occurredAt),
        fingerprint: "a".repeat(64),
        event,
      })),
    });

    const result = await f.store.timeline(base.requestId);

    assert.equal(result?.events.length, 500);
    assert.equal(result?.truncated, true);
  },
);

verify(
  "analytics count unique terminal requests and calculate quantiles from request durations only",
  async (t) => {
    const f = await fixture();
    const first = f.event({
      durationMs: 10,
      routeAttempts: 2,
      fallbackAttempted: true,
    });
    const items = [
      first,
      f.event({
        durationMs: 20,
        status: "error",
        routeAttempts: 1,
        fallbackAttempted: false,
      }),
      f.event({ durationMs: 30, status: "cancelled" }),
      f.event({ durationMs: 40, routeAttempts: 0, fallbackAttempted: false }),
      f.event({
        requestId: first.requestId,
        durationMs: 1,
        occurredAt: "2001-01-01T11:00:00Z",
      }),
      f.event({ kind: "attempt", durationMs: 5000 }),
      f.event({ teamId: f.otherTeamId, durationMs: 10000 }),
    ];

    t.after(() => f.cleanup());

    for (const item of items) await f.traces.persist(item);

    const result = await f.store.summary(f.window);
    const empty = await f.store.summary({ ...f.window, teamId: randomUUID() });

    assert.deepEqual(result.traffic, {
      requests: "4",
      successes: "2",
      errors: "1",
      cancellations: "1",
      latencySamples: "4",
      errorRate: 0.25,
      p50Ms: 25,
      p95Ms: 38.5,
      fallbackAttempts: "1",
      routingSamples: "2",
      fallbackRate: 0.5,
    });
    assert.deepEqual(result.confirmedSpend, {
      settlements: "0",
      tokens: "0",
      nanorupees: "0",
    });
    assert.equal(empty.traffic.p95Ms, null);
    assert.equal(empty.traffic.fallbackRate, null);
    assert.equal(empty.traffic.errorRate, null);
    assert.equal(empty.traffic.requests, "0");
  },
);

verify(
  "confirmed spend uses settlement time independently of traces, preserves precision and pages by team",
  async (t) => {
    const f = await fixture();
    const db = f.database.db;
    const budgets = createBudgetStore(db);
    const amount = 9007199254740993n;

    t.after(() => f.cleanup());
    await db.team.createMany({
      data: [
        { id: f.teamId, name: "Synthetic analytics fixture" },
        { id: f.otherTeamId, name: "Other synthetic analytics fixture" },
      ],
    });

    for (const teamId of [f.teamId, f.otherTeamId]) {
      const id = randomUUID();

      await budgets.reserve({
        teamId,
        id,
        tokens: 10n,
        nanorupees: amount,
        pricingVersion: `pricing-v1-${"a".repeat(64)}`,
        pricingSnapshot: {
          version: `pricing-v1-${"a".repeat(64)}`,
          source: "synthetic",
        },
      });
      await budgets.settle(teamId, id, { tokens: 7n, nanorupees: amount });
      await db.budgetSettlement.update({
        where: { teamId_reservationId: { teamId, reservationId: id } },
        data: { createdAt: new Date("2001-01-01T12:00:00Z") },
      });
    }

    const heldId = randomUUID();

    await budgets.reserve({
      teamId: f.teamId,
      id: heldId,
      tokens: 100n,
      nanorupees: amount,
      pricingVersion: `pricing-v1-${"a".repeat(64)}`,
      pricingSnapshot: {
        version: `pricing-v1-${"a".repeat(64)}`,
        source: "synthetic",
      },
    });
    await budgets.markUncertain(f.teamId, heldId);
    await f.traces.persist(
      f.event({ kind: "budget", status: "settled", totalNanorupees: "999" }),
    );

    const scoped = await f.store.summary(f.window);
    const { from, to } = f.window;
    const global = await f.store.summary({ from, to });
    const first = await f.store.spend({ from, to, limit: 1 });
    const second = await f.store.spend({
      from,
      to,
      limit: 1,
      afterTeamId: first.nextTeamId!,
    });
    const filtered = await f.store.spend({ ...f.window, limit: 100 });
    const excluded = await f.store.summary({
      ...f.window,
      to: new Date("2001-01-01T12:00:00Z"),
    });

    assert.equal(scoped.traffic.requests, "0");
    assert.deepEqual(scoped.confirmedSpend, {
      settlements: "1",
      tokens: "7",
      nanorupees: amount.toString(),
    });
    assert.equal(global.confirmedSpend.nanorupees, (amount * 2n).toString());
    assert.equal(first.items.length, 1);
    assert.equal(second.items.length, 1);
    assert.notEqual(first.items[0]?.teamId, second.items[0]?.teamId);
    assert.equal(second.nextTeamId, null);
    assert.equal(filtered.items[0]?.teamId, f.teamId);
    assert.equal(filtered.items.length, 1);
    assert.equal(excluded.confirmedSpend.nanorupees, "0");
  },
);

verify(
  "database query boundary rejects unbounded windows, invalid identifiers and page sizes",
  async (t) => {
    const f = await fixture();

    t.after(() => f.cleanup());

    await assert.rejects(f.store.search({ ...f.window, limit: 101 }));
    await assert.rejects(f.store.timeline("private@example.com"));
    await assert.rejects(
      f.store.summary({ ...f.window, to: new Date("2002-01-01") }),
    );
    await assert.rejects(
      f.store.summary({ ...f.window, from: new Date("invalid") }),
    );
    await assert.rejects(
      f.store.spend({ ...f.window, limit: 1, afterTeamId: "invalid" }),
    );
  },
);

verify(
  "session trace filtering keeps reused session IDs and provider attempts scoped to one team",
  async (t) => {
    const f = await fixture();
    const sessionId = randomUUID();
    const first = f.event({ sessionId });
    const second = f.event({ sessionId });
    const unrelated = f.event({ sessionId: randomUUID() });
    const legacy = f.event();
    const otherTeam = f.event({ sessionId, teamId: f.otherTeamId });
    const otherAttempt = f.event({
      sessionId,
      requestId: first.requestId,
      kind: "attempt",
      teamId: f.otherTeamId,
      provider: "openai",
    });
    const ownAttempt = f.event({
      sessionId,
      requestId: second.requestId,
      kind: "attempt",
      provider: "openai",
    });

    t.after(() => f.cleanup());

    for (const event of [
      first,
      second,
      unrelated,
      legacy,
      otherTeam,
      otherAttempt,
      ownAttempt,
    ]) {
      await f.traces.persist(event);
    }

    const page = await f.store.search({ ...f.window, sessionId, limit: 1 });
    const next = await f.store.search({
      ...f.window,
      sessionId,
      limit: 1,
      before: page.next!,
    });
    const provider = await f.store.search({
      ...f.window,
      sessionId,
      limit: 10,
      provider: "openai",
    });

    assert.deepEqual(
      new Set([...page.items, ...next.items].map((event) => event.requestId)),
      new Set([first.requestId, second.requestId]),
    );
    assert.deepEqual(
      provider.items.map((event) => event.requestId),
      [second.requestId],
    );
    assert.equal(
      (await f.store.timeline(second.requestId))?.events[0]?.sessionId,
      sessionId,
    );
    assert.equal(
      (await f.store.timeline(legacy.requestId))?.events[0]?.sessionId,
      undefined,
    );
    assert.equal(
      (
        await f.store.search({
          ...f.window,
          teamId: f.otherTeamId,
          sessionId,
          limit: 10,
        })
      ).items[0]?.requestId,
      otherTeam.requestId,
    );
    await assert.rejects(
      f.store.search({ ...f.window, teamId: undefined, sessionId, limit: 10 }),
    );
    await assert.rejects(
      f.traces.persist(f.event({ sessionId, teamId: undefined })),
    );
  },
);
