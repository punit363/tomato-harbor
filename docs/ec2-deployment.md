# Automatic EC2 releases

A push to main runs the [validation workflow](../.github/workflows/pr-checks.yml). After validation, a native ARM64 runner builds the existing Dockerfile from a clean public checkout. Pull requests also build the image but cannot publish it through the publish job. Only the main publish job has write access. It receives the compressed build, checks its SHA-256, checks main and replaces the asset on the public `ec2-latest` prerelease. Its tag stays at the initial publication. Use the successful Actions run to identify the build.

The Ubuntu EC2 host checks for updates every three minutes after the previous poll completes. It uses outbound HTTPS with no GitHub credential or AWS key. Keep SSH restricted to operator addresses. The image is public. Never include production credentials or private build inputs in the repository or image.

## Install once or update the host scripts

From a reviewed checkout, copy only `infrastructure/ec2` to the Tomato Ubuntu host. Run the installer as ubuntu. It requires the existing healthy Tomato Harbor Compose project, the judge profile, systemd, noninteractive sudo for Docker and installation, jq and curl. It discovers the active release directory from the web container. Install after the first successful main publication. The helper scripts are pinned on the host until explicitly reinstalled.

```sh
ssh tomato 'mkdir -p ~/tomato-harbor/incoming'
scp -r infrastructure/ec2 tomato:~/tomato-harbor/incoming/
ssh tomato 'bash ~/tomato-harbor/incoming/ec2/install.sh'
```

Replace `tomato` with the SSH alias for this instance. No production variables need to be added to GitHub.

## What actually changes

- The poller accepts only a successful push workflow from the origin main branch. It verifies the downloaded archive against the digest recorded independently in that run’s publish job name, then checks the ARM64 image label, revision, host layout and current main SHA. A failed download or mismatched image leaves the running services untouched.
- The installer and poller use the same lock. A managed `compose.override.yaml` selects the image for web, gateway, both active workers, refund agent, judge gateway and the migration helper. The helper stays stopped. The judge gateway still runs its existing migration check at startup against its isolated database. Use the override for later Compose operations. The host’s private `.env.compose`, original release markers, Caddy, databases and Redis stay in place. The experiments profile is outside this stack.
- Compose waits for application health. Caddy must then serve the gateway health response and homepage with a trusted HTTPS certificate over loopback. Restarts may briefly interrupt requests and invalidate in-memory sessions. This is a single instance deployment.
- A failed activation restores the prior per-service images and blocks that SHA until an explicit retry. A pending journal triggers recovery on the next poll after interruption. Older automated images are removed after successful activation, keeping the current and previous release. Other Docker resources are left alone.
- Changes to the Compose file, Caddyfile, Prisma tree, Prisma configuration or migration script require a planned operator rollout with database backup, migration and compatibility checks. The poller stops before activation on a mismatch and blocks that revision until you run resume. Review any changes to the deployment scripts or systemd units and reinstall them separately. Image rollback cannot reverse a database migration.

## Operate on EC2

```sh
cd ~/tomato-harbor/deploy
systemctl list-timers tomato-deploy.timer
sudo journalctl -u tomato-deploy.service -n 50 --no-pager
head -1 "$(cat root)/compose.override.yaml"
sudo systemctl start tomato-deploy.service   # check now
touch paused                                 # pause future checks
bash bin/deploy.sh rollback                   # restore previous images and pause
bash bin/deploy.sh resume                     # clear pause and failed SHA, retry latest
```

Wait for any currently running service to finish before manual rollback. If recovery fails, inspect the journal and Docker health before resuming. Do not delete the pending journal, the old images or volumes. A green publish job proves image availability. Verify the active host revision and HTTPS separately.

Run `bash infrastructure/ec2/test.sh` on Linux with jq to exercise the rollback and source selection logic with fixtures.
