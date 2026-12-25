<!-- BEGIN:turborepo-agent-rules -->

# This is NOT the Turborepo you know

Turborepo configuration, task behavior, and CLI commands can vary between installed versions and may differ from your training data. Resolve the `turbo` package from this file's directory or relevant workspace; in monorepos, it may not be visible from the repository root. For example, run `node -p "require.resolve('turbo/package.json')"` from a workspace that depends on `turbo`.

Read `docs/README.md` inside that installed package first, then read the relevant pages from its `docs/` directory before changing Turborepo configuration or commands. Heed deprecation notices. These bundled docs match the installed package version and are available without network access.

This block is written and re-added by `turbo` before repository-scoped commands when an AI agent is detected. In the Turborepo source repository, its template is defined in `crates/turborepo-cli/src/cli/agent_guidance.rs`. Removing the managed block while updates are enabled means a later qualifying invocation will add it again. Set `"agentGuidance": true` in the root `turbo.json` or `turbo.jsonc` to opt in; this does not remove an existing block. Keep the block committed with your work to avoid an uncommitted change on the next agent invocation.
<!-- END:turborepo-agent-rules -->

# Project collaboration and delivery

## Task explanations and implementation

- Every time a task starts, explain to the user what the task is, why the change is needed, and how it will be implemented before implementation begins. Cover affected components, interactions, and important tradeoffs. Do not assume this is understood from earlier planning.
- Obtain explicit user approval before selecting or replacing frameworks, ORMs, databases, queues, external services, or other architectural technologies. Explain the options, tradeoffs, and implementation first. Do not treat an agent-authored plan as approval. Express and Prisma are approved choices.
- Read the relevant issue, specification, repository instructions, and existing code. Define testable acceptance criteria and reuse existing work.
- Explain a new workspace's responsibility and consumers before creating it. Add workspaces when needed.
- Organize code by feature and responsibility so humans can easily find it and follow interactions. Choose boundaries appropriate to each component: HTTP servers, queue workers, agents, and shared packages need different structures. Routes/controllers are an Express example, not a project-wide template. Split growing or mixed-responsibility modules, keep related logic together, and extract shared logic when useful. Avoid rigid folder layouts, arbitrary line limits, and unnecessary layers. Use https://github.com/punit363/perp-cex-v2 as a reference for readability and separation of concerns.
- PRIORITY: Keep code visually organized. Leave a blank line after each function and variable-declaration group, and between distinct logic blocks, guard clauses, setup, execution, and response/assertion steps. Keep closely related variables together. Apply this consistently in source and tests; do not rewrite generated files.
- Use arrow functions for new functions and callbacks. Use another form only when required by framework APIs or JavaScript semantics, such as dynamic `this`, constructors, or generators. Existing functions do not need a blanket refactor.
- Implement small, complete slices. Prioritize mandatory contest functionality before bonuses. Favor maintainable solutions and control provider and agent costs.
- Work autonomously within agreed scope. Ask when a choice materially changes behavior or risk. Preserve unrelated work, and report unrelated issues unless blocking or trivial to fix.

## GitHub flow

- Use short-lived branches from current main, such as `feat/database-schema` or `fix/budget-settlement`. Inspect local and remote state first; preserve unpublished commits and existing history.
- Create or reuse one issue per coherent deliverable. Include the problem, scope, acceptance criteria, dependencies, and Notion task link.
- Commit meaningful increments. Open focused PRs linking their issue and Notion task. Use `Closes #<number>` only when fully resolving the issue.
- Every PR must have a structured, detailed description in plain language for a reader who has not followed the chat. Explain its purpose and before/after behavior, affected components and how they change, request/data flow where relevant, and key code changes with file or symbol references. Include API/configuration/database impacts, verification evidence, limitations/risks, and issue/Notion links. Use headings, short paragraphs, tables or lists for easy reading. Scale detail to the change without omitting these topics; mark inapplicable items. Keep the description current as scope changes and never overstate test or review coverage.
- Review diffs and checks before merging. Prefer regular merge commits and follow user instructions for review, merging, and publication.
- Never add an agent co-author. Regenerate generated artifacts through their tools; follow formatting and changelog conventions.

## Progress tracking

- GitHub owns implementation details, bugs, technical discussion, and code review. Notion owns milestones, deadlines, task progress, rubric coverage, and demo evidence. Cross-link them without duplicating detailed requirements.
- Use Building when work starts, Checking during verification, Blocked for concrete dependencies, and Done after task-specific acceptance passes. A completed task does not complete its milestone.
- Record accessible evidence. Distinguish local commits, published commits, merged PRs, and deployments. Verify rubric coverage with measured evidence; never invent results or scores.

## Verification and handoff

- Run checks appropriate to risk and fix failures introduced by the change. Reproduce bugs and add meaningful regression tests. Inspect rendered UI and test native apps on the relevant platform when available.
- Obtain user permission before end-to-end tests across system boundaries. Existing permission for the same scope persists; an unanswered request is not approval. Component tests do not prove live integrations.
- Carefully verify accounting, refunds, tenant isolation, security, data loss, and migrations. Cover concurrency, authorization, retries, and idempotency where relevant. Never expose secrets or raw customer data.
- Summarize changes, verification, assumptions, limitations, and blockers, then update the issue, PR, and Notion with evidence.

## PR automation and code review

- Use GitHub Codex cloud review for every PR by default. Verify automatic review starts; if it does not, request it with `@codex review` without asking again. After code updates, ensure review covers the latest head commit and re-request if needed. Continue independent work while review runs instead of repeatedly polling.
- The user grants standing authorization to enable GitHub auto-merge or merge this project's feature and maintenance PRs without asking again once Codex review covers the latest head, actionable findings are resolved, and required CI passes. Merge dependencies first, retarget dependent PRs to main, and honor branch protections. Do not bypass checks or broaden feature scope under this authorization.
- Inspect cloud findings, address defects, and verify required CI before merging within the user-authorized scope. Do not substitute a full in-chat or local sub-agent review unless the user explicitly requests that mode. Local implementation checks and responding to findings still apply. If cloud review is unavailable, report the blocker without silently substituting another reviewer.
- Required GitHub Actions checks must pass before merging. Enable auto-merge only after inspecting review findings; do not enable it on every new PR automatically.
- Deliberately review migrations, authentication, budgets, and refund changes. AI review is advisory and does not replace tests or design understanding.
- Review for tenant isolation, atomic accounting, safe retries, PII exposure, cache correctness, and migration safety. Report actionable defects with file locations and verification steps.
