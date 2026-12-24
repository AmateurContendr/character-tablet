# Running Dragon Tablet on a home server (Linux or a Proxmox container)

This guide puts Dragon Tablet on an always-on Linux machine at home, so everyone at the table opens it on their
phone. It is written for a Proxmox homelab with a new LXC container, but steps 2 onwards work on any Ubuntu 24.04 or
Debian 12 machine.

What you end up with:

- The app runs as a background service (`dragon-tablet`) that starts when the server boots and restarts itself if
  it crashes.
- One address for everyone on your home network, for example `http://192.168.1.60:8000`.
- A backup every night at 03:17, 14 kept.
- Nothing is reachable from the internet. Sign-in emails go out, nothing comes in.

The examples use `192.168.1.x` addresses and container ID `106`. Use your own network's numbers.

## 1. Make the container (Proxmox)

It needs very little: 2 CPU cores, 1 GB RAM, 512 MB swap and an 8 GB disk. After setup the app uses about 300 MB of
disk plus your campaigns and backups (see [self-hosting.md](self-hosting.md) for sizes).

**Get the Ubuntu 24.04 template** (skip if you already have it): in the Proxmox web UI, click your **local** storage,
then **CT Templates › Templates**, search `ubuntu-24.04`, and press **Download**.

**Create the container**, either in the web UI with **Create CT**:

| Tab | Setting |
|---|---|
| General | CT ID `106`, hostname `dragon-tablet`, **Unprivileged container** ticked, **Nesting** ticked, set a root password |
| Template | `ubuntu-24.04-standard_…` |
| Disks | 8 GB |
| CPU | 2 cores |
| Memory | 1024 MB, swap 512 MB |
| Network | IPv4 **Static**: `192.168.1.60/24`, gateway `192.168.1.1` (a free address on your network) |
| Confirm | tick **Start after created** |

Then under the container's **Options**, set **Start at boot** to Yes.

Or in one command on the Proxmox host's shell (check the exact template name with `pveam list local`):

```bash
pct create 106 local:vztmpl/ubuntu-24.04-standard_24.04-2_amd64.tar.zst \
  --hostname dragon-tablet --cores 2 --memory 1024 --swap 512 --rootfs local-lvm:8 \
  --net0 name=eth0,bridge=vmbr0,ip=192.168.1.60/24,gw=192.168.1.1 \
  --unprivileged 1 --features nesting=1 --onboot 1 --password --start 1
```

Nesting lets systemd inside an Ubuntu 24.04 container work properly; Proxmox recommends it for unprivileged
containers.

## 2. Install the app

Open the container's **Console** in Proxmox (or `pct enter 106` on the host) and sign in as root. Then:

```bash
apt-get update && apt-get install -y curl
curl -fsSLO https://raw.githubusercontent.com/AmateurContendr/character-tablet/campaign-app/deploy/linux/install.sh
bash install.sh
```

It first asks which address people will open. Press Enter for the home network, which is what this guide describes. If
you type a domain of yours instead, it connects the server to the internet at the end
([cloudflare-tunnel.md](cloudflare-tunnel.md)). To answer beforehand, set `SERVER_ADDRESS=home` or
`SERVER_ADDRESS=tablet.yourdomain.com`.

The rest takes a few minutes. It installs what the app needs, downloads the code, builds it, and starts the service. When it
finishes it prints the address to open, for example `http://192.168.1.60:8000`.

What goes where:

| Path | What |
|---|---|
| `/opt/dragon-tablet` | the code, its Python venv and the built web pages |
| `/etc/dragon-tablet/env` | settings, including the email password (readable by root and the app only) |
| `/var/lib/dragon-tablet/data` | campaigns, uploads and content packs |
| `/var/lib/dragon-tablet/backups` | nightly backups |
| `/opt/node` | Node.js, used only to build the web pages |

The app runs as its own `dragon` user and can write only to `/var/lib/dragon-tablet`.

## 3. Sign-in emails

Everyone signs in with a link sent by email. You have two choices.

**Real email (recommended).** Edit the settings with `nano /etc/dragon-tablet/env` and fill in the `SMTP_` lines.
With a Gmail account:

1. Turn on 2-Step Verification for the Google account, then create an **app password** at
   <https://myaccount.google.com/apppasswords>. It's 16 letters. Your normal password won't work.
2. Set:
   ```
   SMTP_HOST=smtp.gmail.com
   SMTP_PORT=587
   SMTP_SECURITY=starttls
   SMTP_USERNAME=yourname@gmail.com
   SMTP_PASSWORD=abcdabcdabcdabcd
   SMTP_FROM=Dragon Tablet <yourname@gmail.com>
   ```
3. Save (Ctrl+O, Enter, Ctrl+X) and run `systemctl restart dragon-tablet`.

The password stays in that file on the server. It is never sent to a browser.

**No email.** Leave `SMTP_HOST` empty. The links are written to the app's log instead. When someone asks to sign in,
run this on the server and give them the link:

```bash
/opt/dragon-tablet/deploy/linux/sign-in-links.sh
```

Links work once and expire after 15 minutes. A sign-in lasts 90 days on that device, or until the
browser closes (24 hours at most) if **Remember me** was unticked.

Whichever you use, make sure `PUBLIC_URL` in the same file is the address people open (the installer fills it in).
Sign-in links point there.

To stop strangers from creating accounts, set `ALLOW_SIGNUPS=false`; then only people you invite can join.


Optional: **Sign in with Google** needs an `https://` domain address, not a plain-HTTP IP address. Options and
setup are in [google-sign-in.md](google-sign-in.md). To put the server on HTTPS at your own domain (still home-network
only), see [https-own-domain.md](https-own-domain.md). To reach it from the internet instead, without
opening a router port, see [cloudflare-tunnel.md](cloudflare-tunnel.md).

**Make yourself an Admin.** Only DMs can create campaigns, and only an Admin can add DMs. Sign in once to create your
account, then run this with the email you used:

```bash
/opt/dragon-tablet/deploy/linux/accounts.sh admin you@example.com
```

Reload the app. You can now create campaigns, and choose the other DMs under **Account settings › Admin**. Players don't
need a role. (`go-online.sh` does this step for you.)

## 4. Phones and tablets

1. Connect the phone to your home Wi-Fi.
2. Open the address (for example `http://192.168.1.60:8000`) in the browser.
3. Sign in with your email and open the link from the email **on the same phone**.
4. Put it on the home screen:
   - **iPhone / iPad (Safari):** tap the **Share** button, then **Add to Home Screen**.
   - **Android (Chrome):** tap the **⋮** menu, then **Add to Home screen**.

Over plain `http://` the icon opens the app in the browser. Installing it as a full-screen app with offline caching
needs HTTPS, which browsers require for that feature.

## 5. Everyday commands

Run these as root in the container.

| To | Run |
|---|---|
| See if it's running | `systemctl status dragon-tablet` |
| Watch the log | `journalctl -u dragon-tablet -f` |
| Restart (after changing settings) | `systemctl restart dragon-tablet` |
| Update to the newest version | `/opt/dragon-tablet/deploy/linux/update.sh` |
| List accounts, add or remove an Admin, delete an account | `/opt/dragon-tablet/deploy/linux/accounts.sh` |
| Back up right now | `systemctl start dragon-tablet-backup` |
| When the next backup runs | `systemctl list-timers dragon-tablet-backup` |

`update.sh` backs up first, downloads the newest code, rebuilds and restarts. Settings and data are kept.

## 6. Backups

**Installed while the app was still called Dungeon Tablet?** `update.sh` stops and tells you to run
`bash /opt/dungeon-tablet/deploy/linux/install.sh` once. That backs up, moves the settings and data to the
`dragon-tablet` folders in the table above and renames the service. Updates work as usual afterwards.

Nightly backups land in `/var/lib/dragon-tablet/backups`, which is on the same disk as the app. That protects against
mistakes (a deleted campaign) but not against the disk failing. To cover that too, either:

- add container 106 to a **Proxmox backup job** (Datacenter › Backup) that writes to another disk or a NAS, or
- point `BACKUP_DIR` in `/etc/dragon-tablet/env` at a folder on another disk mounted into the container.

To restore a backup, see [self-hosting.md](self-hosting.md#backups). The data folder is
`/var/lib/dragon-tablet/data`; stop the service first with `systemctl stop dragon-tablet`.

## 7. Moving campaigns from your PC

Campaigns made with `start-app.bat` on your PC live in that PC's `backend/var/` and don't move by themselves.

- **Everything you own:** on the PC, open **Account settings › Import & export › Export my data** to get a
  `.tabletbackup` file. On the server's address, sign in with the same email and import that file in the same place.
  Content packs (`.tabletpack`) import there too.
- **One campaign:** use **Export campaign** (Campaign settings or Account settings) to get a `.tablet` file, then on
  the server choose **Create New Campaign › Import a campaign**. You become its DM.

Players then join through your invites as usual.

## Troubleshooting

- **The page won't load on the phone.** Check the phone is on the home Wi-Fi (not mobile data), and that
  `systemctl status dragon-tablet` says `active (running)`.
- **Sign-in link opens the wrong address.** Fix `PUBLIC_URL` in `/etc/dragon-tablet/env` and restart.
- **No email arrives.** `journalctl -u dragon-tablet -n 50` shows the email error. With Gmail, it's almost always
  the app password.
- **It worked, then stopped after an update.** `journalctl -u dragon-tablet -n 100` shows why. Your data is safe;
  the update took a backup first.
