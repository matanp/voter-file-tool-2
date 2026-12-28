# Report Server Deployment Setup

To create a server, switch to it or go back, follow [UBUNTU_RUNBOOK.md](UBUNTU_RUNBOOK.md). This page covers its settings and troubleshooting.

The repo root's `main.tf` describes the older Bitnami server. AWS no longer creates servers from that image, so never apply it: it is kept only until that server is deleted.

## Settings

They live in `/opt/voter-file-tool/apps/report-server/.env` on the server; [.env.example](../apps/report-server/.env.example) describes each one. After a change, run `bash /opt/voter-file-tool/infrastructure/scripts/finish-jobs.sh`, which stops nginx and waits for running and waiting jobs, then `pm2 restart report-server` and `sudo systemctl start nginx`. A restart without it loses those jobs.

**WEBHOOK_SECRET:** Set the same value in the server's `.env` and your frontend environment (Vercel). A mismatch makes the frontend refuse report callbacks, so reports stay "Generating". Sentry reports it if `SENTRY_DSN` is set.

**START_JOB_SECRET:** Signs the jobs the frontend sends to the report server. Set the same value in both places, and make it different from `WEBHOOK_SECRET`. If it's missing or doesn't match, the report server answers every `/start-job` with 401 and no report can start. To set it up on a running system: set it on Vercel and in the box's `.env`, then deploy the frontend, then the report server.

**nginx limits on an existing instance:** the body size and `/start-job` rate limits are in `infrastructure/configs/nginx-limits.conf`. New instances get them during setup; `scripts/deploy-lightsail.sh` doesn't touch nginx, so after a change to that file run:

```bash
sudo cp /opt/voter-file-tool/infrastructure/configs/nginx-limits.conf /etc/nginx/conf.d/report-server-limits.conf
sudo nginx -t && sudo systemctl reload nginx
```

## Frontend environment

Set these in your frontend (Vercel) environment:

- `PDF_SERVER_URL` = `https://<your-domain>` (where the report-server is reachable)
- `WEBHOOK_SECRET` = same value as in the server's `.env` (required for report callbacks)
- `START_JOB_SECRET` = same value as in the server's `.env` (required to start reports)

## Verification

After setup, verify:
1. DNS: `<your-domain>` resolves to `<your-server-ip>`
2. SSL: `https://<your-domain>` works with valid certificate
3. Backend: Server responds on port 8080 (via nginx on 80/443)
4. Version: `curl https://<your-domain>/version` returns the commit the running server was built from, and when it started
5. Frontend: Can communicate with backend; reports complete successfully (WEBHOOK_SECRET and START_JOB_SECRET match)

## Troubleshooting

### DNS not resolving?
- Wait a few minutes for DNS propagation
- Check with: `dig <your-domain>` or `nslookup <your-domain>`

### Certbot fails?
- Ensure DNS is fully propagated
- Ensure port 80 is open and accessible
- Check nginx is running: `sudo systemctl status nginx`

### Backend not responding?
- Load nvm first if needed: `source ~/.nvm/nvm.sh && nvm use default`
- Check pm2: `pm2 status`
- Check logs: `pm2 logs report-server`
- Check nginx: `sudo nginx -t` and `sudo systemctl status nginx`

### Server hung / out of memory?
The instance is a 1 GB `micro_3_0`. Provisioning adds `/swapfile-voter-file-tool` so total swap is at least 2 GB (the provisioning log prints `💾 Swap: <N> MB`). A cold `pnpm install` or a report render can still exhaust memory.

- If SSH doesn't respond, reboot from your machine:
  `aws lightsail reboot-instance --instance-name report-server-ubuntu --region us-east-2`
  (the older server is `nodejs-report-server` in `us-west-2`). On the Ubuntu server, PM2 starts the report server again at boot.
- Once in: `free -h`, `sudo swapon --show`, and `sudo dmesg -T | grep -i -E "oom|killed process"` to see what was killed.
- The report server's memory is capped in `apps/report-server/ecosystem.config.js`: `--max-old-space-size=384` and
  PM2's `max_memory_restart: '700M'`. If node goes past either one, it's restarted instead of growing until the box
  swaps itself unresponsive. A rising `↺` count in `pm2 status` usually means one of them fired. `pm2 logs report-server --err`
  shows `Reached heap limit` for the heap cap, and `~/.pm2/pm2.log` shows `exceeds --max-memory-restart value` for the
  RSS limit. Any job in progress at that point is lost.
- Before `scripts/deploy-lightsail.sh`, check the pnpm store matches. As the SSH user, from `/opt/voter-file-tool`,
  `pnpm store path` must equal `storeDir` in `node_modules/.modules.yaml`, and
  `sudo find ~/.local/share/pnpm ~/.cache/pnpm -maxdepth 3 ! -user $(whoami)` must print nothing.
  Otherwise pnpm 8 silently deletes `node_modules` and reinstalls everything from scratch, even with `CI=true`. Provisioning and deployment both install through `scripts/pnpm-install-low-memory.sh`, which runs `scripts/check-pnpm-store.sh` first. The check compares the store paths (not ownership) and aborts on a mismatch; deployment also runs it before stopping the service. Fix the store configuration or ownership before retrying.
- `scripts/deploy-lightsail.sh` stops `report-server` before installing and restarts it at the end. If a step fails or the deploy is killed partway (Ctrl-C, dropped SSH), it restarts `report-server` itself. That restart is best-effort: after a failed install it runs on a half-updated `node_modules` and may crash-loop, so check `pm2 status report-server` and re-run the deploy. A `kill -9` or a frozen box skips it, so run the deploy inside `tmux` and `pm2 restart report-server` if needed.
