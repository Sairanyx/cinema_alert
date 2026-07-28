# Finnkino API notes (verified 2026-07-28)

How the current Finnkino backend works, and how we found it. Written so future-you
(or anyone else) can re-derive this when Finnkino changes something.

## TL;DR

- The **old XML API is dead**. `https://www.finnkino.fi/xml/*` returns `404`.
  Every project on GitHub using it is broken.
- The **new API** is Vista "ocapi":
  `https://digital-api.finnkino.fi/WSVistaWebClient/ocapi/v1`
- It requires a **JWT**, but that token is published in the homepage HTML, so no
  login is needed.
- **Seat-level availability IS exposed as JSON.** No browser scraping required.

## Getting a token

The homepage embeds the token its own frontend uses:

```bash
curl -s https://www.finnkino.fi/ | grep -o '"authToken":"[^"]*"'
```

Extract with `re.search(r'"authToken":"([^"]+)"', html)`. Also present:
`"apiUrl":"https://digital-api.finnkino.fi/WSVistaWebClient"`.

Send it as `Authorization: Bearer <token>`. Without it: `401 "No global
authentication JWT supplied"`. Tokens expire, so re-fetch on any `401`.

## Endpoints that work

Base = `.../WSVistaWebClient/ocapi/v1`

| Purpose | Path |
|---|---|
| All cinemas | `/sites` |
| One cinema | `/sites/{siteId}` |
| All films | `/films` |
| Showtimes for a date | `/showtimes/by-business-date/{YYYY-MM-DD}?siteIds={id}` |
| Seat availability | `/showtimes/{showtimeId}/seat-availability` |
| Seat layout (labels) | `/showtimes/{showtimeId}/seat-layout` |

Gotcha: the query param is **`siteIds`** (plural). Using `siteId` returns
`400 "siteIds field cannot be empty."`

Note: `/cinemas`, `/screens`, `/attributes` do **not** exist as standalone paths —
Vista calls a cinema a "site". You don't need them: the `by-business-date`
response includes a `relatedData` block with `screens`, `attributes`, `films`,
`genres`, `censorRatings` and more, all keyed by the ids used in each showtime.
Resolve names from there in a single request.

## Screens and formats (how to select IMAX)

`relatedData.screens` maps `screenId` -> screen name. Itis (1162):

```
1162-1 IMAX      1162-3 LUXE 3    1162-5 Sali 5    1162-7 Sali 7    1162-9 Sali 9
1162-2 Sali 2    1162-4 LUXE 4    1162-6 Sali 6    1162-8 Sali 8
```

`relatedData.attributes` maps the showtime's `attributeIds` -> format/language
tags. Relevant ones: `0000000008` = IMAX, `0000000011` = LUXE, `0000000001` = 2D,
`0000000057` = English audio, `0000000065` = Finnish subtitles.

So there are two independent ways to filter by format, and both are worth
supporting:
- by **screen name** (`screenId` -> "IMAX") — the physical room
- by **attribute** (`0000000008` -> "IMAX") — how the show is presented

**Naming trap:** at Itis, "Odyssey" is a *film* (`The Odyssey`), not a screen.
The premium screen is literally named `IMAX`. Matching an auditorium on
"odyssey" would never hit.

## Cinema site IDs

```
1004 Promenadi Pori        1103 Maxim Helsinki       1151 Sello Espoo
1094 Cine Atlas Tampere    1107 Plaza Oulu           1155 Strand Lappeenranta
1095 Fantasia Jyvaskyla    1108 Plevna Tampere       1157 Omena Espoo
1100 Kinopalatsi Helsinki  1111 Tennispalatsi Hki    1162 Itis Helsinki
1101 Kinopalatsi Turku     1140 Flamingo Vantaa      1166 LUXE Mylly Raisio
1102 Kuvapalatsi Lahti     1150 Scala Kuopio
```

## Data shapes

**Showtime** (from `by-business-date`):

```json
{
  "id": "1162-9490",
  "schedule": { "businessDate": "2026-08-01",
                "startsAt": "2026-08-01T12:30:00+03:00" },
  "isSoldOut": false,
  "seatLayoutId": "1162-3-7",
  "filmId": "HO00000334",
  "siteId": "1162",
  "screenId": "1162-3",
  "isAllocatedSeating": true
}
```

**Seat availability** — flat list, `status` is `Available` | `Sold`:

```json
{"seatAvailabilities":[{"seatId":"1_1_2","status":"Available"}, ...]}
```

**Seat layout** — gives human labels. Join to availability on `seat.id == seatId`:

```json
{"seatLayout":{"areas":[{"name":{"text":"LUXE"},"rows":[
  {"label":"6","seats":[{"id":"1_1_2","label":"12","rowLabel":"6"}]}]}]}}
```

Rows with `"label": null` are aisles/spacers — skip them.

## Verified behaviour: the booking window

Showtime counts at Itis (site 1162) on 2026-07-28:

```
2026-07-31 -> 33     2026-08-04 -> 28
2026-08-01 -> 33     2026-08-05 -> 28
2026-08-02 -> 30     2026-08-06 -> 28   <- last on-sale date
2026-08-03 -> 28     2026-08-07 ->  0   <- not yet released
```

This is the signal the watcher polls for: when `2026-08-07` flips from 0 to ~28,
the weekend has gone on sale.

## How this was reverse-engineered

1. `curl -o /dev/null -w "%{http_code}"` on the old endpoints -> `404` (dead,
   not blocked: the site root returns `200`).
2. Downloaded the homepage, grepped for `<script src=...>` to find the JS bundle.
3. Grepped the bundle for concepts: `grep -oiE '[a-z0-9/_.-]*seat[a-z0-9/_.-]*'`
   revealed `/seat-availability` and `/seat-layout`.
4. Called an endpoint bare -> `401` with a message naming the missing JWT.
5. Grepped the homepage HTML for `authToken` -> found the token inline.
6. Re-called with `Authorization: Bearer` -> `200`.

Status codes are the map: `404` gone, `401` needs auth, `400` bad params (read
`detail`, it names the offending field), `200` correct.
