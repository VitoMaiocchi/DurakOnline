# Hosting Durak Online at home (VM + Cloudflare Tunnel)

This guide runs the game on a home computer, inside a VM, and makes it reachable worldwide at
`https://durakonline.ch` without opening any ports on the router.

```
 players (browser)  ──HTTPS──▶  Cloudflare  ◀──outgoing tunnel──  cloudflared ─▶ durak (game server)
                                                                  └──────── VM at home ────────┘
 admins (ssh)  ──────────────  Tailscale (private network)  ─────────────────▶ VM :22
```

- **Players** only talk to Cloudflare. The home IP stays hidden and nothing is port-forwarded.
- **Admins** reach the VM over SSH through Tailscale, a free private network. SSH is never exposed to the internet.
- The game and the tunnel each run in a locked-down Docker container: non-root, read-only filesystem, no capabilities, memory limits.

Who does what:
- **Host:** the person who owns the computer. Does parts 1–3.
- **Admin:** the person who manages the game. Does parts 4–6. Can also do part 3.4 onwards once SSH works.

---

## 1. Create the VM (host)

Use any hypervisor, for example Proxmox, virt-manager/KVM, VirtualBox or Hyper-V.

| Setting | Value |
|---|---|
| OS | Debian 13 or 12 (netinst, no desktop) or Ubuntu Server 24.04 |
| CPU | 1–2 vCPUs |
| RAM | 1–2 GB |
| Disk | 16 GB |
| Network | NAT or bridged; only outgoing internet access is needed |

During the Debian install:
- Select only **SSH server** and **standard system utilities**.
- Create a normal user for yourself.

**Recommended:** put the VM on a separate network or VLAN from the rest of the home network. Alternatively, keep it behind the hypervisor's NAT. If something in the VM were ever compromised, it then can't reach your other devices.

Make sure the VM **starts automatically** when the host boots. In Proxmox that's the "Start at boot" option; in virt-manager it's autostart.

## 2. Base setup and automatic security updates (host)

```bash
su -                                  # or use sudo
apt update && apt full-upgrade -y
apt install -y sudo curl git ufw unattended-upgrades
dpkg-reconfigure -plow unattended-upgrades   # answer "Yes": security updates install automatically
```

## 3. SSH access via Tailscale (host)

### 3.1 Install Tailscale in the VM
```bash
curl -fsSL https://tailscale.com/install.sh | sh
tailscale up
```
Open the printed link and log in with your Tailscale account (free).

### 3.2 Give the admin access
1. In the Tailscale admin console (login.tailscale.com), open **Machines**, then the VM's **⋯** menu, then **Share**.
2. Enter the admin's email address. The admin installs Tailscale on their laptop and accepts the share.
3. The admin can now reach the VM at its Tailscale IP (`100.x.y.z`) or by its name.

### 3.3 Create the admin's account (key-only login)
The admin sends their **public** SSH key, the contents of `~/.ssh/id_ed25519.pub`. If they don't have one, they create it with `ssh-keygen -t ed25519`. Never send the private key, the file without `.pub`.

```bash
adduser --disabled-password --gecos "" admin1          # pick any user name
usermod -aG sudo admin1
passwd admin1                                          # password is only needed for sudo, not for ssh login
install -d -m 700 -o admin1 -g admin1 /home/admin1/.ssh
nano /home/admin1/.ssh/authorized_keys                 # paste the admin's public key
chown admin1:admin1 /home/admin1/.ssh/authorized_keys && chmod 600 /home/admin1/.ssh/authorized_keys
```

### 3.4 Harden SSH and the firewall
First make sure your own user can log in with an SSH key. Password login is about to be switched off.

```bash
cat > /etc/ssh/sshd_config.d/10-hardening.conf <<'EOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
EOF
systemctl restart ssh

ufw default deny incoming
ufw default allow outgoing
ufw allow in on tailscale0 to any port 22 proto tcp    # ssh only via Tailscale
ufw enable
```
If you also SSH in from the home LAN, add `ufw allow from 192.168.1.0/24 to any port 22 proto tcp`, adjusted to your LAN range.

No other incoming ports are needed. The game is reached through the outgoing tunnel.

## 4. Install Docker (admin or host)

Use Docker's official repository. This works for Debian 12 and 13:
```bash
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
  | sudo tee /etc/apt/sources.list.d/docker.list
sudo apt update
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker
```
On Ubuntu, replace both `debian` with `ubuntu`.

Membership in the `docker` group is equivalent to root access. Only add trusted admins (`sudo usermod -aG docker admin1`), or just use `sudo docker ...`.

## 5. Create the Cloudflare Tunnel (admin, in the browser)

This requires `durakonline.ch` to show **Active** in the Cloudflare dashboard.

1. In **dash.cloudflare.com**, go to **Zero Trust → Networks → Tunnels → Create a tunnel**.
2. Choose type **Cloudflared** and name it `durak-zurich`.
3. On the install page, **copy the token**. It's the long string after `--token` in the shown command. Don't run the shown command; Docker runs cloudflared for us.
4. Under **Public hostname** (newer dashboards call it **Published application routes**), add:
   - Subdomain: *(leave empty)*
   - Domain: `durakonline.ch`
   - Service type: `HTTP`, URL: `durak:42069`

   Cloudflare creates the DNS record automatically.
5. Recommended Cloudflare settings for `durakonline.ch`:
   - **SSL/TLS → Edge Certificates:** turn on **Always Use HTTPS**, set **Minimum TLS Version** to 1.2, and enable **HSTS** (max-age 6–12 months, no preload).
   - **Network:** **WebSockets** must be **On** (it's the default).
   - **Security → Bots:** leave **Bot Fight Mode OFF**. It would block script clients such as our planned Durak bots. Blocking AI crawlers is fine.

The token lets anyone serve traffic for the domain, so treat it like a password. If it ever leaks, rotate it in the tunnel's settings.

## 6. Start the game (admin, via SSH)

```bash
ssh admin1@<vm-tailscale-name-or-ip>
git clone https://github.com/VitoMaiocchi/DurakOnline.git
cd DurakOnline
git checkout transition-to-web-app        # until the web app is merged into main

cd deploy
cp .env.example .env
chmod 600 .env
nano .env                                 # DURAK_DOMAIN=durakonline.ch and TUNNEL_TOKEN=<token>
sudo docker compose -f docker-compose.tunnel.yml up -d --build
```

The first build takes a few minutes because it compiles the C++ server. Then:
- `sudo docker compose -f docker-compose.tunnel.yml ps` shows both containers as `running`.
- The Cloudflare dashboard shows the tunnel as **Healthy**.
- Open **https://durakonline.ch**, create a room and send the invite link.

---

## Everyday operations

Run these in `DurakOnline/deploy`. To avoid typing `-f ...` every time, run `export COMPOSE_FILE=docker-compose.tunnel.yml` once per shell.

| Task | Command |
|---|---|
| Status | `sudo docker compose -f docker-compose.tunnel.yml ps` |
| Logs | `sudo docker compose -f docker-compose.tunnel.yml logs -f --tail=100` |
| Update to the newest code | `git pull && sudo docker compose -f docker-compose.tunnel.yml up -d --build` |
| Restart | `sudo docker compose -f docker-compose.tunnel.yml restart` |
| Stop | `sudo docker compose -f docker-compose.tunnel.yml down` |
| Clean old images | `sudo docker image prune -f` |

- Running games live in memory, so an update or restart ends games in progress. Update when nobody is playing.
- Both containers have `restart: unless-stopped`. After a reboot of the VM they come back by themselves.
- To update cloudflared, change the pinned version in `docker-compose.tunnel.yml` (tags: https://hub.docker.com/r/cloudflare/cloudflared/tags), then run the update command.
- Never set `DURAK_DEBUG=1` here. It logs every message, including players' hands.

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| Tunnel shows **Inactive/Down** | The `cloudflared` container isn't running or the token is wrong. Check `logs cloudflared`. |
| Cloudflare **error 502/1033** | The tunnel is up but can't reach the game. Check that the public hostname service is exactly `http://durak:42069` and that the `durak` container is running. |
| Page loads but "connecting…" forever | WebSockets are off in Cloudflare (Network settings), or `DURAK_DOMAIN` in `.env` doesn't match the address in the browser. The server rejects other origins; see `logs durak` for "rejected websocket from foreign origin". |
| `durakonline.ch` doesn't resolve at all | The domain isn't **Active** in Cloudflare yet, or DNSSEC at the registrar still points to the old setup. |
| Players get "Too many requests" | Many connections from one IP, e.g. bot tests from one machine. The limits are in `Networking/include/Networking/network.hpp` (`ServerConfig`). |
