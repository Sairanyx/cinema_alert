# Running it 24/7 for free

Your laptop can't be the watcher if it's closed, and **a phone can't do it
either** — iOS and Android both kill background apps, so there's no way to poll
every 10 minutes reliably. Your phone is what *receives* alerts (via the ntfy
app), not what checks.

So you need something always on. Below is the free option, and the fallbacks.

---

## Oracle Cloud Always Free (recommended)

A genuinely free-forever small Linux server. Not a trial.

### 1. Make the server

1. Sign up at <https://signup.oraclecloud.com>. It asks for a card to verify
   identity but does not charge an Always Free account.
2. Create a **Compute instance**.
3. Pick an **Always Free eligible** shape (`VM.Standard.E2.1.Micro`, or an
   Ampere ARM shape).
4. Image: **Ubuntu 22.04**.
5. Save the SSH private key it offers — you can't download it again.

### 2. Connect

```bash
ssh -i /path/to/your-key.key ubuntu@YOUR_SERVER_IP
```

### 3. Install

```bash
sudo apt update && sudo apt install -y python3-pip git
git clone https://github.com/Sairanyx/finnkino_watch.git
cd finnkino_watch
pip3 install -e .
```

### 4. Configure

Easiest is to set it up locally with `finnkino-web`, then copy the files over:

```bash
# run this on your laptop, not the server
scp -i your-key.key config.yaml seatwatch.yaml ubuntu@YOUR_SERVER_IP:~/finnkino_watch/
```

Or write them on the server with `nano config.yaml`, using
`config.example.yaml` as the guide.

Check it works:

```bash
python3 -m finnkino_watch.watch run --dry-run -v
```

### 5. Run it every 10 minutes

```bash
crontab -e
```

Add:

```cron
*/10 * * * * cd ~/finnkino_watch && /usr/bin/python3 -m finnkino_watch.watch run >> ~/watch.log 2>&1
*/10 * * * * cd ~/finnkino_watch && /usr/bin/python3 -m finnkino_watch.seatwatch run >> ~/seat.log 2>&1
```

That's it. Check `~/watch.log` if you're unsure it's running.

Alternatively use the systemd units in this folder:

```bash
mkdir -p ~/.config/systemd/user
cp deploy/finnkino-watch.* ~/.config/systemd/user/
systemctl --user enable --now finnkino-watch.timer
systemctl --user list-timers          # confirm it's scheduled
loginctl enable-linger $USER          # keep running after you log out
```

---

## Other options

### Raspberry Pi / an old laptop

Simplest if you already own one — same install and cron steps as above. Only
downside is it depends on your home power and internet.

### Fly.io

Small free allowance, deploys from a config file. Needs a card on file and the
free limits have changed over time.

### GitHub Actions — not recommended

It looks perfect (free, scheduled) but **scheduled workflows are routinely
delayed 10–30 minutes and are sometimes skipped entirely** when GitHub is busy.
For catching a ticket drop, that defeats the point.

It also has no persistent disk, so the "what have I already seen" state would
vanish between runs and you'd get repeat alerts — you'd need an external
database to work around it. On a normal VM a small local file is enough.

---

## Notes

- **Your ntfy topic is a secret.** Anyone who knows it can read your alerts.
  `config.yaml` is gitignored for that reason — don't commit it.
- **Don't poll faster than a few minutes.** Every check hits Finnkino's servers.
  10 minutes is plenty to beat other people to a cancellation.
- **State lives in `~/.finnkino_watch_state.json`.** Delete it to be re-alerted
  about everything from scratch.
