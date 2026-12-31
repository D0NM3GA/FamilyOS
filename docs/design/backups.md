# Backups and restore: design

Status: **agreed by the owner, 2026-12-30** (section 11). Parts 1 and 2 are built; section 10 has the rest.
Section 2 describes the state before part 1, and sections 6 to 9 the finished design.

This covers the server's backups of the whole database: `scripts/backup-prod.sh`,
`scripts/restore-drill.sh`, the installer, the `familyos` command and the System card. The household
backup in Settings → Data & backups stays as it is. It leaves out PINs, photos and connection
secrets, so it does not replace a server backup.

## 1. Summary

The core stays: a nightly `pg_dump`, encrypted with `age` to a key the server never holds. What
changes:

1. Backups become a choice: off, this server only, or this server plus other places.
2. Each place (NAS, off site) succeeds or fails on its own.
3. New backups use `age`'s post-quantum keys (keys meant to resist a future quantum computer).
4. One guided command, `sudo familyos restore`, replaces the typed commands, and can be undone.
5. Every backup is signed, and the signature is checked before a restore.
6. The server test-restores a backup every month and says so in the app.
7. A recovery kit command checks that the keys a restore needs were saved.

## 2. Where it stands

What works today, and stays:

- Only encrypted files are kept, and the server cannot read them.
- Copies are kept 14 nights, 8 weeks and 12 months.
- `scripts/container-test.sh` makes a real backup and runs the restore drill on it in CI.
- Admins are reminded when the backup fails or is 36 hours late.

Problems found by reading the code and by tests on throwaway containers (Debian 13, Postgres 17.12,
made-up data):

| # | Problem | How it was found |
|---|---|---|
| P1 | A key made with the current `age` is refused. Since 1.4.0 (2026-12-01) `age-keygen` makes post-quantum keys: `age1pq1…`, 1,959 characters. The installer accepts only `age1` plus 58 characters, and Debian 13's `age` 1.2.1 cannot encrypt to the new kind. | Tested |
| P2 | The check on a finished dump, `pg_restore --list`, reads only the table of contents. It passed a file cut in half. A failing `pg_dump` is still caught by its exit code. | Tested |
| P3 | A failed NAS copy ends the script, so the off-site copy is not made. It also stops `familyos update`, which runs the same script first. | Code |
| P4 | Restoring over the existing database (`pg_restore --clean`) leaves tables that the backup does not have. | Tested |
| P5 | Row counts are taken after the dump, not from the same moment. An edit in between makes a later drill fail. | Code |
| P6 | A real restore is a list of commands that puts the private key and the plain dump in `/tmp`. | Admin guide §13 |
| P7 | The plain dump is on the server's disk until it is encrypted. | Code |
| P8 | Nothing shows who made a backup. `age` does not authenticate the sender, so anyone with the public key and write access to a place could add a file. | [age's author](https://words.filippo.io/age-authentication/) |
| P9 | The `.counts` file is not encrypted. It shows table names and row counts, such as how many medicines there are, to anyone who can read a place. | Code |
| P10 | A restore brings back old sign-in sessions, including ones ended since the backup. | Code |
| P11 | The installer, `familyos update` and `familyos check` all fail without a backup key. | Code |
| P12 | `familyos.env`, the settings file with the server's keys, is not in any backup, and nothing checks that it was saved. Without it a restored database's sealed secrets cannot be opened. | Code |
| P13 | The server can delete its own copies on the NAS and, without object lock, off site. | Code |

## 3. Goals and limits

**Targets (the owner's call, unchanged):** at most 24 hours of data lost (RPO), and the app running
again within one business day (RTO).

**Not goals:**

- Continuous backup. A nightly copy meets the 24-hour target.
- Another backup tool. restic and similar tools encrypt with a password the server must hold, so a
  server that was broken into could read every past backup.
- NIST certification. This follows NIST's guidance. `age` uses ChaCha20-Poly1305, which is not a
  FIPS-approved cipher.

## 4. Threat model

What is protected: the database (medicine, money, school, contacts, location), the backup key, the
settings file, and the ability to restore.

| Threat | Answer | What remains |
|---|---|---|
| Someone reads the NAS or off-site storage | Encryption, and row counts encrypted too (R3, R4) | File names, times and sizes are visible |
| Someone stores copies now to decrypt with a future quantum computer | Post-quantum keys (R5) | Copies made with the older keys, until they expire |
| Someone changes or adds a file in a place | Signature checked before a restore (R8) | Deleting newer files makes an older one look newest, so the restore always shows the backup's age |
| Someone takes over the server | It cannot read old backups; object lock stops deletion off site (R3, R7) | They can read the live database, and can sign a false backup from then on. Restore one from before the break-in |
| Someone breaks into the app, not the server | The app only shows status and cannot change backup settings (R14) | They can see when backups ran |
| The server, or the house, is lost | Copies on a NAS and off site (R6) | Up to 24 hours of entries |
| A bad update or a mistake damages data | Weekly and monthly copies; a restore that can be undone (R10, R11) | Changes made after the chosen backup |
| The keys are lost, or the one person who knows them is unavailable | Recovery kit and a second key holder (R12) | Losing both copies loses every backup |
| Backups stop and nobody notices | Status per place, reminders, monthly test (R9, R13) | A reminder needs someone to act on it |

**Copies of the whole server disk** made by a hypervisor are outside this design. They hold the live
database and the server's keys together, so they need their own encryption (admin guide §6).

## 5. Requirements

| # | Requirement | Checked by |
|---|---|---|
| R1 | Backups are off, on this server only, or on this server and in other places. The choice can be changed later. | Installer tests for each choice |
| R2 | Off is chosen, never a default, and never the result of a failure. The app and `familyos check` say that it is off. | Installer and app tests |
| R3 | The private key is never written to the server's disk, a command line or a log. | Test that searches the disk and logs after a drill and a restore |
| R4 | A backup is never written to disk unencrypted, and row counts are encrypted. | Container test |
| R5 | New installs use post-quantum keys. Several people can each have their own key. | Container test with two keys |
| R6 | One failed place does not stop another, or an update. The run still reports the failure. | Test with a failing NAS and a working off-site place |
| R7 | The server never needs permission to delete off site. | Test with `BACKUP_RCLONE_PRUNE=0` and a remote that refuses deletes |
| R8 | A restore checks the signature and the checksum before it asks for the key. | Tests with a changed, renamed and unsigned file |
| R9 | The whole dump is read back before a backup counts as made, and the server test-restores one each month. | Test with a dump cut short |
| R10 | A failed restore leaves the running database as it was. | Test that stops a restore at each step |
| R11 | A finished restore can be undone for 7 days. | Container test |
| R12 | One command checks that the saved keys match the server's. | Test with a right and a wrong key |
| R13 | Each place, the monthly test and the last drill have their own status in the app, and their own reminder. | `lib/heartbeat-state` and `lib/reminders` tests |
| R14 | Backup settings can be changed only on the server, never in the app. | Review; no such action exists |

## 6. The choice

The installer asks one question, and `sudo familyos backups` changes it later:

| Choice | What happens | Needs |
|---|---|---|
| **This server and other places** (recommended) | Nightly backup, copied to a NAS, off site, or both | Backup key, and each place's details |
| **This server only** | Nightly backup on the server's own disk. The app says these copies are lost with the server. | Backup key |
| **Off** | No nightly backup. The installer explains what that means and asks again to confirm. | Nothing |

**When backups are off:**

- `familyos check` reports "Backups are off (your choice)" as a warning, not a failure.
- Data & backups → System shows the same line to admins. There are no repeated reminders.
- `familyos update` still protects against a bad update. It stops the app, copies the database inside
  Postgres (`CREATE DATABASE … TEMPLATE`), and deletes that copy after 7 days. The copy has the same
  protection as the live database, and nothing is written outside it.
- `familyos backup` and `familyos drill` say that backups are off and how to turn them on.

**One settings file for backups.** `/etc/familyos/backup.conf` replaces the settings now spread over the cron
line, `setup.conf` and lines added by hand. It holds `NAME=value` lines and no secrets. Scripts read
named values from it and never run it as code. A missing or unreadable file is an error, not "off".

## 7. Making a backup

```text
one database snapshot
  ├─ pg_dump ─┬─ read back in full (pg_restore -f /dev/null)
  │           └─ age, to every key holder ──> familyos-<time>.dump.age
  ├─ row counts ── age ─────────────────────> familyos-<time>.counts.age
  └─ familyos.env ─ age ────────────────────> familyos-<time>.settings.age
checksums, sizes, version ── signed ────────> familyos-<time>.json and .json.sig
        then, each on its own:  this server   NAS   off site
```

- **Streamed.** The dump goes from Postgres into `age` through pipes. In the container test, a dump
  cut short failed the read-back check while the pipeline itself reported success, so the script
  checks both. It gives the file its final name only when all checks pass.
- **One snapshot.** The dump and the row counts use the same exported Postgres snapshot (fixes P5).
- **The settings file** (`familyos.env`) is in every backup, encrypted to the same key holders (D1).
  The backup key alone is then enough to restore, and the settings always match the backup. Anyone
  holding both a backup and the backup key also has the server's keys. It includes the
  database's passwords, which are in its connection addresses, so a new server can use the same ones.
  The files in `/etc/familyos/secrets`, such as the tunnel token, are not included.
- **The manifest** (`.json`) lists the file names, sizes, SHA-256 checksums, time, app version, last
  migration, Postgres version and which keys can open it. It has no row counts and no family details.
- **The signature** uses `ssh-keygen -Y sign`, from Debian's OpenSSH package, with an Ed25519 key made
  on the server. The public half goes in the recovery kit, because a copy stored beside the backups
  could be replaced along with them.
- **Places.** Each one copies, checks what arrived, removes its expired files where it is allowed to,
  and records its own result. The script's exit code is a failure if any place failed.
- **Updates** need only the copy on this server. A failed NAS or off-site copy is a warning.

**Encryption keys.** The installer adds `age` 1.4.0 from its GitHub release, pinned by a SHA-256
checksum in this repository, because Debian 13 has 1.2.1. The new public key is 1,959 characters, so
the installer also accepts it from a file. `age` refuses to encrypt one file to both kinds of key, so
a server changes all its key holders at once (`sudo familyos backup-key change`). A key of the older
kind is still accepted, after a question, for rebuilding a server whose backups use one. The keys file
is the only record of the holders: the installer keeps the keys it finds there, so an old answers file
can't undo a change.

**Off-site storage.** The recommended kind is an S3-compatible bucket with object lock, with 13 months'
retention in compliance mode and a server key that cannot delete (README "Off-site copies the server
can't remove"). In that mode nobody can delete a copy early, the family included. OneDrive stays
supported, but the account that writes there can delete.

**NAS.** The script cannot stop the server from deleting files on a share it can write to. The guide
will recommend read-only snapshots made by the NAS itself.

## 8. Restoring

`sudo familyos restore` asks where the backup is, lists what is there with dates, and then:

1. **Checks** the signature, the checksum and that this version of the app is new enough. It shows
   the backup's date and how much would be lost, and asks for confirmation.
2. **Asks for the backup key** without showing it. The key goes to `age` through a pipe.
3. **Restores into a new database** beside the live one, in one transaction, while the app still runs.
   Then it compares row counts.
4. **Stops the app** and, when backups are on, makes a normal backup of the current database. If that
   fails, it says so and asks before going on.
5. **Clears** sign-in sessions, sign-in links and waiting invites in the restored copy (fixes P10).
   Everyone signs in again.
6. **Swaps** the two databases by renaming them, in one transaction, then runs the migrations and
   starts the app. If the app does not come up healthy, it swaps them back.
7. **Reports** the result, records it for the System card, and lists what to check by hand: people
   removed or roles changed since the backup, and connections that need signing in again.

The old database stays for 7 days. `sudo familyos restore --undo` puts it back, and the nightly job
deletes it after that. Restoring into a new database also fixes P4. It needs free disk space for a
second copy of the database, which step 1 checks.

On a new server, the same command is the last step of `docs/runbooks/server-gone.md`, and it takes the
keys the backup needs from the backup's own settings file. An unsigned
backup from before this change can still be restored, after a warning and a typed confirmation.

**To test before release:** background jobs must not send a burst of old reminders after a restore.

## 9. Proving it works

| Check | How often | By | What it shows |
|---|---|---|---|
| Read the dump back in full | Every backup | Server | The dump is complete |
| Compare checksums in each place | Every backup | Server | The copy arrived whole |
| Test restore | Monthly | Server | The dump restores, migrates and starts the app |
| Restore drill with the real key | Every 3 months, and after a key change | A person | The saved key opens a real backup from a chosen place |
| Recovery kit check | With the drill | A person | The saved keys match the server's |

The monthly test streams the dump into a throwaway database before encryption, because the server has
no private key, and deletes that database afterwards. It cannot show that the key works, so it does
not replace the drill.

`sudo familyos kit` prints a checklist of what to save, without printing any secret. `sudo familyos
kit check` asks for the saved values, without showing them, and compares them with the server's. It
records only the date.

**In the app,** the System card shows each place's last success, the last monthly test, the last drill
and the last kit check. Admins get one reminder for each that is late or failing, naming it.

## 10. Building it

Each part is one pull request with its tests, the guides and the runbook updated. The order puts the
current faults first.

| Part | What | Fixes |
|---|---|---|
| 1 (built) | Independent places, updates that need only the local copy, full read-back, one snapshot | P2, P3, P5 |
| 2 (built) | `age` 1.4.0 pinned, post-quantum keys, several key holders, change of key on an existing server | P1 |
| 3 | `familyos restore` and `--undo`; the drill uses the same code and never writes the key to disk | P4, P6, P10 |
| 4 | `backup.conf`, the installer's choice, `familyos backups`, updates without backups | P11 |
| 5 | Streaming, encrypted row counts, the settings file in each backup, signed manifest | P7, P8, P9, P12 |
| 6 | Monthly test, status for each place, reminders | R9, R13 |
| 7 | Recovery kit and its check; object lock and NAS snapshot steps in the guide | R12, P13 |

**For every part:** the threat model above is checked again; the change is reviewed for security;
unit tests and `scripts/container-test.sh` cover the failures as well as the success; then it runs on
the test server before the next part starts. After part 7, a full restore is done on an empty server
using only the recovery kit and the off-site copy, and timed against the one-day target.

**Existing servers:**

- An update never turns backups off. The first run of part 4 writes `backup.conf` from the settings
  already in use.
- Older backups stay readable and expire on their usual schedule. The old private key must be kept
  for 13 months after the change of key.
- Files already off site cannot be converted by the server, which cannot read them. They keep the
  older encryption until they expire.

### How this maps to NIST

Wording checked in NIST's own documents on 2026-12-29.

| Source | What it asks for | Here |
|---|---|---|
| [CSF 2.0](https://nvlpubs.nist.gov/nistpubs/CSWP/NIST.CSWP.29.pdf) PR.DS-11 | Backups are created, protected, maintained and tested | Sections 7 and 9 |
| CSF 2.0 RC.RP-03 | Backups are verified before they are used to restore | R8 |
| CSF 2.0 RC.RP-05 | Restored assets are verified and normal running is confirmed | Section 8, steps 3, 6 and 7 |
| [SP 800-209](https://nvlpubs.nist.gov/nistpubs/SpecialPublications/NIST.SP.800-209.pdf) DP-SS-R3 | Monitor backups; test at least monthly for critical data; keep a catalog; review yearly | R9, R13, the manifests, and a yearly review of this document |
| SP 800-209 IS-SS-R10 | Consider immutable storage | R7 and object lock |
| [SP 800-34](https://nvlpubs.nist.gov/nistpubs/Legacy/SP/nistspecialpublication800-34r1.pdf) §3.4.2 | Store backups off site | R6 |
| [SP 800-218](https://nvlpubs.nist.gov/nistpubs/SpecialPublications/NIST.SP.800-218.pdf) PO.1.2, PW.1.1 | Write down security requirements; model the threats | Sections 4 and 5 |
| SP 800-218 PW.4.1, PW.7.2, PW.8.2 | Use maintained components; review the code; design and record tests | Section 3 and "For every part" |

Not followed: DP-SS-R3 also recommends scanning backups for malware. The server cannot read its own
backups, so it cannot scan them.

## 11. The owner's decisions (2026-12-30)

| # | Question | Decision |
|---|---|---|
| D1 | Is `familyos.env` in each backup, encrypted to the same key? | **Yes** (section 7). |
| D2 | What does "off" do before an update? | **Keep a 7-day copy inside the database** (section 6). |
| D3 | Where does the owner's off-site copy go? | **A bucket with object lock**, not OneDrive, whose copies can be deleted from the server. Nobody can delete a copy early, for about 13 months. |
| D4 | Who holds the second key? | **Another adult in the family**, with their own key, so either can restore alone. |
| D5 | How often is the drill with the real key? | **Every 3 months.** The monthly test runs by itself. |
