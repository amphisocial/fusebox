# Deploying Fusebox to fusebox.athenabot.ai

Target: your existing EC2 box, nginx + pm2, **port 4010**.

Do these in order. Steps 1–3 happen on your Mac, 4–7 on the server.

---

## 1. Point DNS at the box

Add an **A record** for `fusebox` in the `athenabot.ai` zone, pointing at the same
Elastic IP the other apps use. Certbot will not issue a certificate until this resolves.

```bash
dig +short fusebox.athenabot.ai      # must print your EC2 IP before step 6
```

---

## 2. Create the Google OAuth client

1. [Google Cloud Console](https://console.cloud.google.com/) → pick or create a project.
2. **APIs & Services → OAuth consent screen**
   - User type: **External**, then **Publish app** (while it's in Testing, only accounts
     you list by hand can sign in — that will confuse people).
   - Scopes: the defaults are enough. Fusebox only asks for `openid email profile`.
3. **APIs & Services → Credentials → Create credentials → OAuth client ID**
   - Application type: **Web application**
   - Authorised JavaScript origins: `https://fusebox.athenabot.ai`
   - Authorised redirect URIs: `https://fusebox.athenabot.ai/auth/google/callback`

     This must match **exactly** — scheme, host, path, no trailing slash. A mismatch is
     the single most common cause of `Error 400: redirect_uri_mismatch`.
4. Copy the **Client ID** and **Client secret**. You'll paste them into `.env` in step 5.

---

## 3. Export the game and push (on your Mac)

Godot has to build the web export — the EC2 box never runs Godot. The export lands
directly in the folder the server hosts, and you commit it.

1. Install **Godot 4.3 or newer** (standard edition, not .NET) from <https://godotengine.org/download>.
2. First launch: **Editor → Manage Export Templates… → Download and Install**.
   Without templates the Web preset can't export.
3. **Import** the `client/` folder as a project and open it.
4. **Project → Export…** — the *Web* preset is already configured, including the export path.
5. Press **Export Project**, keep the path `../server/public/game/index.html`,
   untick *Export With Debug*, and save.

You should now have:

```
server/public/game/index.html
server/public/game/index.wasm
server/public/game/index.pck
server/public/game/index.js
server/public/game/index.audio.worklet.js
```

Then push the lot — the export is committed on purpose, so the server just pulls it:

```bash
cd fusebox
git init                       # first time only
git add .
git commit -m "Fusebox"
git remote add origin <your-repo-url>
git push -u origin main
```

> **Re-exporting later:** repeat steps 4–5, then `git add server/public/game && git commit && git push`.
> If you forget to export, the site still runs — `/game` serves a page telling you what's missing.

---

## 4. Pull it onto EC2

```bash
ssh ubuntu@athenabot.ai
cd ~/apps                        # wherever your other apps live
git clone <your-repo-url> fusebox
cd fusebox/server
npm install --omit=dev
```

Node 18.17+ is required (`node -v`). You're on v22, so you're fine.

---

## 5. Configure secrets

```bash
cd ~/apps/fusebox/server
cp .env.example .env
openssl rand -hex 32             # copy the output into SESSION_SECRET
nano .env
```

```ini
NODE_ENV=production
PORT=4010
PUBLIC_URL=https://fusebox.athenabot.ai
SESSION_SECRET=<the 64 hex chars you just generated>
GOOGLE_CLIENT_ID=<from step 2>
GOOGLE_CLIENT_SECRET=<from step 2>
GOOGLE_REDIRECT_URI=https://fusebox.athenabot.ai/auth/google/callback
BOT_FILL_AFTER=12
```

```bash
chmod 600 .env                   # it holds your client secret
```

`.env` is gitignored. It never leaves the server.

---

## 6. Start it under pm2

```bash
cd ~/apps/fusebox
pm2 start ecosystem.config.cjs
pm2 save                         # survives reboot, assuming pm2-startup is already set up
pm2 logs fusebox --lines 30
```

Expect: `[fusebox] listening on 127.0.0.1:4010 (production)`.

Check it locally before involving nginx:

```bash
curl -s localhost:4010/healthz
# {"ok":true,"rooms":0,"queued":0,"players":0}
```

The server binds to **127.0.0.1 only**, so port 4010 is not reachable from the
internet — nginx is the only way in. No security-group change needed.

---

## 7. nginx + certbot

```bash
sudo cp ~/apps/fusebox/nginx/fusebox.athenabot.ai.conf /etc/nginx/sites-available/fusebox.athenabot.ai
sudo ln -s /etc/nginx/sites-available/fusebox.athenabot.ai /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
```

> **If `nginx -t` says `duplicate map "$http_upgrade"`**, one of your other apps already
> defines that map. Delete the whole `map { … }` block from the top of the Fusebox
> config and reload — the existing one works fine.

Now get the certificate. Certbot edits the file in place, adds the `listen 443` block
and the HTTP→HTTPS redirect:

```bash
sudo certbot --nginx -d fusebox.athenabot.ai
```

Pick **redirect** when it offers. Then confirm renewal is wired up:

```bash
sudo certbot renew --dry-run
systemctl list-timers | grep certbot
```

Since you already run certbot for `athenabot.ai` and `flashcards.athenabot.ai`, the
renewal timer is already installed — this just adds another certificate to it.

Visit **https://fusebox.athenabot.ai**. Flip the breaker, sign in, play.

---

## Redeploying

```bash
cd ~/apps/fusebox && git pull && cd server && npm install --omit=dev && pm2 restart fusebox
```

Sessions are stored in `server/.sessions.json`, so a restart doesn't sign anyone out.
Matches in progress *are* dropped — restart when the lobby is quiet
(`curl -s localhost:4010/healthz` shows you).

---

## When something's wrong

| Symptom | Cause | Fix |
|---|---|---|
| `redirect_uri_mismatch` from Google | The URI in Google Console ≠ `GOOGLE_REDIRECT_URI` | Make them identical, character for character |
| Sign-in works, then "Access blocked" for everyone but you | Consent screen still in **Testing** | Publish the app (step 2) |
| Stuck on "Connecting…" | nginx isn't upgrading the WebSocket | Confirm the `Upgrade`/`Connection` headers in the `/ws` block |
| Signed out on every page load | `secure` cookie sent over plain HTTP | Finish certbot; make sure `NODE_ENV=production` and nginx sends `X-Forwarded-Proto` |
| `/game` shows "The arena isn't wired up yet" | Export missing | Do step 3 and commit `server/public/game` |
| pm2 restart loop | Missing env var | `pm2 logs fusebox` — it names the variable and exits deliberately |
| Game loads but everyone is a bot | Nobody else is queuing | Working as intended; bots fill after `BOT_FILL_AFTER` seconds |

Useful:

```bash
pm2 logs fusebox
curl -s localhost:4010/healthz              # rooms / queued / players right now
sudo tail -f /var/log/nginx/fusebox.error.log
```
