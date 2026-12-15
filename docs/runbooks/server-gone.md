# Runbook: the server is gone

For when the VM can't be brought back: the disk died, the host is lost, or it can't be trusted any
more. This takes you from nothing to the family signed in again. The details of each step are in
the [admin guide](../guides/admin.md) and the [README](../../README.md); this page is the order
to do them in.

In the examples the address is `familyos.example.com` and `<you>` is your own user on the new
server.

## Recovery targets (the owner's call)

- **Data lost (RPO): at most 24 hours.** The nightly backup is the newest copy, so anything
  entered since it ran is gone.
- **Time to recover (RTO): one business day.** From deciding to rebuild to the family using the
  app again.

If a step here would take you past either, say so to the family early.

## What you need before you start

From the password manager (names only here, never the values):

- The settings file, `familyos.env`, whole. Above all `BETTER_AUTH_SECRET` and
  `INTEGRATION_ENCRYPTION_KEY` (and `INTEGRATION_ENCRYPTION_KEY_PREVIOUS`, or any older key, if
  the backup was made before a key change). **A backup can't be used without the keys it was
  made with.**
- The **backup key** (the line starting `AGE-SECRET-KEY-`), and its public key (`age1…`).
- The database password (`db_password`, the same one as in `MIGRATE_DATABASE_URL`).
- Access to the off-site backups: the bucket's or OneDrive's sign-in, or the rclone remote's
  settings and key.
- A Cloudflare sign-in that can manage the tunnel and Access, and the DNS-only API token for
  break-glass (`cf_dns_token`), or make new ones.
- The Microsoft app registration's details (`MICROSOFT_CLIENT_ID`, `MICROSOFT_TENANT_ID`,
  `MICROSOFT_CLIENT_SECRET`), if the family signs in with Microsoft.
- A GitHub sign-in for `gh` (any account; it only reads).

## Steps

1. **A new VM.** Debian, 2 cores, 4 GB of memory, 32 GB of disk. Disk encryption is optional
   (admin guide §3): decide before installing Debian, and keep any new passphrase in the
   password manager. Docker
   from Docker's own packages, and `git`, `age` and `rclone`. Admin guide §3: only you in the
   `docker` group, the code cloned to `/opt/familyos`, the backup folders made, the NAS mounted.
   Check the code out at the newest commit on `main` (the newest code runs any older backup: its
   migrations bring the data forward):

   ```bash
   cd /opt/familyos && git fetch && git checkout <a commit on main>
   # Compose needs a version for every command; step 7 saves it in .env.
   export FAMILYOS_VERSION=sha-$(git rev-parse HEAD)
   ```

   Stay in this shell until step 7.

2. **Settings and secrets.** Admin guide §4. Put `familyos.env` back from the password manager
   into `/etc/familyos/familyos.env` (600), `db_password` and `cf_dns_token` into
   `/etc/familyos/secrets` (the tunnel's token comes in step 6: an empty `tunnel_token` until then), and the
   backup's **public** key into `/etc/familyos/backup-recipients.txt`. Keep the same
   `BETTER_AUTH_URL`: passkeys only work at the address they were made for.

3. **The newest backup.** From the NAS if it survived, otherwise off site. The newest
   `familyos-<time>.dump.age` and its `.counts` file, into `/var/backups/familyos`:

   ```bash
   rclone lsf <remote> --include 'familyos-*' | sort | tail -n 2
   rclone copy <remote> /var/backups/familyos --include 'familyos-<time>.*'
   ```

   If the newest one won't decrypt or restore, take the night before; the `weekly/` and
   `monthly/` folders go further back.

4. **Prove it restores** (optional when time is short, but it's quick). It asks for the backup
   key, restores into a throwaway stack and checks the row counts:

   ```bash
   scripts/restore-drill.sh /var/backups/familyos/familyos-<time>.dump.age
   ```

5. **Start the database and restore into it.**

   ```bash
   docker compose -f docker-compose.prod.yml up -d --wait db
   ```

   Then the restore commands in admin guide §13 ("Putting back a nightly dump"), up to and
   including `shred` (skip `stop app`: the app isn't running). Don't start the app yet.

6. **The tunnel.** If the old tunnel's token is in the password manager, put it back in
   `/etc/familyos/secrets/tunnel_token` (owned by 65532, mode 400). Otherwise, in Cloudflare Zero
   Trust → Networks → Tunnels, delete the old tunnel, make a new one with the same public
   hostname to `http://app:3000`, and use its token. The Access application and its policy
   don't change.

7. **Deploy.** `scripts/deploy.sh` checks the images' signed records, backs up the restored
   database once more, pins the images, runs the migrations (which also make the app's own
   database login again) and starts the app and the tunnel.

8. **Check.**
   - `docker compose -f docker-compose.prod.yml ps`: everything up, the app healthy.
   - Sign in at `https://familyos.example.com` from a phone, through Cloudflare Access.
   - Settings → Data & backups → **System**: the encryption key check says all on the current key
     (a wrong `INTEGRATION_ENCRYPTION_KEY` shows here).
   - Something recent is there (yesterday's chores, the last dose given) and money jars open
     for their members.

9. **Back to normal running.** Put back the nightly backup in your crontab and root's
   break-glass lines (admin guide §12 and §14), run the backup once by hand, and get the first
   break-glass certificate. Tell the family what, if anything, was lost since the backup.
   Bank feeds and Microsoft connections carry over; anything that fails to sync gets reconnected
   in its own settings.

## Key escrow

Keep a sealed copy of the keys above where a second adult in the family can reach them without
you: a shared vault in the family's password manager is the simple way, or a sealed envelope
with the printed keys in a safe place. At least `familyos.env`, the backup key and the off-site
storage's sign-in.

Why: the backups are encrypted, and so is what's inside them. Lose the backup key or
`INTEGRATION_ENCRYPTION_KEY` and every backup is unreadable: the data is gone even though the
copies are fine. If the only person who knows them is unavailable, nobody can do this runbook.
Check the copy each time a key changes, and in the routine every few months.

## What's kept

The owner's call: medicine and money history are kept indefinitely. Nothing in the app removes them,
and a restore brings them back with everything else.
