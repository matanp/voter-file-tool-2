# Report server runbook

How to build the report server on Ubuntu 24.04 (Lightsail, `us-east-2`), check it, switch to it, go back, and delete the server it replaces. Settings and troubleshooting are in [DEPLOYMENT_SETUP.md](DEPLOYMENT_SETUP.md).

Everything here changes AWS, DNS or a live server, so an agent needs the maintainer's OK for each step.

- Terraform is in [ubuntu-report-server/](ubuntu-report-server/), with its own state. Run it from one checkout and keep that folder's `terraform.tfstate`: git ignores it, and without it Terraform would try to create a second server.
- **Never run Terraform from the repo root.** That `main.tf` is the older server's.
- `user-data.sh` clones `main`, so merge changes to the setup scripts before creating a server.
- `<domain>` is the report server's domain. `report-server` is the SSH alias of the server in use, which `pnpm deploy:report-server` also uses. `report-server-ubuntu` is the new one until the switch.

## 1. Create

```bash
ssh-keygen -t rsa -b 4096 -f ~/.ssh/report-server-ubuntu     # Lightsail documents only RSA keys for import
cd infrastructure/ubuntu-report-server
echo "ssh_public_key = \"$(cat ~/.ssh/report-server-ubuntu.pub)\"" > terraform.tfvars
terraform init
terraform plan      # first time: 5 to add, 0 to change, 0 to destroy
terraform apply
```

Add the printed `static_ip_address` to `~/.ssh/config`:

```
Host report-server-ubuntu
    HostName <static ip>
    User ubuntu
    IdentityFile ~/.ssh/report-server-ubuntu
```

Setup keeps running on the server after Terraform finishes. Follow it with `ssh report-server-ubuntu sudo tail -f /var/log/user-data.log`. It should end with one warning: `report-server not started`, because the secrets aren't there yet. If it stopped earlier, fix the cause, then on the server:

```bash
# The first line gets fixes merged since; the second is for a failure before the clone.
[ ! -d /opt/voter-file-tool ] || sudo git -C /opt/voter-file-tool pull origin main
[ -d /opt/voter-file-tool ] || sudo git clone https://github.com/matanp/voter-file-tool-2.git /opt/voter-file-tool
sudo bash /opt/voter-file-tool/infrastructure/scripts/00-setup-all.sh
```

## 2. Add the secrets and start

They go over SSH and stay out of Terraform. This copies them from the current server without saving them on your machine:

```bash
ssh report-server 'cat /opt/voter-file-tool/apps/report-server/.env' |
  ssh report-server-ubuntu 'umask 077; cat > /opt/voter-file-tool/apps/report-server/.env
    printf "\nBOE_FLAGGING_RESCAN_ENABLED=false\n" >> /opt/voter-file-tool/apps/report-server/.env'
```

The last line keeps the daily BOE scan, which is on by default, from running on both servers. The last value in the file wins.

With no server to copy from, fill in [.env.example](../apps/report-server/.env.example) on the new one, mode 600. `WEBHOOK_SECRET` and `START_JOB_SECRET` must match Vercel.

Then deploy, which builds and starts the server:

```bash
ssh -tt report-server-ubuntu 'bash -lic "bash /opt/voter-file-tool/scripts/deploy-lightsail.sh"'
```

## 3. Check it, before any traffic

On the new server:

```bash
node -v                                        # v24
sudo swapon --show; free -m                    # swap is at least 2 GB
systemctl is-enabled pm2-ubuntu nginx certbot.timer unattended-upgrades    # enabled, four times
pm2 describe report-server | grep -E 'status|interpreter|restarts'
pm2 logs report-server --nostream --lines 100 | grep re-scan    # the last line says disabled
curl -s -o /dev/null -w '%{http_code}\n' -X POST -H 'Content-Type: application/json' -d '{}' http://localhost/start-job    # 401
```

- **Reboot:** `sudo reboot`, reconnect, and run the same checks without starting anything by hand.
- **From outside:** `nc -zvw5 <static ip> 8080` must fail, and 22 and 80 must connect.
- **Exports:** while no reports run, `node infrastructure/scripts/check-largest-export.cjs` in `/opt/voter-file-tool` on both servers, with the same commit deployed. It uses made-up data and no storage. The two `sha256` values must match and the peaks should be close. A real export needs more memory; step 5 measures one.
- **PDFs:** fonts can differ between the servers, so compare every report type with [pdf-validation](../apps/report-server/pdf-validation/README.md). It writes only under its own prefix in storage. Copy `pdf-validation/.env.validation` over if the current server has one. On each server, in `apps/report-server`:

  ```bash
  pnpm -s run pdf-validation render --mode full --browser chrome
  ```

  On your machine, `verify` the current server's run first and approve its baselines if they aren't already, then `verify` the new server's run against them.

## 4. Certificate

The domain still points at the current server, so copy its certificate and renewal settings just before the switch:

```bash
ssh report-server 'sudo tar -C /etc -cz letsencrypt' | ssh report-server-ubuntu 'sudo tar -C /etc -xz'
ssh report-server-ubuntu 'bash /opt/voter-file-tool/infrastructure/scripts/enable-https.sh <domain>'
curl -s -o /dev/null -w '%{http_code}\n' --resolve <domain>:443:<static ip> https://<domain>/tailwind.css    # 200
```

With no server to copy from, point DNS at the new one first, then run this on it, followed by `enable-https.sh`:

```bash
sudo certbot certonly --nginx -d <domain> --agree-tos -m <email>
```

## 5. Switch

Queued jobs live in memory, so each server has to finish its own.

1. Lower the TTL of the domain's A record on Vercel to 60 seconds, and wait out the old TTL.
2. Check that no report or import is running, in the app and in `pm2 logs report-server` on the current server.
3. Point the A record at the new static IP. `dig +short <domain>` shows when it has changed.
4. On the new server, `sudo certbot renew --dry-run` must pass. It can't before the switch.
5. Make one PDF and one large voter-list export from the site. Both must appear in the new server's `pm2 logs report-server`, and `pm2 status` must show no restarts. Note the peak memory: `grep VmHWM /proc/$(pm2 pid report-server)/status`.
6. Move the BOE scan. Once the older server is idle, add `BOE_FLAGGING_RESCAN_ENABLED=false` to its `.env` and run `pm2 restart report-server` there. Then, while no report or import is running on the new server, remove that line from its `.env` and restart it too: a restart loses its jobs. A server scans 10 minutes after it starts, then daily.
7. In `~/.ssh/config`, rename `report-server` to `report-server-old` and `report-server-ubuntu` to `report-server`. From here `pnpm deploy:report-server` deploys to the new server.
8. Put the TTL back.

## Going back

Point the A record at the older server's IP, and swap the BOE scan setting and the SSH aliases back, restarting each server only while it's idle. Leave the new server running until its jobs finish. The older server can't renew its certificate while DNS points elsewhere, so check the date with `sudo certbot certificates` before relying on it.

## Deleting the older server

After about a week without problems:

1. In the Lightsail console, delete the instance `nodejs-report-server` in `us-west-2` and release its static IP, which is billed once it's unattached. Don't use Terraform for this.
2. Delete that server's local Terraform files, which hold secrets: `terraform.tfstate*` at the repo root and in `infrastructure/`, and `infrastructure/terraform.tfvars`. Keep `infrastructure/ubuntu-report-server/`.
3. Revoke the GitHub token that server was cloned with. The Ubuntu server clones without one.
4. In a PR, remove the root `main.tf`, `.terraform.lock.hcl` and `terraform.tfvars.example`, and what the docs say about them.

## Rebuilding this server

`terraform apply -replace=aws_lightsail_instance.report_server` deletes the server, builds a new one and moves the static IP to it, so reports are down until steps 2 and 4 are done. First save the `.env` and `/etc/letsencrypt` somewhere safe, or be ready to recreate them.
