# Hosting

The watcher needs a computer that is always on: a Raspberry Pi, an old laptop or a small Linux server. Your phone only receives the alerts.

> Finnkino's bot check currently blocks live data. See the [README](../README.md) before setting up a server.

## Install

Example for Ubuntu or Debian:

```bash
sudo apt update && sudo apt install -y git python3-venv
git clone https://github.com/Sairanyx/cinema_alert.git ~/cinema_alert
cd ~/cinema_alert
python3 -m venv .venv
.venv/bin/pip install .
```

## Add your settings

Create them with the web page on your own computer, then copy over the files you have:

```bash
scp config.yaml seatwatch.yaml user@your-server:~/cinema_alert/
```

Test on the server:

```bash
.venv/bin/cinema-alert run --dry-run -v
```

## Schedule it

Run `crontab -e` and add the lines you need:

```cron
*/10 * * * * cd ~/cinema_alert && .venv/bin/cinema-alert run >> ~/watch.log 2>&1
*/10 * * * * cd ~/cinema_alert && .venv/bin/cinema-alert-seats run >> ~/seats.log 2>&1
```

If you prefer systemd, use the units in [`deploy/`](../deploy). They cover new tickets only:

```bash
mkdir -p ~/.config/systemd/user
cp deploy/cinema-alert.* ~/.config/systemd/user/
systemctl --user enable --now cinema-alert.timer
loginctl enable-linger $USER
```

## Good to know

- Every 10 minutes is enough. Checking more often only adds load on Finnkino.
- `config.yaml` and `seatwatch.yaml` can hold secrets. Git ignores them, so keep it that way.
- GitHub Actions is a poor fit: scheduled runs can be late, and nothing is remembered between runs.
