<p align="center"><img src="docs/img/banner.png" alt="cinema-alert: know when the seats you want open up"></p>

<p align="center"><img src="cinema_alert/static/img/collage.png" width="240" alt="CinemaAlert emblem"></p>

<p align="center"><b>The good cinema seats go fast. Let CinemaAlert keep watch.</b><br>
Get a phone alert when Finnkino tickets go on sale or seats free up. A personal project, not affiliated with Finnkino.</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-c8102e?labelColor=17161c" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/python-3.9%2B-c8102e?labelColor=17161c&logo=python&logoColor=f2efe9" alt="Python 3.9+">
  <img src="https://img.shields.io/badge/alerts-ntfy%20%C2%B7%20Telegram%20%C2%B7%20email-c8102e?labelColor=17161c" alt="Alerts by ntfy, Telegram or email">
</p>

> [!WARNING]
> **The real Finnkino connection is not working now (December 2026).** Finnkino has changed its website and now blocks automated requests, so the app cannot load real cinemas or shows. It worked when it was built in summer 2026. You can still try the setup page in **demo mode**, with sample data.

## The problem

Finnkino opens bookings about a week ahead. Look too early and the show isn't there. Look too late and the best seats are gone. Sold-out shows do get cancellations, but only if you happen to be refreshing the page.

## What it does

| Alert | You get a message when |
|---|---|
| **New tickets** | a show that matches your cinema, screens, film, dates and times goes on sale |
| **Cancellations** | seats you want free up, including two or more side by side |

- **Two separate alerts.** Set up one or both. Each is saved on its own and can be turned off without touching the other.
- **Pick your days.** Repeat on weekdays, or tap exact dates on a calendar. One click picks all weekends or every day with showings.
- **Pick your seats.** Choose the seats you'd accept on a map of the real room. Use quick picks like the middle block, drag across seats, and choose different seats for each screen.
- **Alerts on your phone** through [ntfy](https://ntfy.sh), Telegram or email, with a button to send a test first.

It only tells you. You book the seats yourself.

## Try the demo

With [uv](https://docs.astral.sh/uv/getting-started/installation/) and Git installed:

```bash
uvx --from "cinema-alert[web] @ git+https://github.com/Sairanyx/cinema_alert" cinema-alert-web --demo
```

Open <http://localhost:8765>. The cinemas, films and seats are invented, nothing is saved and Finnkino is never contacted.

| Choose the alert | Pick the dates | Pick the seats |
|---|---|---|
| ![Setup page with new tickets and cancellations, a cinema and its screens](docs/img/setup.png) | ![Calendar with all weekends selected](docs/img/dates.png) | ![Seat map with the middle block selected](docs/img/seats.png) |

<sub>Screenshots use sample data in dark mode. The page follows your system's light or dark setting.</sub>

Without `--demo`, the app uses real data and writes your settings to the folder you ran it in. That needs the Finnkino connection, so it does not work at the moment.

## How it works

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#17161c','primaryTextColor':'#f2efe9','primaryBorderColor':'#ff3b47','lineColor':'#c8102e','edgeLabelBackground':'#17161c','tertiaryTextColor':'#f2efe9'}}}%%
flowchart LR
  UI["Web page<br/>pick film and seats"] --> C["Settings<br/>on your computer"]
  C --> W["Watcher<br/>every 10 minutes"]
  F["Finnkino<br/>shows and seats"] --> W
  W --> N{"Anything new?"}
  N -- yes --> P["Alert on<br/>your phone"]
  N -- no --> W

  classDef dark fill:#17161c,stroke:#ff3b47,color:#f2efe9
  classDef red fill:#c8102e,stroke:#c8102e,color:#ffffff
  class UI,C,W,F,N dark
  class P red
```

Each check is compared with the last one, so you hear about a show once. The first cancellation check stays quiet, because it only records which seats are already free.

## Run it every 10 minutes

> This part needs the real Finnkino connection, so it does not work at the moment.

The web page saves your settings. A separate command does the checking.

1. Install the commands:

   ```bash
   uv tool install "cinema-alert[web] @ git+https://github.com/Sairanyx/cinema_alert"
   ```

2. Install the free [ntfy](https://ntfy.sh) app and subscribe to the topic you chose on the web page.

3. From your settings folder, see what would match without sending anything:

   ```bash
   cinema-alert run --dry-run -v          # new tickets
   cinema-alert-seats run --dry-run -v    # cancellations
   ```

4. On Linux or macOS, schedule the ones you use with `crontab -e`:

   ```cron
   */10 * * * * cd /path/to/settings && ~/.local/bin/cinema-alert run
   */10 * * * * cd /path/to/settings && ~/.local/bin/cinema-alert-seats run
   ```

The computer has to be on. To run it on a small server, see [hosting](docs/hosting.md).

## Is it safe?

- **No account.** It never logs in, books or pays.
- **Private by default.** The web page is only open to your own computer, and settings stay in local files.
- **Keep your ntfy topic secret.** Anyone who knows it can read your alerts.
- **On shared wifi, skip `--host 0.0.0.0`.** It lets your phone open the page, but there is no password.

## More

- [Settings](docs/settings.md): every option, with examples
- [Hosting](docs/hosting.md): keep it running on a server
- [API notes](docs/api.md): how the Finnkino data works

**Known limits:** Finnkino's API is undocumented and can change. A failed alert is not sent again.

## License and disclaimer

The code is free to use under the [MIT License](LICENSE).

**This project is not affiliated with, endorsed by or connected to Finnkino.** It is an independent hobby project. "Finnkino" is a trademark of its owner and is used here only to say which cinemas the app was made for.

---

Part of my portfolio. More projects and my studies: [journey-to-ai-robotics](https://github.com/Sairanyx/journey-to-ai-robotics)
