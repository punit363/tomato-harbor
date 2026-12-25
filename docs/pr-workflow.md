# Pull request workflow

1. Create a linked issue and short-lived feature branch.
2. Open a PR into main. GitHub Actions installs and verifies Bun 1.4.3, then runs all project JavaScript commands under Bun: frozen installation, formatting, lint, types, builds and component checks. Where the database workspace exists, migrations run twice against an ephemeral database followed by rolled-back constraint fixtures. No provider credentials or live LLM calls are used.
3. Inspect CI and review findings. Database migrations, authentication, budgets and refund changes always receive deliberate inspection.
4. The user has granted standing authorization: after inspecting the latest-head Codex review, resolving actionable findings and verifying required CI, enable GitHub auto-merge or merge without asking again. Merge dependencies first and retarget dependent PRs to main. Never bypass protections or interpret this as approval for new architectural choices. Enable GitHub auto-merge on the PR once ready. GitHub waits for required PR checks and resolved conversations, then merges with a merge commit. Auto-merge is opt-in for each PR; a passing CI run alone does not activate it.
5. Linked issues close through Closes references. Update Notion with evidence after merge.

## Codex review setup

Connect this repository in https://chatgpt.com/codex/settings/code-review and enable Automatic review. Codex follows AGENTS.md review guidance. This setting belongs to the user's Codex account and is separate from Git credentials.

An enabled integration can also be invoked by commenting @codex review. Do not equate an absent finding with a proof of correctness. AI review completion is not currently a required CI check, so inspect its result before enabling auto-merge.

## Branch protection

Require PRs, the unique PR checks status, an up-to-date branch, and conversation resolution. Apply protections to administrators as well. Keep force pushes and branch deletion disabled for main.

A mandatory second-person approval is intentionally omitted for this solo project, since authors cannot approve their own PRs. Deliberate inspection remains part of the workflow. No workflow automatically enables merging or uses write credentials to execute PR code. Auto-merge is performed by GitHub after an authorized maintainer enables it.

## Workflow maintenance

The workflow runs on pull requests and pushes to main. The ci/pr-checks push trigger bootstraps validation of this setup branch. Use workflow_dispatch for manual reruns after installation. If build tasks or checks change, update the workflow and protection settings together. The initial conditional migration steps allow this workflow to merge independently of the database feature PR.
