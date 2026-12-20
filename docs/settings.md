# Settings

The web page writes these files for you. To write them by hand, copy [`config.example.yaml`](../config.example.yaml) to `config.yaml` and [`seatwatch.example.yaml`](../seatwatch.example.yaml) to `seatwatch.yaml`.

## Which shows

Both files use the same filters. Only `name` and `cinema` are required.

| Option | Example | Meaning |
|---|---|---|
| `name` | `"IMAX weekend"` | Shown in the alert |
| `cinema` | `"Itis"` or `1162` | Part of the name, or the id |
| `screen_contains` | `["imax"]` | The room |
| `format_contains` | `["3d"]` | The format |
| `title_contains` | `["odyssey"]` | The film |
| `weekdays` | `[fri, sat, sun]` | Leave out for any day |
| `earliest_start`, `latest_start` | `"19:00"` | Limits on the start time |
| `target_weekend` | `"this"` or `"next"` | Friday to Sunday only |
| `scan_days` | `14` | Days to look ahead, 1 to 31 |

## Which seats

Only in `seatwatch.yaml`.

| Option | Default | Meaning |
|---|---|---|
| `seats_needed` | `1` | Number of tickets |
| `together` | `true` | Seats must be side by side |
| `preferred_seats` | any seat | `rows: ["6"]`, `seats: ["6-12"]` or `areas: ["IMAX"]` |
| `only_when_sold_out` | `false` | Skip shows that still have tickets |
| `accessible` | `exclude` | Wheelchair spaces: `exclude`, `include` or `only` |

## Alerts

Add one or more under `notify:`. The example file shows the fields for each.

- **ntfy:** free, no account. Use a long, random topic.
- **Telegram:** create a bot with [@BotFather](https://t.me/botfather).
- **Email:** any SMTP server that supports STARTTLS.

## Useful commands

```bash
cinema-alert cinemas                          # cinema names and ids
cinema-alert screens "Itis"                   # screens at a cinema
cinema-alert shows "Itis" --screen IMAX       # today's shows
cinema-alert-seats shows "Itis"               # today's shows with ids
cinema-alert-seats seats 1162-7942            # seat map for one show
```

To start again and be alerted about everything, delete `~/.cinema_alert_state.json`. Cancellations use `~/.finnkino_seatwatch_state.json`.
