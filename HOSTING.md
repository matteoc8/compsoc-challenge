# Hosting on a new DigitalOcean droplet

Everything runs on one droplet with Docker Compose: Caddy (HTTPS), the site (Next.js), the
backend (FastAPI), Postgres, and Judge0 (which runs the code in a sandbox). About an hour the
first time.

> **Not yet tried on a real server.** The app and its tests run on Windows with the local
> judge, but the Docker images and Judge0 have never been run. Steps 8–9 check them: do
> them well before an event.

## 1. Which droplet

The plan: one droplet, two sizes (Basic, Regular SSD):

| When | Plan | Price* |
|---|---|---|
| **Day to day** (the site, problem of the week) | **2 GB / 1 vCPU** | **~$12/mo** |
| **Event days** (up to 10 teams at once) | **2 GB / 2 vCPU** | **~$18/mo**, billed hourly |
| Fallback, if the event test run in step 8 struggles | 4 GB / 2 vCPU | ~$24/mo |

\*At the time of writing; check the Create Droplet page.

**Create the droplet on the $12 plan.** The day before an event, **Resize → CPU and RAM only →
2 GB / 2 vCPU**, and resize back to the $12 plan afterwards. Resizing needs the droplet off for a
minute or two. Billing is hourly, so an event day costs pennies extra. "CPU and RAM only" keeps
the original disk, which is what lets you go back down.

Why these sizes: Judge0 (its server, workers, its own Postgres and Redis) plus this app's
Postgres, backend, site and Caddy use roughly 1.5 GB doing nothing, so memory is the tight part.
Both plans have 2 GB, so the setup below keeps memory use down:

- Judge0 runs **2 programs at once** (`COUNT=2` in `judge0.conf`) and the site sends it **2 jobs
  at a time** (`JUDGE_WORKERS=2` in `.env`). Both are already set in this repository.
- A **2 GB swap file** (step 3) is the safety net. If memory runs short, things slow down instead
  of crashing.

The second CPU on event days keeps the speed tests at the end of a Fastest Code / Best Time
Complexity round steadier, because measuring one team's code doesn't fight with the rest of the
site for a single CPU.

What teams see: each team can have one submission being judged at a time, and one takes a second
or two. If all 10 teams press Submit at the same moment, the last waits maybe 10–15 seconds;
normally it's a few seconds.

## 2. Create it

DigitalOcean → **Create → Droplets**:

- **Region:** London (LON1).
- **Image:** **Ubuntu 22.04 (LTS) x64**. Not 24.04: Judge0 1.13.1 needs the older cgroup v1
  setup, which is simplest to switch on in 22.04.
- **Size:** Basic → Regular → as above.
- **Authentication:** SSH key (add yours), not a password.
- **Monitoring:** tick it (free). Backups are optional (+20%); step 10 covers your own.
- **Hostname:** e.g. `compsoc`.

Then **Networking → Firewalls → Create firewall**: inbound TCP 22 (ideally only from your IP),
80 and 443, all outbound. Apply it to the droplet.

**Domain (strongly recommended):** point an `A` record (e.g. `compsoc.yourdomain.org`) at the
droplet's IP. Caddy then gets an HTTPS certificate by itself. Without a domain the site works
over plain `http://<ip>`, but school filters are more likely to block it.

## 3. Prepare the server

```bash
ssh root@<droplet-ip>
apt update && apt -y upgrade

# 2 GB swap: a safety net on the smaller plans
fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
echo '/swapfile none swap sw 0 0' >> /etc/fstab

# Judge0 needs cgroup v1
sed -i 's/^GRUB_CMDLINE_LINUX="\(.*\)"/GRUB_CMDLINE_LINUX="\1 systemd.unified_cgroup_hierarchy=0"/' /etc/default/grub
update-grub && reboot
```

Log back in after a minute and check that this prints **`tmpfs`** (not `cgroup2fs`):

```bash
stat -fc %T /sys/fs/cgroup/
```

## 4. Install Docker

```bash
curl -fsSL https://get.docker.com | sh
docker compose version      # should print v2.x
```

## 5. Get the code

```bash
cd /opt
git clone https://github.com/matteoc8/compsoc-challenge.git
cd compsoc-challenge
```

If the repository is private, make a GitHub fine-grained token with read access to it and use
`git clone https://<token>@github.com/matteoc8/compsoc-challenge.git` (or add a deploy key).

## 6. Settings

```bash
cp .env.example .env
openssl rand -hex 24   # run 4 times: a password for each of the four "change-me"s below
nano .env
```

In `.env`, set:

- `SITE_ADDRESS=compsoc.yourdomain.org` and `COOKIE_SECURE=true`. With no domain, leave
  `SITE_ADDRESS=:80` and `COOKIE_SECURE=false`.
- `POSTGRES_PASSWORD`, `SECRET_KEY`, `ADMIN_PASSWORD`: new random values.
- `JUDGE0_AUTH_TOKEN`: a new random value, the same one you put in `judge0.conf` next.
- `SCHOOL_EMAIL_DOMAIN`, `CONTACT_EMAIL`: already set for St Paul's.
- `SMTP_*`: optional, see *Email replies* in the README.

Then in `judge0.conf` replace all three `change-me` values: `AUTHN_TOKEN` (the same as
`JUDGE0_AUTH_TOKEN` above), `REDIS_PASSWORD` and `POSTGRES_PASSWORD` (new random values, used
only inside Judge0):

```bash
nano judge0.conf
grep -n change-me .env judge0.conf   # should print nothing
```

Leave `COUNT=2` in `judge0.conf` and `JUDGE_WORKERS=2` in `.env` as they are (see step 1). Only if you
move to the 4 GB plan for good can you raise both to 4.

## 7. Start it

```bash
docker compose -f docker-compose.yml -f docker-compose.judge0.yml up -d --build
docker compose -f docker-compose.yml -f docker-compose.judge0.yml ps     # everything "running" / "healthy"
curl -s https://compsoc.yourdomain.org/api/health   # {"ok":true,"judge":true,...} (http://localhost/... with no domain)
```

The first build takes 5–10 minutes. Judge0 can take another minute before `"judge": true`.

## 8. First login and checks

1. Open `https://compsoc.yourdomain.org/admin`. Log in as `admin` with your `ADMIN_PASSWORD`
   and choose a new password.
2. On the sample quiz press **Verify all**. This runs every reference solution and a speed test on
   Judge0. If it passes, Judge0 works.
3. From your own computer (in `backend/`, with its virtualenv), throw bad programs at the sandbox,
   then simulate 10 teams:

   ```bash
   .venv/Scripts/python scripts/sandbox_check.py --base https://compsoc.yourdomain.org --password <admin password>
   .venv/Scripts/python scripts/load_test.py --base https://compsoc.yourdomain.org --password <admin password> --teams 10
   ```

   Both print PASS or FAIL. They leave a couple of test games in the Games list, which is harmless.
4. Open the site on a school computer on the school network: the home page, `/join` and a
   projector link. Check that nothing (WebSockets especially) is blocked. If it is, ask IT to
   allow the domain.

## 9. If something's wrong

```bash
cd /opt/compsoc-challenge
C="docker compose -f docker-compose.yml -f docker-compose.judge0.yml"
$C logs --tail=100 backend
$C logs --tail=100 judge0-server judge0-workers
$C restart backend
```

- **`"judge": false` / submissions stuck:** check `stat -fc %T /sys/fs/cgroup/` says `tmpfs`
  (step 3), and that `JUDGE0_AUTH_TOKEN` in `.env` matches `AUTHN_TOKEN` in `judge0.conf`.
- **No HTTPS:** the domain's `A` record must point at the droplet, and ports 80 and 443 must be
  open, before Caddy can get a certificate (`$C logs caddy`).
- **Python version:** Judge0 CE runs **Python 3.8**, so solutions can't use 3.9+ syntax such as
  `list[int]`. `JUDGE0_PYTHON_ID=71` is right for Judge0 CE 1.13.1.
- **C# IntelliSense:** the `csharp-ls` container (Roslyn) uses about 150–300 MB, capped at
  450 MB. If RAM is tight during a big event, `$C stop csharp-ls`; the editor falls back to
  basic C# completions until `$C start csharp-ls`.
- **Compiler page says "Judge error" or rejects every run:** it needs
  `ENABLE_COMPILER_OPTIONS=true` and `ENABLE_ADDITIONAL_FILES=true` in `judge0.conf`. A droplet
  set up before the compiler existed has both set to `false`: change them, then
  `$C up -d --force-recreate judge0-server judge0-workers`. To switch the compiler off (say, for
  a big event on the small droplet), put `COMPILER_ENABLED=false` in `.env` and `$C up -d backend`.

## 10. Updating and backups

**Update to the latest code.** On your computer, commit and `git push`. Then on the droplet:

```bash
cd /opt/compsoc-challenge && bash deploy.sh
```

`deploy.sh` backs up the database to `~/backups` (it keeps the last 20), pulls, rebuilds,
and waits until `/api/health` says the site and the judge are up. It stops at the first problem
and prints how to go back. Database changes apply by themselves when the backend starts, and
submissions that were being judged are picked up again. When `judge0.conf` has changed it also
restarts Judge0, which reads that file only when it starts. The site is down for about a minute
while the containers restart, so don't deploy during an event.

**Back up the database** (quizzes, games, weekly entries and people):

```bash
docker compose exec -T postgres pg_dump -U compsoc compsoc > ~/compsoc-$(date +%F).sql
```

Do it before and after every event, and copy the file off the server
(`scp root@<ip>:~/compsoc-*.sql .`). For a nightly copy run `crontab -e` and add:

```
0 3 * * * cd /opt/compsoc-challenge && docker compose exec -T postgres pg_dump -U compsoc compsoc > /root/compsoc-nightly.sql
```

A DigitalOcean **snapshot** before an event is a quick way back for the whole machine. Snapshots
cost a little per GB per month, so delete old ones.

**Restore:** `docker compose exec -T postgres psql -U compsoc compsoc < compsoc-YYYY-MM-DD.sql`
into an empty database.

## Event day

1. **The day before:** DigitalOcean → the droplet → **Resize → CPU and RAM only → 2 GB / 2 vCPU**
   ($18). It powers off for a minute or two.
2. **Test run (before the first event, then whenever you like):** from your computer run the
   10-team load test from step 8. While it runs, watch the server in another terminal:

   ```bash
   free -m          # the "Swap: used" figure
   docker stats     # memory per container
   ```

   If it passes and swap use stays small (a few hundred MB at most), the $18 plan is fine. If it
   fails, or swap fills up, resize to **4 GB / 2 vCPU** ($24) for events instead. That takes the
   same couple of minutes, even on the day.
3. **Half an hour before:** check `/api/health` says `"judge": true`, press **Verify all** on the
   quiz, and take a backup (step 10).
4. **During:** see *Event-day runbook* in the README.
5. **Afterwards:** take another backup, then **Resize → CPU and RAM only → 2 GB / 1 vCPU** ($12).
