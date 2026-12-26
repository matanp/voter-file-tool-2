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

They go over SSH and stay out of Terraform. From the repo root on your machine, this copies them from the current server without saving them locally:

```bash
bash infrastructure/scripts/copy-env.sh report-server report-server-ubuntu
```

It turns the daily BOE scan off in the copy, so that only the current server scans. If the copy is cut short or a required setting is missing or empty, it fails and leaves the new server's `.env` as it was.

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
- **Current server's version:** steps 3 and 5 need it to run the same commit, including the scripts used below. A deploy loses jobs, so first run `sudo systemctl stop nginx` on it and wait: in `pm2 logs report-server`, every `received request` since the last start needs its `done` (a refused request or a failed callback has an error instead). Then run `pnpm deploy:report-server` on your machine and `sudo systemctl start nginx` on the server, even if the deploy failed.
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

Queued jobs live in memory, so a restart loses them, and each server has to finish its own. `set-boe-scan.sh` restarts a server safely: it stops nginx so that no job can arrive, waits until the log says `Job queue is empty` (that covers waiting jobs and the scan that follows a voter import), changes the setting, restarts, checks the log and starts nginx. Meanwhile the site marks new reports as failed, and people can ask again, so pick a time when no import is running. Ctrl-C while it waits starts nginx again and changes nothing. If it fails or the connection drops, check `systemctl is-active nginx` and the last `re-scan` line in the log.

1. Lower the TTL of the domain's A record on Vercel to 60 seconds, and wait out the old TTL.
2. Point the A record at the new static IP. `dig +short <domain>` shows when it has changed.
3. On the new server, `sudo certbot renew --dry-run` must pass. It can't before the switch.
4. Make one PDF and one large voter-list export from the site. Both must appear in the new server's `pm2 logs report-server`, and `pm2 status` must show no restarts. Note the peak memory: `grep VmHWM /proc/$(pm2 pid report-server)/status`.
5. Move the BOE scan, in this order, so that only one server ever scans. Go on to the second server only if the first ends with `✅`. A server scans 10 minutes after it starts, then daily.

   ```bash
   bash /opt/voter-file-tool/infrastructure/scripts/set-boe-scan.sh off    # on the older server
   bash /opt/voter-file-tool/infrastructure/scripts/set-boe-scan.sh on     # then on the new one
   ```

6. In `~/.ssh/config`, rename `report-server` to `report-server-old` and `report-server-ubuntu` to `report-server`. From here `pnpm deploy:report-server` deploys to the new server.
7. Put the TTL back.

## Going back

1. On the older server, check the certificate's date with `sudo certbot certificates`: it can't renew while DNS points elsewhere. Check that `systemctl is-active nginx` says `active`.
2. Point the A record at the older server's IP, and wait until `dig +short <domain>` shows it.
3. If the BOE scan was moved, run `set-boe-scan.sh off` on the new server, as in step 5. It waits for that server's jobs. If the server can't be reached, stop its instance in the Lightsail console instead, and if you ever start it again, turn its scan off within 10 minutes.
4. Only after that, run `set-boe-scan.sh on` on the older server.
5. Swap the SSH aliases back if they were changed.

## Deleting the older server

After about a week without problems:

1. In the Lightsail console, delete the instance `nodejs-report-server` in `us-west-2` and release its static IP, which is billed once it's unattached. Don't use Terraform for this.
2. Delete that server's local Terraform files, which hold secrets: `terraform.tfstate*` at the repo root and in `infrastructure/`, and `infrastructure/terraform.tfvars`. Keep `infrastructure/ubuntu-report-server/`.
3. Revoke the GitHub token that server was cloned with. The Ubuntu server clones without one.
4. In a PR, remove the root `main.tf`, `.terraform.lock.hcl` and `terraform.tfvars.example`, and what the docs say about them.

## Rebuilding this server

For after the switch, when `report-server` is this server. Terraform deletes it and builds a new one on the same static IP. Reports are down from step 2 until step 6.

1. On your machine, save the secrets and the certificate:

   ```bash
   mkdir -m 700 ~/report-server-rebuild
   scp report-server:/opt/voter-file-tool/apps/report-server/.env ~/report-server-rebuild/env
   ssh report-server 'sudo tar -C /etc -cz letsencrypt' > ~/report-server-rebuild/letsencrypt.tgz
   grep -c = ~/report-server-rebuild/env
   tar -tzf ~/report-server-rebuild/letsencrypt.tgz | grep live/    # lists fullchain.pem and privkey.pem
   ```

   Don't go on until both files are good: the next steps delete the originals. If the server is already gone, fill in `.env.example` instead, and get a new certificate in step 6 as in [step 4](#4-certificate).
2. On the server, `bash /opt/voter-file-tool/infrastructure/scripts/finish-jobs.sh`. It stops nginx and waits for the jobs to finish. Skip this if `pm2 status` shows the report server isn't online. To call the rebuild off after this, run `sudo systemctl start nginx`.
3. In `infrastructure/ubuntu-report-server`, on your machine:

   ```bash
   terraform apply -replace=aws_lightsail_instance.report_server
   ```

   The plan must replace the instance, its ports and the static IP attachment, and leave the static IP itself alone. If the apply stops halfway, run plain `terraform apply` to finish it.
4. The new server has a new SSH host key on the same IP, so SSH refuses to connect until you remove the old one. Compare the fingerprint SSH then shows with the one AWS gives before you accept it, because the secrets go over this connection:

   ```bash
   ssh-keygen -R <static ip>
   aws lightsail get-instance-access-details --instance-name report-server-ubuntu --region us-east-2 --query 'accessDetails.hostKeys[].[algorithm,fingerprintSHA256]' --output text
   ssh report-server sudo tail -f /var/log/user-data.log
   ```

   Wait for setup to end with the `report-server not started` warning, as in [step 1](#1-create).
5. Restore both, then deploy. Each line runs only if the one before it worked. Without a saved certificate, leave out the `tar` line:

   ```bash
   scp ~/report-server-rebuild/env report-server:/opt/voter-file-tool/apps/report-server/.env.new &&
     ssh report-server 'cd /opt/voter-file-tool/apps/report-server && chmod 600 .env.new && mv .env.new .env' &&
     ssh report-server 'sudo tar -C /etc -xz' < ~/report-server-rebuild/letsencrypt.tgz &&
     pnpm deploy:report-server
   ```

6. `ssh report-server 'bash /opt/voter-file-tool/infrastructure/scripts/enable-https.sh <domain>'`. Reports work again from here.
7. Run the checks in [step 3](#3-check-it-before-any-traffic) up to and including "From outside", with two differences. The `curl` prints 301, because nginx now redirects to HTTPS. The last `re-scan` line must say **enabled**, because this is the only server that scans. If it says disabled, run `set-boe-scan.sh on` on the server. For the reboot, run `finish-jobs.sh` first, because the server is in use; nginx starts again with it. Then `sudo certbot renew --dry-run` must pass, and a report made from the site must finish.
8. Delete `~/report-server-rebuild`: it holds secrets.
