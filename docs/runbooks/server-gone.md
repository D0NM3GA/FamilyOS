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
- The **backup key** (the line starting `AGE-SECRET-KEY-`). Its public key comes from it: on your own
  computer, with `age` 1.4 or newer, put that line in a file and run `age-keygen -y <file>`, then delete the
  file. If the keys were changed since the backup was made, use the key from before the change.
- The database password (`db_password`, the same one as in `MIGRATE_DATABASE_URL`).
- Access to the off-site backups: the bucket's or OneDrive's sign-in, or the rclone remote's
  settings and key.
- For a server reached through Cloudflare: a Cloudflare sign-in that can manage the tunnel and
  Access, and the DNS-only API token for break-glass (`cf_dns_token`), or make new ones.
- For a server reached at home: the DNS company's token (`dns.env`), or make a new one.
- The Microsoft app registration's details (`MICROSOFT_CLIENT_ID`, `MICROSOFT_TENANT_ID`,
  `MICROSOFT_CLIENT_SECRET`), if the family signs in with Microsoft.
- The installer's other answers: the backup's public key, the NAS share's address (and its
  account for SMB), the off-site remote and folder, and the server's home-network address for
  break-glass. The rest are in `familyos.env`: the address (`BETTER_AUTH_URL`), `CONTACT_EMAIL`,
  `ACCESS_MODE`, `CF_ACCESS_TEAM_DOMAIN`, `CF_ACCESS_AUD`, the `MICROSOFT_*` settings and `BREAK_GLASS_LAN_IP`.

## Steps

1. **A new VM with Debian 13.** 2 cores, 4 GB of memory, 32 GB of disk, and your own user. Disk
   encryption is optional (admin guide section 6, "Disk encryption (optional)"): decide before
   installing Debian, and keep any new passphrase in the password manager.

2. **Put the settings and the database password back, before the installer.** The installer
   keeps keys and passwords that are already there, so the new server uses the old ones:

   ```bash
   sudo install -d -m 700 -o <you> /etc/familyos /etc/familyos/secrets
   sudo install -m 600 -o <you> /dev/null /etc/familyos/familyos.env
   sudo install -m 600 -o <you> /dev/null /etc/familyos/secrets/db_password
   ```

   Paste `familyos.env` from the password manager into the first file and the database owner's
   password into the second (as `<you>`, with an editor such as `nano`).

3. **The tunnel** (only with Cloudflare). If the old tunnel's token is in the password manager,
   use it. Otherwise, in Cloudflare Zero Trust → Networks → Tunnels, delete the old tunnel, make a
   new one with the same public hostname to `http://app:3000`, and use its token. The Access
   application and its policy don't change.

   At home instead: give the new server the old one's home-network address on the router, or enter
   the new address when the installer asks and change the local DNS record to it.

4. **Run the installer** (admin guide section 6, "The installer"):

   ```bash
   sudo bash -c "$(curl -fsSL https://raw.githubusercontent.com/D0NM3GA/FamilyOS/main/install.sh)"
   ```

   Give it **the same address** as before: passkeys only work at the address they were made for.
   Its "Settings and keys" step ends in "(keys kept)"; if it says it made `BETTER_AUTH_SECRET` or
   `INTEGRATION_ENCRYPTION_KEY`, step 2 didn't take: stop and check `familyos.env`. It installs
   the newest version from `main` (the newest code runs any older backup: its migrations bring
   the data forward), mounts the NAS, writes the nightly jobs and starts the app on an empty
   database. It ends by showing a setup code: ignore it, and don't open the address yet. The code is
   for setting up a new household; restoring a backup needs none, and once it's restored the code
   opens nothing.

   Its first backup is of that empty database, so in the next step choose the backup by its time,
   not the newest file.

5. **The backup to restore.** From the NAS if it survived (the installer mounted it), otherwise
   off site. The newest `familyos-<time>.dump.age` from before the server was lost, and its
   `.counts` file, into `/var/backups/familyos`. As `<you>`:

   ```bash
   ls /mnt/nas/familyos | tail -n 6
   cp /mnt/nas/familyos/familyos-<time>.* /var/backups/familyos/
   # or off site:
   rclone lsf <remote> --include 'familyos-*' | sort | tail -n 4
   rclone copy <remote> /var/backups/familyos --include 'familyos-<time>.*'
   ```

   If it won't decrypt or restore, take the night before; the `weekly/` and `monthly/` folders go
   further back.

6. **Prove it restores** (optional when time is short, but it's quick). It asks for the backup
   key, restores into a throwaway stack and checks the row counts:

   ```bash
   sudo familyos drill /var/backups/familyos/familyos-<time>.dump.age
   ```

7. **Restore it.** The commands in admin guide section 13 ("Putting back a nightly dump"), from
   `stop app` to `up -d`. They replace the empty database; `up -d` runs any newer migrations
   (which also make the app's own database login again) before the app starts.

8. **Check.**
   - `sudo familyos check`: no problems.
   - Sign in at `https://familyos.example.com` from a phone, through Cloudflare Access.
   - Settings → Data & backups → **System**: the encryption key check says all on the current key
     (a wrong `INTEGRATION_ENCRYPTION_KEY` shows here).
   - Something recent is there (yesterday's chores, the last dose given) and money jars open
     for their members.

9. **Back to normal running.** `sudo familyos backup` makes a backup of the restored database and
   copies it. The nightly job and the break-glass jobs are already in `/etc/cron.d/familyos`.
   Tell the family what, if anything, was lost since the backup. Bank feeds and Microsoft
   connections carry over; anything that fails to sync gets reconnected in its own settings.

Without the installer, admin guide section 19 has each step it takes; do steps 2 and 3 above in
place of making new keys.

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
