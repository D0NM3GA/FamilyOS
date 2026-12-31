# The admin guide

For whoever runs the server: setting it up, letting the family in, keeping it backed up, and
getting back in when something breaks. The family's own guide is [family.md](family.md).

This guide pulls together what's spread across the [README](../../README.md),
[docs/PLAN.md](../PLAN.md) and [docs/BUILD.md](../BUILD.md), checked against the code and
scripts as of the server installer (December 2026). It's kept current every phase.

In the examples the household is the made-up Parker family (Dad, Mom, Grandma, Grandpa, kids Ivy
and Max), the address is `familyos.example.com`, and `<you>` is your own user on the server.
Swap in your own.

Setting up takes four parts, in this order: choose how the family reaches the app and its address
(sections 1 and 2), prepare Cloudflare and Microsoft (each only if you use it) and the backup key
in their own websites and on your computer (sections 3 to 5), run
the installer on the server (section 6), then set up the household in the app (section 8).

**Contents**

1. [What you need](#1-what-you-need)
2. [Choose the address for good](#2-choose-the-address-for-good)
3. [Cloudflare](#3-cloudflare)
4. [Microsoft 365 (optional)](#4-microsoft-365-optional)
5. [The backup key](#5-the-backup-key)
6. [The server](#6-the-server)
7. [The settings file and the secrets](#7-the-settings-file-and-the-secrets)
8. [First run: setup and the guided setup](#8-first-run-setup-and-the-guided-setup)
9. [People and sign-in](#9-people-and-sign-in)
10. [Make it yours, and turning apps off](#10-make-it-yours-and-turning-apps-off)
11. [Alerts](#11-alerts)
12. [Backups](#12-backups)
13. [Restoring, and the restore drill](#13-restoring-and-the-restore-drill)
14. [Break-glass: when Cloudflare is down](#14-break-glass-when-cloudflare-is-down)
15. [Updating and rolling back](#15-updating-and-rolling-back)
16. [Logs and troubleshooting](#16-logs-and-troubleshooting)
17. [Security in plain words](#17-security-in-plain-words)
18. [A routine](#18-a-routine)
19. [Setting up by hand](#19-setting-up-by-hand)

---

## 1. What you need

- **A server running Debian 13** ("trixie"), on an Intel/AMD (amd64) or ARM (arm64) processor.
  The reference setup is a VM on Proxmox: 2 cores, 4 GB of memory and 32 GB of disk is plenty
  (the installer needs at least 2 GB of memory and 10 GB free). Give it a fixed address on your
  router.
- **A way for the family to reach the app.** The installer asks which one, and you can change it
  later:

  | | Works | You need |
  | --- | --- | --- |
  | **At home** (the default) | On your home network, or over a VPN such as Tailscale | A domain you own, or a free name such as `yourfamily.duckdns.org`, and a token from the company that runs its DNS |
  | **Your own reverse proxy** | Wherever your proxy does | A proxy that already serves https, such as Caddy, nginx or Traefik |
  | **Cloudflare** | Anywhere, with Cloudflare checking who it is first (section 3) | A domain on Cloudflare DNS, a free Zero Trust account, and Microsoft 365 accounts or email addresses for the family to sign in to Cloudflare with |

  None of them needs a port opened on your router.
- **A password manager**, for the settings file and the keys in it.
- **`age` on your own computer**, to make the backup key (section 5).
- **A NAS share** (or any network share the server can mount) for the nightly backup copies.
- **Optional: disk encryption** for the server. Decide before installing Debian (section 6, "Disk
  encryption (optional)").
- **Optional:** a Microsoft 365 tenant, for Microsoft sign-in, the Outlook calendar, Teams and
  email alerts, order emails and receipt reading. Without it, grown-ups sign in with passkeys
  (the device's own fingerprint, face or PIN).

## 2. Choose the address for good

Pick the address the family will use, for example `https://familyos.example.com`, **before
anyone makes a passkey**. Passkeys are bound to that exact hostname: change it later and every
passkey stops working, and everyone has to be invited again. It goes in `BETTER_AUTH_URL`.

With **At home**, the address needs an https certificate, which the installer gets from Let's
Encrypt. That works only for a name on a domain that's really yours: `familyos.lan` or
`familyos.local` won't do. The app stays private, but its address appears in public certificate
records, so choose a name you don't mind strangers seeing.

## 3. Cloudflare

Only for reaching the app through Cloudflare. With **At home** or your own reverse proxy, skip this
section.

All in the Cloudflare dashboard (Cloudflare moves menus now and then; the names below were right
in October 2026). The installer asks for three values from here: the tunnel's token, the team
domain and the AUD tag.

1. **Put the domain on Cloudflare DNS.**
2. **The tunnel.** Zero Trust → Networks → Tunnels → create a tunnel (Cloudflared). Keep its token
   for the installer. Add a **public hostname**, the address from section 2, pointing at the
   service `http://app:3000`.
3. **Microsoft as Cloudflare's login method** (if the family uses Microsoft 365). Cloudflare needs
   its own app registration in Entra, separate from the app's: follow Cloudflare's guide for
   Microsoft Entra ID as an identity provider (its redirect address is
   `https://<team>.cloudflareaccess.com/cdn-cgi/access/callback`), then add it under Zero Trust's
   login methods. Without Microsoft, use **one-time PIN** (a code to each family email address).
4. **The Access application.** Zero Trust → Access → Applications → add a **self-hosted**
   application for the hostname, with a policy that allows only the family (their Microsoft
   accounts or email addresses). Set the session to about a month: each device then signs in to
   Cloudflare about once a month. A shared kids' tablet needs a grown-up to do that once a month.
5. **The two values for the app.** On the application, the **Application Audience (AUD) tag**
   (`CF_ACCESS_AUD`), and your team domain, `<team>.cloudflareaccess.com`
   (`CF_ACCESS_TEAM_DOMAIN`).
6. **For break-glass (section 14):** My Profile → API Tokens → create a token with the "Edit zone
   DNS" template, limited to the family's zone. The installer asks for it if you choose
   break-glass.

With the Access values set, the app checks Cloudflare's signed token on **every** request and
refuses anything else, even from inside the house. If Cloudflare itself is down, nobody gets in;
that's what [break-glass](#14-break-glass-when-cloudflare-is-down) is for.

## 4. Microsoft 365 (optional)

Skip this whole section if the family signs in with passkeys only. Everything here is in the
[Entra admin center](https://entra.microsoft.com). Microsoft can be added after the first setup,
in the app: **Settings → Integrations → Microsoft 365** (section 6).

1. **The app registration**: single-tenant, a Web redirect URI of
   `<BETTER_AUTH_URL>/api/auth/callback/microsoft` (for example
   `https://familyos.example.com/api/auth/callback/microsoft`), a client secret, and the
   `email` optional claim. Its tenant ID, client ID and secret go in
   Settings → Integrations, or in the installer if you answer Yes to Microsoft there.
2. **App roles** named exactly `Admin` and `Adult` (a `Kid` role is allowed but gives no access).
   Assign each grown-up one of them. A Microsoft sign-in with neither is turned away. **Give both
   parents `Admin`**: Teams and email alerts go to admins.
3. **Assignment required? = Yes** (Enterprise applications → the app → Properties), so Entra
   refuses anyone unassigned before they reach the app.
4. **Checking Entra.** Grant the app registration the **application** permissions
   `Application.Read.All` and `GroupMember.ReadBasic.All`, with admin consent. The app then asks
   Entra every half hour who's assigned: roles follow Entra, and someone taken off is signed out
   everywhere on the next check. Only a group's direct members count. Settings → Sign-in → **Check
   now** runs it on demand, and **Change roles in Entra** (there after the first check) opens the
   app's Users and groups page in the Entra admin center, where roles are given out.
5. **Sign in every time** (recommended, needs Entra ID P1): a Conditional Access policy on the app
   with MFA and sign-in frequency **Every time**, so a "fresh sign-in" (needed for backups, PINs
   and invites) really asks for a password. Exact steps: README "Sign in every time".
6. **Later, as you want them:** the Outlook family calendar (`Calendars.ReadWrite`; once an admin
   grants it under Calendar → Outlook sync, a grown-up on their own Microsoft sign-in can also
   **+ Add event** from the Calendar page, to the Outlook calendar that page shows; README "In
   Outlook"), alert email (section 11), receipt reading (README "Receipts"), and **Outlook
   calendars** for everyone (below).

**Outlook calendars** (Settings → Outlook calendars, admins): the app copies each person's own
Outlook calendar and one family calendar, so kids and a shared tablet see them
without anyone's Microsoft sign-in, refreshing each once it's 15 minutes old. It reads with its own token, which Exchange limits to a
mail-enabled security group of the family's mailboxes; the PowerShell is in README "Outlook
calendars". Then on the page: pick whose mailbox holds the family calendar and which calendar it
is, and **Copy their calendar** for each person (grown-ups on Microsoft are read by their sign-in,
kids by the email on their People page, e.g. `ivy@example.com`, which the row shows before you
copy). **Check access and copy now**
tries every calendar and each says how it went. Grown-ups see every copied calendar, kids the
family's and their own; anything marked Private shows as "Busy". Someone taken off in Entra loses
their copy on the next background run.

People who sign in with Microsoft use Microsoft only (no passkey), so Conditional Access always
applies to them.

**Moving from a passkey to Microsoft.** Someone who already signs in with a passkey (you, if you
added Microsoft after the first setup) can't just use the Microsoft button: the app says "That
account isn't set up here". They switch themselves, in **Settings → My passkeys → Use Microsoft
instead** (your own row in Settings → Household links there too):

- Their Microsoft account needs the same email as their sign-in here, and the `Admin` or `Adult`
  role in Entra. Without either, nothing changes. The role in Entra becomes their role here.
- Their passkeys are removed and their other devices are signed out. The admins get a notice.
- **If the last admin with a passkey switches,** the page can't change the Microsoft settings any
  more, only the server's settings file can (section 6). That includes a new client secret when the old
  one runs out, so note its end date. Another admin who keeps a passkey avoids this.
- There is no switch back. An admin with a passkey can still be added with an invite.

## 5. The backup key

The nightly backups are encrypted with `age` to a key the server never holds: the server can make
backups but can't read them. Make the key on your own computer (not the server).

**Install `age` 1.4 or newer first:** `brew install age` on a Mac, `winget install FiloSottile.age` on
Windows, or the file for your computer from [age's releases](https://github.com/FiloSottile/age/releases).
On Debian and Ubuntu, `apt install age` gives an older version that can't make or open today's keys.
Then:

```bash
age-keygen --version                                    # 1.4.0 or newer
age-keygen -o backup-key.txt                            # the private key
age-keygen -y -o backup-key.pub backup-key.txt          # the public key, from it
```

1. Put the line starting `AGE-SECRET-KEY-` from `backup-key.txt` in the password manager (that one
   line is what a restore asks you to paste), then delete that file.
2. Give the installer the **public** key, in `backup-key.pub`. It starts `age1pq1` and is one line of
   1,959 characters. Paste it, or copy the file to the server
   (`scp backup-key.pub <you>@<server>:`) and enter its path, for example `/home/<you>/backup-key.pub`.

The installer writes it to `/etc/familyos/backup-recipients.txt`. Without that file the backup script
refuses to run.

### A key for a second grown-up

Each person can have their own key, and any one of them opens a backup alone. The other person makes
theirs with the same commands, on their own computer, and keeps the private key in their own password
manager. With their public key on the server:

```bash
sudo familyos backup-key add Grandma /home/<you>/grandma.pub
```

Without a name and file it asks for them. It makes a backup straight away. A new key opens backups from
then on, not older ones. `sudo familyos backup-key` lists who has one, and
`sudo familyos backup-key remove Grandma` takes one off. A removed key still opens the backups made
before, which are kept up to 13 months.

### Changing the keys

When a private key may have been seen by someone else, or to move from the older kind of key:

```bash
sudo familyos backup-key change
```

- It replaces **every** key, so have each person's new public key ready.
- **Keep the old private keys for 13 months.** They're the only way to open the backups made before
  the change. `sudo familyos backup-key` shows until when.
- It makes a backup and offers a restore drill (section 13). Do it: that's what shows the new
  private key was saved correctly.

**The older kind of key** starts `age1` without `pq1` and is 62 characters. It still works, and
`sudo familyos check` mentions it. The newer kind also resists a future quantum computer, which could
open copies somebody took today. A backup can't be encrypted to both kinds, so everyone changes at once.

### Where to keep the keys

**Keys where a second adult can reach them.** The backup key, `familyos.env` and the off-site
sign-in also go in a shared vault (or a sealed envelope) another grown-up can open without you.
Lose the keys and every backup is unreadable. [The server is gone](../runbooks/server-gone.md)
says why, and what to do with them.

## 6. The server

### Disk encryption (optional)

The app encrypts its stored connection secrets and its backups, but not the database's own files.
Disk encryption covers those files and the settings in `/etc/familyos/` while the server is off
or a disk has been removed. Encryption inside the VM is set up in the Debian installer: adding it
later means reinstalling.

- **It protects against:** someone taking the server or one of its disks, or reading a disk you
  sold, threw away or sent back under warranty.
- **It doesn't protect against:** anything while the server is running, such as a break-in
  through the app, a stolen sign-in or malware on the VM.

| Option | Protects | After a reboot or power cut |
|---|---|---|
| None | Nothing on the disk | Starts on its own |
| The cloud provider's disk encryption | A disk taken from the provider | Starts on its own (usually on by default) |
| The host's storage encryption (for example ZFS or Ceph encryption on Proxmox) | A single disk taken out or disposed of; not a whole server, whose keys go with it | Starts on its own |
| Encryption inside the VM, with a passphrase | The whole server being taken | Waits until someone types the passphrase in the VM's console (on Proxmox, the VM's Console tab) |

To set up encryption inside the VM: in the Debian installer's partitioning step, choose "Guided -
use entire disk and set up encrypted LVM", and keep the passphrase in the password manager.
Check it on the VM with `lsblk -f`: the root disk has a `crypto_LUKS` layer (the installer's
first check also says whether it found one). For the other options, follow your provider's or
hypervisor's documentation and check in its storage settings.

Whichever you choose:

- **Whole-disk copies** (hypervisor backups, snapshots, cloned disks) hold the same data as the
  disk, unencrypted when the disk isn't. Encrypt those backups (for example Proxmox Backup
  Server's client-side encryption), or keep them somewhere as secure as the server.
- **Wipe or destroy a disk** before it leaves your hands.
- **The app's own backups** (section 12) are encrypted with `age` either way.

### Install Debian

Install Debian 13 with the standard system utilities and an SSH server, and make your own user
(`<you>`): the installer makes that user the owner of the app's files, and the nightly backup runs
as it. Nothing else needs installing first.

### The installer

The installer sets up the rest: Docker, the GitHub CLI, the folders, the settings file and its
keys, the NAS share, the first start, the nightly backup and the break-glass jobs. On the server,
as root:

```bash
sudo bash -c "$(curl -fsSL https://raw.githubusercontent.com/D0NM3GA/FamilyOS/main/install.sh)"
```

That command installs `git`, clones the repository to `/opt/familyos` and starts
`scripts/setup/install.sh` from there. To read the scripts before anything runs, clone the
repository yourself and run `sudo scripts/setup/install.sh`.

Have these ready:

- the address (section 2) and a contact email (push services and Let's Encrypt ask for one);
- for **At home**: the server's fixed home-network address, and a token from your domain's DNS
  company that can change its records. For Cloudflare DNS: My Profile → API Tokens → the "Edit zone
  DNS" template, for your domain only (no tunnel is involved). For Duck DNS: the token at the top of
  your page. For another company, its page in
  [this list](https://go-acme.github.io/lego/dns/) says what it needs;
- for **your own reverse proxy**: its address, unless it runs on this server;
- for **Cloudflare** (section 3): the tunnel's token, the team domain and the AUD tag;
- the backup's public key (section 5);
- the NAS share's address: NFS (`server:/path`) or SMB (`//server/share`, with an account);
- for break-glass (section 14, with Cloudflare only): the DNS-only Cloudflare API token (section 3, step 6), and the
  server's fixed home-network address;
- for Microsoft sign-in (section 4): the tenant ID, client ID and client secret.

No GitHub account is needed: the code, the app's images and their signed build records are all
public.

What it does:

1. Checks the machine (Debian 13, memory, disk, the clock, internet access) before changing
   anything.
2. Asks one question per screen, starting with how the family will reach the app. **Default** asks only what has no default; **Advanced** also asks
   the owner account, mount point, backup time, an off-site copy and the version.
   Secrets aren't shown as you type them.
3. Shows a summary of the answers. Nothing changes on the machine until you choose **Set up**.
4. Runs 13 or 14 steps, one line each, with a ✔ when a step is done and a ✖ with the command that failed
   when it isn't. If you chose an off-site copy, one step stops for you: `rclone config` for it
   (section 12). The details go in `/var/log/familyos-setup.log`.
5. Picks the newest version published from `main`, checks its signed build records and starts it
   (section 15 says what that checks).
6. Makes the first backup, then checks everything it set up and lists anything left to fix.
7. Shows the **setup code** you type in the app to claim it (section 8). An install run without
   questions doesn't show one: run `sudo familyos setup-code` when you're ready.

If a step fails, fix what it says and run the same command again: finished steps are skipped. It
never replaces a key or password that already exists. To change an answer later, run
`sudo familyos setup --reconfigure`.

**Lead the address to the server.** With **At home**, add a local DNS record on your router or
Pi-hole that points the address at the server's home-network address. (With Duck DNS, set that
address on your Duck DNS page instead. Some routers block public names that lead home, often called
"DNS rebinding protection": allow this one.) With your own reverse proxy, have it pass the address
to where the installer says the app is, with the `Host` the browser sent and `X-Forwarded-For` set to
the visitor's address. `sudo familyos check` says whether the address leads to the server.
Then open the address on a phone: the check runs on the server, so it can't see a firewall between
the phone and the server.

**Separate home networks.** Some homes split their network (VLANs): one part for the family, others
for kids, guests, smart devices or servers. On an ordinary single home network, skip this. What to
allow depends on the way you chose:

- **Cloudflare:** nothing. The server connects out to Cloudflare and every device reaches the app
  through the internet, so no network needs to reach the server. Only the break-glass entrance
  (section 14) needs the rule below, for the network you'd use it from; add it in advance and keep
  it switched off until then.
- **At home:** on your router or firewall, let each network the family uses, the kids' too if they
  have their own, reach **the server's address on TCP port 443, and nothing else on it**. Keep SSH
  (port 22) to the computer you manage the server from. Leave guests and smart devices blocked.
- **Your own reverse proxy:** the same rule, to the proxy's address. The proxy must be able to reach
  the app at the address the installer shows.

With **At home** or your own proxy, those networks also have to get the server's (or proxy's) address
when they look the name up: add the local DNS record wherever each network's devices ask, usually the
router. An allow rule must come before the rule that blocks one network from another.

| On a phone on that network | Usually means |
| --- | --- |
| The page never loads and times out | The firewall blocks it: check the rule, its order and the port |
| "Server not found" | That network's DNS doesn't have the local record |
| It opens on one network and not another | The second network has no rule, or a different DNS server |

Afterwards, **put `/etc/familyos/familyos.env` in the password manager** (section 7 says why),
then go straight on to section 8.

### The `familyos` command

`sudo familyos` opens a menu to check the server, update, roll back, back up now, run the restore
drill, switch break-glass on or off, follow the app's log, and make a new install's setup code. Each
is also a command:

| Command | Does |
| --- | --- |
| `sudo familyos setup-code` | Shows the one-time code a new install's setup page asks for (section 8) |
| `sudo familyos check` | Checks the server, the settings, the app, the backups and break-glass, and says what to fix |
| `sudo familyos update [commit]` | Moves to the newest version published from `main`, or that commit (section 15) |
| `sudo familyos rollback` | Goes back to the version that ran before the last update |
| `sudo familyos backup` | Makes a backup now |
| `sudo familyos backup-key` | Shows who can open the backups; `add`, `remove` and `change` their keys (section 5) |
| `sudo familyos drill [file]` | Runs the restore drill on the newest backup, or that file (section 13) |
| `sudo familyos apply` | Restarts the app after you edit `familyos.env`. It checks how people reach the app first, and stops the Cloudflare tunnel if you've moved away from it |
| `sudo familyos break-glass on [hours]`, `off`, `status` | Section 14 |
| `sudo familyos logs [service]` | Follows the app's log (or `db`, `migrate`, `tunnel`) |
| `sudo familyos setup [--reconfigure]` | Runs the installer again |

Updates, roll-backs and backups are logged in `/var/log/familyos-admin.log`. `update` and
`rollback` refuse a version from before the `familyos` command existed (December 2026), because
after it the command would be gone; section 15 has the steps by hand for that case.

To set up without the installer, or to check its work, section 19 has every step it takes.

## 7. The settings file and the secrets

Everything the app needs to know lives in **one file outside the repository**,
`/etc/familyos/familyos.env`, and **three secret files** next to it. Nothing secret goes in the
code, the image or the database in plain text. The installer writes all of them; this section
says what each one is, for changing one later.

**Changing a setting:** the installer's answers (how the family reaches the app, Microsoft,
break-glass) change with `sudo familyos setup --reconfigure`, which also restarts the app with them.
The address stays as it is, because passkeys are bound to it. For anything else, edit `familyos.env` as
`<you>`, then run `sudo familyos apply`, which checks how people reach the app and restarts it
with the new settings. Never rename it `.env.production`: the build would
read a file by that name and bake it into the image.

### What goes in `familyos.env`

| Setting | What to put | Notes |
| --- | --- | --- |
| `BETTER_AUTH_URL` | The address from section 2, `https://familyos.example.com` | Permanent (passkeys) |
| `MIGRATE_DATABASE_URL` | `postgresql://familyos:<db password>@db:5432/familyos?schema=public` | The database's owner: the same password as the `db_password` file. Migrations run as it. Letters and digits only, or percent-encode `@ : / % #` |
| `DATABASE_URL` | `postgresql://familyos_app:<app password>@db:5432/familyos?schema=public` | The app's own login, which can only read and write data. A different password (`openssl rand -hex 24`); the migrate service makes the login with it on every start |
| `BETTER_AUTH_SECRET` | `openssl rand -base64 32` | Signs sign-ins and cookies. Make it once and keep it |
| `INTEGRATION_ENCRYPTION_KEY` | `openssl rand -base64 32` (a different one) | Encrypts stored connections (bank feed, phone-alert keys) and seals money jars in backups. Make it once and keep it |
| `TRUSTED_PROXIES` | `172.30.43.10` | The tunnel's fixed address in `docker-compose.prod.yml`; leave it unless you change the subnet. With `ACCESS_MODE=home`, `172.30.43.30`. With `ACCESS_MODE=proxy`, your reverse proxy's address as the app sees it (not your home network's range), so sign-in limits can tell visitors apart |
| `TZ` | Optional: a time zone, e.g. `America/New_York` | The app only uses it until the household has a time zone (setup takes it from the device you set up on). After that the app keeps the household's own |
| `CONTACT_EMAIL` | An address for whoever runs the server | Push services, the US Weather Service, Open Food Facts and Let's Encrypt ask for one. Without it, the one in Settings → Integrations is used (not by Let's Encrypt), and phone alerts can use the app's `https://` address instead |
| `ACCESS_MODE` | `cloudflare` | How people reach the app. `cloudflare` needs both Access values below. `home` is https on your home network without Cloudflare, and `proxy` is for your own reverse proxy with https: both Access values must be empty. Missing, misspelled or contradictory, the app refuses every request with a 503 and its log says why. Installs from before this setting keep working without it |
| `CF_ACCESS_TEAM_DOMAIN` | `<team>.cloudflareaccess.com` | From Cloudflare (section 3). Anything else stops the app with a 503 until fixed |
| `CF_ACCESS_AUD` | The Access application's Application Audience (AUD) tag | From Cloudflare (section 3) |
| `CF_ACCESS_DISABLED` | Leave it out | The old name: `1` means `ACCESS_MODE=proxy`. It still works when `ACCESS_MODE` and both Access values are empty |
| `HOME_LAN_IP`, `DNS_PROVIDER` | The server's home-network address, and your DNS company's name in lego's list | Only with `ACCESS_MODE=home`. The DNS company's token goes in `secrets/dns.env` |
| `PROXY_BIND` | Empty, or an address and port such as `192.168.1.20:3000` | Only with `ACCESS_MODE=proxy`: where your reverse proxy finds the app. Empty means `127.0.0.1:3000`. It's plain http, so use it only on a network you trust |
| `BREAK_GLASS_LAN_IP` | The VM's home-network address | Section 14 |
| `MICROSOFT_CLIENT_ID`, `_SECRET`, `_TENANT_ID` | From the Entra app registration | Optional; all three or none (a partial set stops the app at start). Settings → Integrations can set them instead |
| `OIDC_DISCOVERY_URL`, `_CLIENT_ID`, `_CLIENT_SECRET`, `_NAME` (and optional `OIDC_SCOPES`) | Your own identity provider | Optional; all four or none. Settings → Integrations can set them instead. Redirect address `<BETTER_AUTH_URL>/api/auth/callback/oidc` |
| `ALERT_MAILBOX` | The shared mailbox alert emails come from, if it isn't set in Settings → Alerts | Optional (section 11) |
| `FAMILY_CALENDAR_NAME` | The exact name of a calendar Home shows by default | Optional; each Microsoft grown-up can pick their own in Settings → Calendar on Home |
| `DOCINTEL_ENDPOINT` | Azure Document Intelligence custom-subdomain endpoint | Optional, for receipt prices (README "Receipts"). Settings → Integrations can set it instead |
| `GROCERY_ORDER_STORE`, `GROCERY_ORDER_SENDER` | Your grocery store's name and the address its order emails come from | Optional. Settings → Integrations can set them instead |
| `BACKGROUND_JOBS` | Leave unset | On in production. `0` turns money syncs and alerts off |

### Settings → Integrations

Microsoft 365, another sign-in provider, receipt reading, grocery order emails and the contact email can be set in the app instead of this
file: **Settings → Integrations** (the **Outside services** tile). It lists every outside service,
says which are set up, and links to the ones with their own page. Bank feeds stay inside each
money jar, and the page lists only the jars you're in.

- **Who can change it:** an admin on their own sign-in from the last 5 minutes. Every admin gets a
  notice, and Settings → Sign-in lists it under **Recent changes**.
- **Checked first:** the app asks Azure about receipt reading, asks Microsoft about its three
  values, and reads the other provider's settings, before saving. A redirect address that isn't
  registered, or a wrong client secret for the other provider, shows only at the first sign-in.
- **Sign-in settings need a restart.** The page says one is waiting, at the top and under the
  service you changed; **Restart now** takes the app away for everyone for about 10 seconds and
  signs nobody out.
- **An admin with a passkey comes first.** Without one, the page won't change Microsoft or the other
  provider, so a mistake can't lock everyone out.
- **Changing to a different Microsoft tenant or provider** is refused while anyone signs in with the
  one you have. A new client secret is fine. Only this file can switch it.
- **Secrets aren't shown again.** Leave the box empty to keep the saved one, or paste a new one.
- **This file wins:** when it sets a service, the page says **Set on the server** and can't change
  it. To move one into the app, remove it here, run `sudo familyos apply`, then save it on the page.
- **Where it's kept:** in the database, encrypted with `INTEGRATION_ENCRYPTION_KEY`. The nightly
  dump has it, encrypted; the household backup from the app doesn't, so after restoring one onto a
  new server, set these up again.

Leave the phone-alert keys (`VAPID_*`) unset: the server makes its own and keeps them, encrypted,
in the database. **Never set `DEV_AUTH`**: the app refuses to start with it in production.

Compose reads this file and treats `$` specially: write a literal `$` in a value as `$$`.

### The secret files

| File | Holds | Owner and mode |
| --- | --- | --- |
| `/etc/familyos/secrets/db_password` | The database owner's password, the same as in `MIGRATE_DATABASE_URL` | you, `600` |
| `/etc/familyos/secrets/tunnel_token` | The Cloudflare Tunnel's token (section 3) | **uid 65532**, `400` |
| `/etc/familyos/secrets/cf_dns_token` | A Cloudflare API token that can only edit DNS for your zone (section 14) | you, `600` |

The tunnel runs as a non-root user, uid 65532, so its token must belong to that user or it can't
read it.

**Keep a copy of `familyos.env` in the password manager.** A database backup is only usable with
the same `BETTER_AUTH_SECRET` and `INTEGRATION_ENCRYPTION_KEY`; without the key, sealed money
jars and stored connections can't come back.


## 8. First run: setup and the guided setup

Whoever sets the app up becomes its admin, so a new install asks for a **setup code** that only the
server can show. Being first to open the address isn't enough. Every new install asks for it, with or
without Cloudflare, and there is no setting to turn it off.

The installer shows the code at the end, like `ABCD-EFGH-2345`. To get one later, or a new one:

```bash
sudo familyos setup-code
```

- It works for **24 hours**, or until the app is set up. Running the command again makes a new code;
  the old one stops working at once, and so does any browser that already typed it.
- It's shown on the screen only, and kept nowhere. Whoever has it can become the admin, so type it
  only at your app's own address, and don't send it to anyone.
- Until there's a code, the setup page says it's closed and names the command.
- Ten tries a minute from one address, then a minute's wait. Nobody else's tries hold you up, unless
  they reach the app from the same address as you (the same home, through Cloudflare).
- Once the app has a household, the command refuses and the code opens nothing.

1. Open the address. A brand-new install goes to **`/setup`**: type the setup code (capitals, spaces
   and dashes don't matter), then name the household and make your passkey (or, with Microsoft on,
   sign in with a Microsoft account that has the Admin role). You have an hour from typing the code;
   after that the page asks for it again. Afterwards `/setup` is gone for good.
2. The **guided setup** (`/settings/get-started`) follows. Seven short steps, each skippable. On a phone or tablet, tap **All steps** at the top to jump to another one. **Continue** saves the step you're on:
   - **Household basics:** where home is (use this device's location, or type a ZIP code; the app
     keeps it to about a kilometre, for rain warnings on outdoor chores) and the time zone (taken
     from the device you set up on).
   - **Make it yours:** the family's name, colors and reward word (section 10).
   - **Your look:** try a look on; Continue keeps it. Everyone else picks their own later.
   - **Who's in your family:** add each person as a **Kid** (a tile on the profile picker, chores,
     rewards and meds; no sign-in), a **Grown-up** (signs in on their own; you get an invite link at
     the end) or a **Grandparent or helper** (in People and on the calendar; no tile, no sign-in).
   - **Pick your apps:** turn off what you won't use.
   - **Phone and safety:** alerts on this phone, a PIN to lock your own tile, a spare passkey.
   - **Meet the mascot:** he introduces himself, and you keep him, rename him or turn him off for
     everyone. He doesn't show up in the setup before this.
   - **All set:** the invite links for the grown-ups you added (it may ask you to sign in again
     first), and, with School on, a pointer to adding the school's calendar.
3. Anything skipped waits under **Finish setting up** at the top of Settings.

Then, in Settings → Household, check the time zone is home's (type a city, like "Chicago", to find
it; each zone shows its offset from UTC now), and set a PIN for each kid.

**The time zone** is the family's clock: "today", due dates, dose times and every date the app
shows follow it, wherever the server runs. Changing it later (the family moves) keeps everything
already saved on its date and clock time: a chore due Tuesday stays due Tuesday, an 8:00 AM dose
stays at 8:00 AM. A restore from a backup made in another zone does the same, and its preview says
so.

**The school's calendar** (School → Calendars, admins): type the school's website and press
**Find calendars**. The app reads the site and up to three of its calendar pages for calendars you
can subscribe to (plain feed links, Google Calendar embeds, Outlook calendars, and Finalsite
schools' calendars), checks each one, and lists what it found with the next few events; **Add**
the right one, for the whole family or one kid. It finds one on roughly half of school sites. Some
sites only open in a full browser; the app says so, and then you copy the site's "Subscribe" or
"iCal" link into **Or paste its link** below, as before. It never fetches anything on a private
or home network. **One calendar for several kids:** add it for one kid, then add the same calendar
for the other (it joins them to the one already there), or open **Who it's for** under a calendar
and tick the kids or **Whole family**. A calendar whose kids have all been removed shows to grown-ups
only, marked "Nobody's yet", until you pick someone. The same event in two calendars (the district's
and the school's) shows once, with every kid it's for.

**Date order in statement files** (Settings → Household): when a bank or card CSV's dates could be
read either way (03/10/2026), the app reads them the way this says. Automatic is the standard where
the household is (month first in the US). Each import's check step shows the order it used, and
whoever is importing can switch it for that file.

## 9. People and sign-in

### Who's who

- **Admin**: a grown-up who can change things for everyone (Settings' family tiles, sign-ins,
  household backups). Keep at least two.
- **Adult**: a grown-up with their own sign-in, money jars and everyday settings.
- **Kid**: a tile on the profile picker, opened with a PIN, under a grown-up's sign-in. No sign-in
  of their own, and no Money or Cars.
- **Contacts** (grandparents, helpers, friends): records in People. No tile, no sign-in.

### How grown-ups sign in

- **Passkeys** (always available): the device's own fingerprint, face or PIN. Nothing to remember.
- **Microsoft** (when it is set up): roles come from Entra's app roles and are re-checked
  on every request. People who use Microsoft use only Microsoft. Someone with a passkey can switch
  (section 4).
- **Your own OIDC provider** (when it is set up): offered next to the passkey on an invite.

Settings → Sign-in says which are on. Every sign-in lasts **30 days**, then each grown-up signs in
again (Cloudflare asks about monthly too, separately).

### Inviting a grown-up

Settings → Sign-in → **Invite a grown-up** (signed in within the last 5 minutes; the page offers
**Sign in again**). Pick someone already in the household or a new person, choose **Adult** or
**Admin**, and **Make the invite link**. The link shows once: send it yourself, by text or in
person. It works once, for 48 hours. They open it on their own device and make a passkey with one
tap. Waiting invites can be cancelled; every invite is in **Recent changes**.

### Looking after other people's sign-ins

On Settings → Sign-in, for each grown-up who signs in with a passkey (or OIDC):

- **Make admin** or **Remove admin**.
- **Sign out everywhere** for a lost or stolen phone: every device they're signed in on has to
  sign in again; their passkeys stay, so they get back in as usual. (They can also do it
  themselves in Settings → Where I'm signed in, Microsoft people too.)
- **Reset passkeys** when a passkey itself may be in the wrong hands: their passkeys and
  sign-ins everywhere stop, and you get a link, good for one hour, to hand them in person.
- **Take it away**: they become a PIN profile again (never an admin), and need a PIN from Settings
  → Household. Not for someone in a money jar.

The app always keeps at least one admin who can sign in. Each change is logged, the person is
always told, and other admins are told unless they switch that off in My notifications. The log
on Settings → Sign-in also shows PINs set or cleared, people taken off the household, and devices
signed out. It keeps the last 90 days. Each change is also a line in the app's log
(`sign_in.event`, with its kind and the people's ids, never a name), so a log server that collects
the app's log keeps the longer record.
Microsoft people are added, removed and given roles in Entra, not here: **Change roles in Entra**
on Settings → Sign-in goes straight to the right page, and changes show here at the next check.

### PINs

- **Kids:** 4 to 6 digits, set by an admin in Settings → Household → Profile PIN.
- **A grown-up without their own sign-in:** 6 digits, set the same way.
- **Admins never open with a PIN.** An admin's tile only opens for their own sign-in. An admin who
  has no sign-in (after a restore onto a new server, say) shows **Send an invite** instead of a PIN:
  invite them again.
- **Lock my tile:** each grown-up with their own sign-in can put a PIN on their own tile, so kids
  on a shared tablet can't open it. Without one, switching back to their tile after someone else
  used the app asks them to sign in again (unless they signed in a few minutes ago).
- **Who lives in the household, and their role:** only an admin changes these, here or on a
  person's People page (other grown-ups see them there, fixed).
- Five wrong PINs in a row lock that tile for 15 minutes, doubling each time after (up to a day).
  Each lock is in the sign-in log, and every admin gets a notice saying whose tile and on whose
  sign-in it happened.

### People restored onto a new server

A household backup brings people back **without** their sign-ins. Passkey and OIDC people: invite
them again. Microsoft people just sign in. Kids: set their PINs again in Settings → Household.

### Removing someone

Settings → Household → **Remove** takes a kid or PIN grown-up off the profile picker (it asks
first; add them back from their People page). People who sign in on their own have no Remove
there: take their sign-in away first, or, for Microsoft people, remove them in Entra.

## 10. Make it yours, and turning apps off

**Settings → Make it yours** (admins) changes things for the whole family, on every device:

- **App name:** type the family's name and the app adds "OS". Blank means FamilyOS.
- **Family color:** eight presets, all readable in light and dark mode. It colors the sign-in page and
  the app's icon, and it's the color of anyone who hasn't picked their own under **My look**.
  A look belongs to each person (Goth, Kawaii, Acanthus, Synthwave, Vaporwave, Neo-brutal or Sticker Book):
  everyone picks their own under **My look**, and the setup walkthrough has a step for yours.
- **What the kids earn:** stickers (the default), stars, points, coins, gems, or your own word.
  Only the words change; balances stay.
- **The mascot:** on for everyone (each person can still quiet him) or off, and his name.
- **Home Screen icon:** the bunny, or the name's first letter.

A phone keeps the name and icon it was added to the Home Screen with until it's added again.

**Settings → Apps** turns off apps the family doesn't use: Calendar, Chores, Meds, Groceries,
School, Money, Store, Pet and Cars (the Garage goes with Cars). Home, People, Data and Settings are
always on, so they aren't listed. A turned-off app disappears for everyone, its background work
pauses, and **nothing is deleted**: switch it back on and it's all there. Two things to know: a
turned-off app's events leave the Outlook family calendar until it's back; and bank feeds only
reach about 3 months back, so Money off for longer leaves a gap (a statement file can fill it).

### The pet

**Settings → Apps → Pet care hours** sets when the family's pets are awake: up to two stretches
on weekdays and on weekends (by default 7–8am and 3–8pm on weekdays, 8am–8pm at weekends). A
pet's clock only runs in these hours, so school and bedtime can't make one hungry or sick.
Changing them applies from the next time each pet is opened. Turn the whole Pet app off in the
list above; pets just sleep until it's back. **Weekend hours on days with no school** (on by
default) uses the weekend hours on a weekday the school calendars mark as a day off ("No School",
"Teacher Work Day", "Winter Break"), from the family's calendars and the pet's own kid's.

The pet is separate from stickers and the store: it never reads or changes a balance.

<details>
<summary><strong>Spoiler: for grown-ups</strong> (the kids are meant to work this out themselves)</summary>

Finishing a chore quietly leaves a present by the pet's door: a feast, a lucky charm (it stops
the next sickness), a sparkle treat (it helps the pet grow into a nicer form), or a decoration or
hat that only comes this way. Up to 3 a day; a chore counts for whoever it was assigned to (or
whoever did an Anyone chore), the same as stickers. Undoing a chore never takes a present
back, and redoing it doesn't bring a second one. Nothing in Chores mentions the pet, and the
notes on the presents only hint, getting warmer each time. Please don't spoil it!

</details>

## 11. Alerts

Admins always get the in-app bell. On **Settings → Alerts** (the **Store order alerts** tile) any admin can also
switch on **Teams** and **email** for each admin, and each grown-up can turn on **phone
notifications** on their own phone.

- **Phone notifications:** nothing to set up on the server; it makes its own keys. It needs the
  `https://` address (which you have) and uses `CONTACT_EMAIL`, or the app's own address, as the
  contact push services ask for. On an iPhone or iPad the app must be added to the Home Screen
  first (the [family guide](family.md#notifications-on-your-phone) has the steps). If
  `INTEGRATION_ENCRYPTION_KEY` ever changes, the page offers an admin new keys, and every phone
  turns alerts on again. Any admin can remove a lost phone from that admin's row.
  When a phone renews its alert connection by itself, the app follows it (no visit needed),
  while that phone's sign-in and Cloudflare Access are still good; otherwise the old one is
  dropped when the push service says it's gone, and alerts are turned on again on the phone.
- **Teams:** the family's own Teams app, a notification-only bot named after the family's app,
  messages each admin in their own Teams chat with it. An admin who is also a Teams administrator
  sets it up once: an **Azure Bot** (free tier, single-tenant, on the family's app registration,
  with the Teams channel on), four permissions on the app registration with admin consent, custom
  apps allowed in Teams admin center, then **Allow publishing** and **Add to Teams** under
  **Teams for the family**, and **Send a test**. Each person must have signed in with Microsoft
  once. A money jar can pick one of a member's own group chats instead. Exact steps and
  troubleshooting: README "Teams".
- **Email:** a shared mailbox and Exchange **RBAC for Applications** limiting the app to that one
  mailbox (never the Graph `Mail.Send` application permission). Type the mailbox in Settings →
  Alerts → **Email** (on your own sign-in; `ALERT_MAILBOX` in `familyos.env` is the fallback
  when it's empty), then **Send a test**. Under **Let the app send from…** the page has the
  Exchange PowerShell with your ids and the mailbox filled in, ready to copy. A failed test says
  which problem it is: no such mailbox, a new mailbox that isn't ready yet, or Exchange not
  letting the app send from it yet. Exact steps: README "Email".

Money jars have their own alerts, which each member switches in the jar's Settings → Alerts for
me. They never include amounts.

Deleting a jar can need a second person's OK: the jar's members turn on **Ask before deleting** in
its Settings (it's theirs, not an admin's, since an admin can't see inside a jar they aren't in).
Then deleting it, or turning that off, waits for another member to OK it.

**Reminders and the morning summary** (Phase 62) use the same Teams app and mailbox: once those
work, every grown-up (not only admins) can turn on reminders **In Teams** or **By email**, and a
7:00 am **Morning summary**, in their own Settings → My notifications. Those switches only show
where they can work (a mailbox set; for Teams, the app published and a Microsoft sign-in).

## 12. Backups

There are three kinds. Use all three.

### Nightly, on the server (everything)

`scripts/backup-prod.sh` dumps the whole database through the running database container, reads the
whole dump back, **encrypts it** with `age`, keeps 14 days in `/var/backups/familyos` (with a
`.counts` file beside each for the restore drill: table names and row counts only), and copies each
to the NAS and, when one is set up, off site (OneDrive or another rclone remote): three copies, two
kinds of storage, one away from the house. If one
copy fails (the NAS is off, say), the others are still made, and System and the admins' reminder say
so. Only the encrypted file is ever kept. Sunday's backup is also kept for 8 weeks (in `weekly/`) and the 1st of the month's
for a year (in `monthly/`), in all three places, so a problem noticed weeks later still has a good
copy to go back to.

**An off-site copy the server can't delete** (recommended): give rclone a OneDrive (or other)
credential that can only add files, or turn on the provider's version history or retention, and
add the line `BACKUP_RCLONE_PRUNE=0` to `/etc/cron.d/familyos` (below `PATH=`) so the script
never deletes there. Then tidy the off-site folder with the provider's own rules. The strongest is an S3-compatible bucket with
object lock and a key that can add and read but never delete: README "Off-site copies the server
can't remove" has the steps.

**The key** is made once, before the installer (section 5). Keep it, `familyos.env` and the
off-site sign-in where a second adult can reach them.

**The jobs.** The installer writes the nightly backup into `/etc/cron.d/familyos`, at 03:15 unless
you chose another time, by the server's own clock. New servers are often on UTC, where 03:15 is the
evening before in America, so the installer moves a server that's on UTC to the time zone you gave
it (a zone you set yourself stays). `sudo familyos check` shows the time with its zone. A server
installed before this: `sudo familyos setup --reconfigure`. The job runs with the NAS folder and the off-site remote you gave it. Running the
installer again rewrites the job lines; setting lines you add below `PATH=` (`NAME=value`, such as
`BACKUP_PING_URL=…` or `BACKUP_RCLONE_PRUNE=0`) are kept. **The off-site copy:** in **Advanced**,
the installer asks for an rclone remote and folder, for example `onedrive:Backups/app`, and opens
`rclone config` if the remote doesn't exist yet (a new remote of type OneDrive, signed in with an
account of the family's tenant). Use a folder for the backups and nothing else.

`sudo familyos backup` makes one now. **Settings → Data & backups → System** shows the last
night's run (size and where it was kept), or that it failed and at which step. `BACKUP_PING_URL`
(a setting line in `/etc/cron.d/familyos`) is called after each run, with `/fail` on the end when
it failed, for a checker that emails you. The log is `/var/log/familyos-backup.log`.

**Changing the encryption key.** If the settings file may have leaked, change
`INTEGRATION_ENCRYPTION_KEY` with the steps in the README ("Changing the encryption key"): the
old key goes in `INTEGRATION_ENCRYPTION_KEY_PREVIOUS` until System says everything is re-sealed.
Keep the old key in the password manager for older backups.

**Disk encryption** is optional: section 6, "Disk encryption (optional)", says what it protects
and how to set it up. The backups this section makes are encrypted with `age`, so the NAS share
doesn't need an encrypted volume for them. Whole-disk copies of the VM (hypervisor backups) do:
see section 6.

### In the app: the household backup

**Settings → Data & backups** (`/data`). Any grown-up can download a spreadsheet (CSV) of a
section. The medicine spreadsheets are handled like a backup: by the grown-up themselves, signed in
within 15 minutes, listed in the backup history, and the admins are told. Admins can download a **whole-household backup** (`.json`): everything that lives only in
the app, without PINs, sign-in links, photos or stored connection secrets. It holds meds,
contacts, notes and the household's location, so it's **locked with a passphrase** you type when
you download it (at least 12 characters, twice; a few words works well). The passphrase isn't kept
anywhere, by the app or the server: **save it in the password manager before you download**, because
without it nobody can open the file. Keep the file somewhere private anyway. It also carries
the history of chores, homework and school forms (who marked what done, gave it to whom, changed
a due date or a grade). A note's text never goes into that history, only that it changed.

- **Money jars ride in it sealed**, encrypted with `INTEGRATION_ENCRYPTION_KEY`: the admin holding
  the file can't read them; only a server with the same key can put them back. **Keep that key in
  the password manager, not next to the file.**
- **Restoring a locked backup** asks for its passphrase. It opens in your browser; the passphrase
  isn't sent to the server. The copy of the household from just before the restore, which
  downloads automatically, is locked with the same passphrase. Backups from before they were locked
  still restore: the page asks you to choose a passphrase for that copy.
- Backups and restores need you to be **using the app as yourself** (your own sign-in, not a
  switched profile), signed in within the last 15 minutes (the page offers **Sign in again**).
- A medicine someone marked **Only me and the admins** is in the backup with that mark, and admins
  see it everywhere in the app; other grown-ups don't, in the app or in their spreadsheets.
- A backup made by a newer version of the app (say, one with as-needed medicines) won't restore
  on an older one: update the server first. Older backups always restore on a newer one.
- Every backup and restore is in **Backup history** on the same page, and announced in the bell
  and Teams to the other admins and every money jar member.

### Each grown-up's own money copy

Money → **Keep a copy** downloads a readable file of the jars you're in. Bank connections aren't in
any backup: members reconnect after a restore.

## 13. Restoring, and the restore drill

### Putting back a nightly dump (the whole database)

Stop the app, restore in one transaction (a failed restore leaves the database as it was), then
start everything so any newer migrations run before the app:

```bash
cd /opt/familyos
docker compose -f docker-compose.prod.yml stop app
(umask 077; read -rsp 'Backup key: ' k && printf '%s\n' "$k" > /tmp/backup-key.txt)   # paste it from the password manager
(umask 077; age -d -i /tmp/backup-key.txt -o /tmp/restore.dump /var/backups/familyos/<file>.dump.age)
docker compose -f docker-compose.prod.yml exec -T db pg_restore -U familyos -d familyos --clean --if-exists --single-transaction --no-owner --no-privileges < /tmp/restore.dump
shred -u /tmp/restore.dump /tmp/backup-key.txt
docker compose -f docker-compose.prod.yml up -d
```

It needs the same `BETTER_AUTH_SECRET` and `INTEGRATION_ENCRYPTION_KEY` as when it was made.

### Restoring a household backup (in the app)

Settings → Data & backups → restore. You see what will change, type `REPLACE`, and a copy of the
household as it was downloads first. Tick **Also put the money jars back** to bring the sealed jars
back (members are told). Afterwards: kids' PINs in Settings → Household, invites for passkey
people, and reconnect bank feeds and other connections.

**Gift ideas** in a backup never include the ones for whoever took the file, so a restore can't put
those back; the ideas for the admin restoring are kept as they are. The preview says how many it
replaces.

### The restore drill

Every few months, and after any big change, prove a backup really restores:

```bash
sudo familyos drill
```

That drills the newest backup; `sudo familyos drill <file>` another one (without the installer:
`cd /opt/familyos && scripts/restore-drill.sh /var/backups/familyos/<newest>.dump.age`, as
`<you>`). It asks you to paste the backup key from the password manager (or set `AGE_IDENTITY_FILE`), and
removes it again with everything else it made.

It restores the dump into a throwaway stack beside the real one (its own database, network and
settings, fresh keys, no background jobs, no Microsoft, alerts or tunnel), migrates, starts the
app, waits for it to be healthy, compares row counts with the `.counts` file, checks a database
from newer code still migrates (what a rollback leaves), and removes everything. It ends with
`drill: ok`. Nothing touches the real database. Rehearse break-glass at the same time.

A drill that passes adds a line to `/var/backups/familyos/restore-drills.log`, so
`tail -n1 /var/backups/familyos/restore-drills.log` says when a restore last worked.

**If the server itself is lost,** follow [The server is gone](../runbooks/server-gone.md): a new
VM, the keys, the newest backup, and the app running again within a business day.

## 14. Break-glass: when Cloudflare is down

Only for reaching the app through Cloudflare.

An emergency entrance on the home network, **off unless you switch it on from the server**. It
serves the app's own address (passkeys only work there) with a certificate kept current in
advance, skips only Cloudflare's gate (everyone still signs in), tells every admin when it starts
and ends, shows a banner on every page, and switches itself off after 24 hours at most.

### Once

The installer sets break-glass up when you answer **Yes** to "Break-glass entrance": it saves the
DNS-only API token (section 3, step 6) in `/etc/familyos/secrets/cf_dns_token` and the server's
home-network address as `BREAK_GLASS_LAN_IP`, adds two jobs to `/etc/cron.d/familyos`, and gets
the first certificate. The first job renews the certificate every Monday at 04:00 (by DNS
challenge, so it works while nothing points at the server); the second, every 10 minutes, ends an
entrance that has run out. To add it later: `sudo familyos setup --reconfigure`. Without the
installer: section 19, steps 7, 11 and 12.

If getting the certificate fails, the installer carries on and says so; `sudo familyos check`
shows whether there is a certificate and when it runs out. The certificate log is
`/var/log/familyos-cert.log`. If it later stops being renewed, admins are told (section 16).

### In an emergency, at home

1. On the server (the Proxmox console, or SSH):

   ```bash
   sudo familyos break-glass on
   ```

   That's 24 hours; `on 4` is four. `sudo familyos break-glass status` says whether it's on and
   until when. (Without the installer: `sudo /opt/familyos/scripts/break-glass.sh on`.)
2. **Point the address at the VM** on the devices that need it: a local DNS override on the router
   or Pi-hole, or a line in one device's hosts file:

   ```text
   <VM address>  familyos.example.com
   ```

   Browsers using their own secure DNS may skip the router's answer; the hosts file always wins.
3. Sign in as usual. Every page shows "Emergency local access is on until …".
4. When Cloudflare is back:

   ```bash
   sudo familyos break-glass off
   ```

   and remove the DNS override or hosts line.

Rehearse it with the restore drill: switch it on, sign in from one device through a hosts-file
line, switch it off.

## 15. Updating and rolling back

**Update:**

```bash
sudo familyos update
```

That moves to the newest version published from `main`; `sudo familyos update <commit>` moves to
that commit. Without the installer, as `<you>`:

```bash
cd /opt/familyos
git fetch && git checkout <a newer commit on main>
scripts/deploy.sh
```

Either way it checks the images' signed build records, takes a backup, pins the images by digest in `.env`
(the old pins stay in `.env.previous`), runs any new migrations, then replaces the app. Read the
pull request or docs/BUILD.md for the phase first: some updates ask for a step of their own. A
commit with no published image, or one whose record doesn't check out, stops it before anything
changes. `scripts/deploy.sh --check <commit>` only checks.

**Changed a setting** in `familyos.env`? The app has to be made again to read the file (a plain
restart doesn't):

```bash
sudo familyos apply
```

Without the installer: `scripts/stack-mode.sh apply`.

**Roll back:** `sudo familyos rollback` goes back to the version in `.env.previous`, the one that
ran before the last update. Without the installer: the same steps as an update, with the previous
commit (`git checkout <previous commit>`, then `scripts/deploy.sh`). A migration the
older code doesn't know stays applied (the restore drill checks that still works). To go back
further, restore a backup (section 13).

**A migration failed:** the app stays down on purpose. Read why, fix the cause, mark it rolled
back, and start again:

```bash
docker compose -f docker-compose.prod.yml logs migrate
docker compose -f docker-compose.prod.yml run --rm migrate node_modules/.bin/prisma migrate resolve --rolled-back <migration name>
docker compose -f docker-compose.prod.yml up -d
```

**Changing the database passwords:** the app's (`DATABASE_URL`): change it in `familyos.env` and
recreate; the migrate service sets it on its way up. The owner's: the password file only applies
to a brand-new database, so change it inside the database first, then update `db_password` and
`MIGRATE_DATABASE_URL`, and recreate:

```bash
docker compose -f docker-compose.prod.yml exec db psql -U familyos
# ALTER USER familyos PASSWORD '<new password>';
```

**Moving an install from before Phase 61 to two logins (once):** add `MIGRATE_DATABASE_URL` with
the line `DATABASE_URL` has now (the owner), change `DATABASE_URL` to
`postgresql://familyos_app:<a new password>@db:5432/familyos?schema=public`, then
`docker compose -f docker-compose.prod.yml up -d`. The migrate service makes the `familyos_app`
login with exactly what the app needs before the app starts; its log says so. Until then, an
install with only `DATABASE_URL` keeps working as one login. The app's own container never sees
the owner's URL: `docker-compose.prod.yml` blanks `MIGRATE_DATABASE_URL` for it.

**Sentry (optional error reports):** set `SENTRY_DSN` in `familyos.env` and recreate the app
(as for any setting). Nothing about it is built into the image. What it may receive
is locked down in code (README "Error monitoring"); also switch on **Prevent Storing of IP
Addresses** in the Sentry project.

**Base images** (Node, Postgres, cloudflared, Caddy, lego) are pinned by digest. Bump them on
purpose, at least 7 days after a release.

## 16. Logs and troubleshooting

| What | Where |
| --- | --- |
| The app | `docker compose -f docker-compose.prod.yml logs -f app` |
| A failed migration | `docker compose -f docker-compose.prod.yml logs migrate` |
| The tunnel | `docker compose -f docker-compose.prod.yml logs -f tunnel` |
| What's running | `docker compose -f docker-compose.prod.yml ps` |
| Nightly backups | `/var/log/familyos-backup.log` |
| Break-glass | `/var/log/familyos-break-glass.log`, `journalctl -t familyos` |
| Break-glass or home https certificate | `/var/log/familyos-cert.log` |
| The installer | `/var/log/familyos-setup.log` |
| The `familyos` command | `/var/log/familyos-admin.log` |
| Rotating those logs | `/etc/logrotate.d/familyos`, put there by the installer (weekly, 8 kept). The containers' own logs are capped at 50 MB each already. |
| Sign-in changes | Settings → Sign-in → Recent changes (90 days); older ones: `sign_in.event` lines in the app's log |
| Backups and restores | Settings → Data & backups → Backup history |
| Did the jobs and the nightly backup run? | Settings → Data & backups → System |
| Who changed what, anywhere | The change record: the `change_record` table (below) |

Run the `docker compose` lines from `/opt/familyos`. `sudo familyos logs` follows the app's log
(`sudo familyos logs tunnel` the tunnel's).

**Start with `sudo familyos check`.** It checks the machine, Docker, the settings and secret files
(owners and modes included), whether the database, app and tunnel are up and the tunnel is
connected, the backups (the job, the NAS mount, a backup in the last 26 hours, a restore drill in
the last 120 days) and break-glass, and prints what to run to fix each problem.

**The app's log** is one JSON line per event (`time`, `level`, `event` and a few fields, never a
name), so it filters well: `docker compose -f docker-compose.prod.yml logs app | grep '"level":"error"'`.
Every error caught and handled is a line too (`error.caught`), with or without Sentry.

**System** (admins, at the bottom of Data & backups) shows each background job's last good run
(**Reminders** among them, Phase 62, with how many it sent) and
last failure, and the nightly backup's. **Late** means it hasn't run when it should have (a job
every 30 minutes, the backup every night); **Failing** shows the short reason. Admins also get a
reminder (the bell, and Teams or email if they use them for reminders) when a job starts failing
or runs late, or the backup fails or is more than 36 hours late: once per problem, again if it
comes back after working, and a line in the morning summary. Switch it off in My notifications.
**The https certificate** is there too, with the day it runs out: the one the family uses with **At
home**, or break-glass's with Cloudflare. It renews itself with about a third of its life left. If
it hasn't with a quarter left (about 16 days), it shows **Failing** and admins get the reminder every
week until it's fixed. (With your own reverse proxy, the proxy looks after the certificate.)
A job that takes more than 10 minutes is marked failed ("timed out") and the rest carry on.
The reminder comes from the reminders job itself, so it can't tell you that job stopped. For a nudge when
nothing is looking, set `HEALTHCHECK_PING_URL` in the settings file to a check-in URL (a
healthchecks.io check, or your own): the app calls it after each run of the jobs, with `/fail` on
the end when one failed, so the checker can email you when a ping is missing or failed.

**The change record.** Every change to the family's data is recorded by the database itself, in
the same save: which record, what it was before and after (only the fields that changed), when,
and who made it (the profile in use and the sign-in behind it, or the background job). Secrets
(PINs, sign-in tokens, stored connection keys, phone alert keys, photos) only ever show as
"(hidden)". The app's own database login can read it but can't add, change or delete a line, so
a fault in the app can't rewrite history. A few housekeeping tables aren't recorded (sign-in
sessions, rate limits, job heartbeats, "already sent" markers, and copies of outside calendars).
It's kept indefinitely. The same goes for a jar's history, undone doses and the backup
history: the app's login can add to them but not change or delete them, and a jar's history is
kept as long as the jar. There's no page for the change record yet; look with `psql` as the owner:

```sh
docker compose -f docker-compose.prod.yml exec db psql -U familyos -d familyos -c \
  'SELECT at, "tableName", op, "actorId", via, before, after FROM change_record ORDER BY id DESC LIMIT 20'
```

**Everyone gets "Forbidden".** The app is refusing requests without a valid Cloudflare Access
token. Its log says why, once a minute per reason:

```text
[access] Refused a request without a valid Cloudflare Access token (wrong audience).
```

| Reason | Usually means |
| --- | --- |
| `no token` | The request didn't come through Access: no Access application covers the hostname, or something reaches the app another way |
| `wrong audience` | `CF_ACCESS_AUD` isn't this application's AUD tag |
| `wrong issuer`, `unknown key` | `CF_ACCESS_TEAM_DOMAIN` is another team's |
| `expired`, `not yet valid` | The VM's clock is off; check it keeps time |
| `malformed`, `bad signature` | Not a real Access token |

With `ACCESS_MODE=home` or `proxy` the line is `Refused a request whose Host header isn't ...` instead: the
request asked for another address than `BETTER_AUTH_URL`, or the reverse proxy doesn't pass on the
`Host` the browser sent (in nginx, `proxy_set_header Host $host`).

**Every page says "This server's access settings are wrong; see its log."** (a 503): an Access value
is missing, `CF_ACCESS_TEAM_DOMAIN` isn't of the form `<team>.cloudflareaccess.com`, or `ACCESS_MODE`
is misspelled or doesn't match the Access values. The log says which at start
(`access.misconfigured`). Fix `familyos.env`, then run `sudo familyos apply`.

**The log says `access.client_address` at start.** With `ACCESS_MODE=proxy`, `TRUSTED_PROXIES` is
empty or has an entry that isn't an address or a range. The app can then fail to tell visitors
apart, and one person's failed sign-ins can block everyone's. Set it to the reverse proxy's address.

**The app keeps restarting.** The health check (`/api/auth/ok`) uses the database, so a database
that's down makes the app unhealthy and Docker restarts it. Look at
`docker compose -f docker-compose.prod.yml logs db`.

**The tunnel doesn't start.** It waits for the app to be healthy. If the app is healthy, check the
tunnel's log: if it can't read its token, `tunnel_token` isn't owned by uid 65532 (section 7).

**The https certificate isn't being renewed.** See why, then try again now:

```bash
sudo tail -n 20 /var/log/familyos-cert.log
```

```bash
sudo /opt/familyos/scripts/home-cert.sh
```

(For break-glass's: `sudo /opt/familyos/scripts/break-glass-cert.sh`.) What the reason means:

| It says | Do this |
| --- | --- |
| `invalidContact` | Let's Encrypt refuses the contact email: set a real address |
| `access token`, `credentials`, `error presenting token` | The DNS company refused the token, or it can't change this domain: make a new one |
| `propagation`, `time limit exceeded` | The DNS company was slow: try again in a few minutes |
| `rateLimited` | Too many tries for this name: wait until the time it gives |

`sudo familyos setup --reconfigure` changes the email or the token.

**The app stopped at start with a settings error.** A partial set of `MICROSOFT_*` or `OIDC_*`,
in `familyos.env`, or `DEV_AUTH` set. The log names it.

**Microsoft or the other provider is off after a restart.** Look for `integrations.not_applied` in
the app's log. Settings saved in the app that can't be read, or that belong to a different provider
from the one people sign in with, are left off; passkeys still work. Save them again in Settings →
Integrations.

**"Today" is wrong.** Check the time zone in Settings → Household: the app follows it, not the
server's `TZ`.

**Someone signed in with Microsoft lands on "not provisioned".** Their account has no `Admin` or
`Adult` app role in Entra.

**The backup log says the NAS copy was NOT made.** The share isn't mounted, or the NAS doesn't answer.
Turn the NAS on and mount the share (`sudo mount /mnt/nas/familyos`), then run `sudo familyos backup`.
The copy on the server and the off-site copy were still made, and updates still work meanwhile.

**Phone alerts stopped for everyone.** The keys couldn't be read (usually a changed
`INTEGRATION_ENCRYPTION_KEY`): Settings → Alerts offers an admin new keys, then each phone turns
alerts on again.

## 17. Security in plain words

- **Who can reach the app** depends on the way you chose (section 1):
  - **At home:** only devices on your home network or your VPN. Visitors from public addresses are
    refused, even if a router port is opened by mistake. Guests on the same network can open the
    sign-in page; on a guest network of their own, blocked from the server (section 6, "Separate
    home networks"), they can't.
  - **Your own reverse proxy:** whoever your proxy lets in.
  - **Cloudflare:** Cloudflare Access asks everyone who they are before anything reaches the
    server, and the app itself checks Cloudflare's signature on every request, so even a device on
    the home network can't go around it.
- **No open doors at home.** No router ports are opened: Cloudflare's tunnel connects out. The
  database sits on a network with no way out.
- **Everything in transit is encrypted** with HTTPS, to every device. With your own reverse proxy on
  another machine, the stretch between it and the server is plain HTTP on your own network.
- **The app's own lock.** Everyone signs in with a passkey or Microsoft, every 30 days. Kids use
  PINs only inside a grown-up's sign-in. Cloudflare adds a second sign-in in front, about monthly.
- **Passkeys can't be phished or reused** and are tied to this one address.
- **Secrets stay out of the code.** Settings live in one locked-down file on the server; passwords
  and tokens in files only their user can read. PINs are hashed (Argon2id); stored connections are
  encrypted with `INTEGRATION_ENCRYPTION_KEY`.
- **Money is private inside the app.** A jar opens only for its own members using the app as
  themselves; being an admin grants nothing. Honest limit: whoever runs the server, the database or
  the Microsoft tenant could still read the data.
- **Pages can only run the app's own scripts** (a strict content security policy), and sign-in
  attempts are rate-limited in the database, so a restart doesn't reset them.
- **Little stays on a phone.** The only page kept on a device is the Shop list, so it opens in a
  store with no signal: saved only from a clean, signed-in page, kept a week, and removed when
  anyone signs out on that device. Besides it, a phone keeps only grocery ticks waiting to be
  sent (item ids, nothing else), for a week at most.
- **Changes are recorded.** Every change to the family's data is in the change record, with who
  made it and what it was before, and the app can't edit it (section 16). Sign-in changes,
  invites, resets, backups and restores are also logged and announced, and break-glass tells
  every admin.
- **Backups are kept, copied off the VM and practiced.** Nightly, 14 days, on the NAS, with a drill
  that confirms they restore and records when it last did.
- **The containers are locked down:** read-only, no extra privileges, not running as root, with
  memory, CPU and process limits, base images pinned, dependencies pinned and checked (README
  "Dependencies").
- **What runs is what was built and checked.** Images are scanned for known vulnerabilities before
  they're published, the code is scanned on every change, and the server runs each image by its
  digest only after its signed build record checks out.

## 18. A routine

- **Weekly:** `sudo familyos check`.
- **Monthly:** update (section 15), after reading what changed.
- **Every few months:** the restore drill (`sudo familyos drill`) and, with Cloudflare, a break-glass rehearsal. Check the password manager
  still has the current `familyos.env`, and that the second adult's copy of the keys does too.
- **When someone leaves or loses a phone:** Settings → Sign-in (reset or take away), remove their
  phone from alerts, and take them out of the Cloudflare Access policy (and Entra), if you use them.

## 19. Setting up by hand

The steps the installer takes, for a server set up without it or to check its work. Do them as
`<you>` unless a line says `sudo`.

1. **Docker** from Docker's own packages (docs.docker.com, "Install Docker Engine on Debian";
   that brings the `docker compose` plugin), and `git`, `openssl`, `jq` and `cron`. For
   NFS add `nfs-common`, for SMB `cifs-utils`, and `rclone` for an off-site copy.
2. **The GitHub CLI**, version 2.102 or newer, from cli.github.com ("Installation", Debian), and
   `curl` and `jq`. It checks the images' signed build records and needs no sign-in. Debian's own
   `gh` package is older than 2.102.
3. **Only you in the `docker` group.** Anyone in it can read the app's settings
   (`docker inspect`) and is as good as root on the VM.

   ```bash
   sudo usermod -aG docker <you>
   ```

   Sign out and back in for it to apply.
4. **The code** goes in `/opt/familyos`, owned by you:

   ```bash
   sudo install -d -o <you> /opt/familyos
   git clone https://github.com/D0NM3GA/FamilyOS.git /opt/familyos
   ```

   Then `age`, which encrypts the backups, in the version the app is tested with:

   ```bash
   sudo bash -c '. /opt/familyos/scripts/setup/backup-keys.sh && install_age'
   ```

5. **Folders and log files.** The nightly backup runs as you, and Debian only lets root write in
   `/var/backups` and `/var/log`:

   ```bash
   sudo install -d -m 700 -o <you> /etc/familyos /etc/familyos/secrets /var/backups/familyos
   sudo install -m 600 -o <you> /dev/null /var/log/familyos-backup.log
   sudo cp /opt/familyos/deploy/logrotate/familyos /etc/logrotate.d/
   ```

6. **The settings file** (section 7 says what each setting is):

   ```bash
   cp /opt/familyos/familyos.env.example /etc/familyos/familyos.env
   chmod 600 /etc/familyos/familyos.env
   ```

   Make `BETTER_AUTH_SECRET` and `INTEGRATION_ENCRYPTION_KEY` with `openssl rand -base64 32`
   each, and the app's database password in `DATABASE_URL` with `openssl rand -hex 24`.
7. **The secret files and the backup's public key:**

   ```bash
   cd /etc/familyos/secrets
   openssl rand -hex 24 > db_password && chmod 600 db_password       # then put the same value in MIGRATE_DATABASE_URL
   # paste the tunnel token into tunnel_token, then:
   sudo chown 65532:65532 tunnel_token && sudo chmod 400 tunnel_token
   # paste the DNS-only API token into cf_dns_token (empty without break-glass), then:
   chmod 600 cf_dns_token
   cp ~/backup-key.pub /etc/familyos/backup-recipients.txt           # section 5
   ```

8. **Mount the NAS share**, for example at `/mnt/nas/familyos`, with an `/etc/fstab` entry so
   it's mounted again after a reboot. The backup checks it's mounted before copying.
9. **The off-site copy** (optional): `rclone config` as yourself, a remote named `onedrive`, type
   OneDrive, signed in with an account of the family's tenant. Make a folder for the backups and
   nothing else (say `Backups/app`), and check `rclone lsd onedrive:` works.
10. **First start.** Pick the newest commit on `main` that has published images, then:

    ```bash
    cd /opt/familyos
    git checkout <a commit on main>
    scripts/deploy.sh
    ```

    `scripts/deploy.sh` checks both images' signed build records (signed by this repository's
    Container workflow on `main`, from that commit), pins them by digest in `.env` beside the compose file, runs the
    migrations and starts everything, waiting for the app to be healthy. It stops at the first
    thing that fails and says what. Check it with
    `docker compose -f docker-compose.prod.yml ps`.
11. **The jobs**, in `/etc/cron.d/familyos` (owned by root, mode 644):

    ```bash
    SHELL=/bin/bash
    PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
    15 3 * * * <you> BACKUP_NAS_DIR=/mnt/nas/familyos BACKUP_RCLONE_REMOTE=onedrive:Backups/app /opt/familyos/scripts/backup-prod.sh >> /var/log/familyos-backup.log 2>&1
    0 4 * * 1 root /opt/familyos/scripts/break-glass-cert.sh >> /var/log/familyos-cert.log 2>&1
    */10 * * * * root /opt/familyos/scripts/break-glass.sh check >> /var/log/familyos-break-glass.log 2>&1
    ```

    The last two only with break-glass (section 14). Leave out `BACKUP_RCLONE_REMOTE=…` without
    an off-site copy.
12. **The first break-glass certificate** (with break-glass): `sudo /opt/familyos/scripts/break-glass-cert.sh`.
13. **The setup code's folder**, which the app reads and only root writes:
    `sudo install -d -m 755 -o root -g root /etc/familyos/setup-code` (Docker makes it at the first
    start if it's missing). When you're ready to set the app up, `sudo /opt/familyos/scripts/setup-code.sh`
    shows the code to type (section 8).
14. **A first backup**, to see it work: `/opt/familyos/scripts/backup-prod.sh` with the same
    settings as the cron line.
15. **Check it all:** `sudo /opt/familyos/scripts/setup/doctor.sh`.
