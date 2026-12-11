# web-static/ — the live site

https://aiguys.tech/pitch-coach/ — what to send someone who isn't technical. Visitors
need no API key and no account: the key sits on the server, and daily limits keep the bill
small. The counts live in memory, so each restart or deploy resets them; a spend limit on
the Anthropic account is the real ceiling.

## What runs where

| Piece | File here | On the server |
|---|---|---|
| Page (Cold read, Coach, Goals tabs) | `index.html` | `/var/www/aiguys/pitch-coach/index.html` |
| Deck reviews | `critique-server.js` | pm2 `pitch-coach`, 127.0.0.1:3200 |
| Coach chat | `coach-server.js` | pm2 `pitch-coach-coach`, 127.0.0.1:3201 |
| Daily limits | `rate-limit.js`; numbers in `ecosystem.config.js` | in memory: a restart resets the counts |
| Program list | `ecosystem.config.js` | `/root/pitch-coach/ecosystem.config.js` |
| Web routes | `nginx-pitch-coach.conf` (a record) | `/etc/nginx/sites-enabled/aiguys` |
| Editor knowledge | `../editor/` | `/root/pitch-coach/editor/` |
| Coach lessons (read-only at run time) | `wiki/` | `/root/pitch-coach/wiki/` |
| API key | never in the repo | `/root/pitch-coach/.secrets/anthropic_key` |

The `*.php` files are an older PHP version of the two servers, for a host without Node.
The live box runs the Node servers. History of the first deploy: the handoff note in the
repo root. Server address and SSH key path: `server.env`.

## Deploy

`./deploy-pitch-coach.sh` copies the servers, editor, wiki and page, starts or reloads both
servers, and ends with `./check-live.sh`. The nginx routes and the key are set by hand on
the server: change `nginx-pitch-coach.conf` here in the same change, and run `nginx -t`
before reloading nginx.

## Check

- `./check-live.sh` — free: the page and both servers answer, blank input is refused,
  and the key works with the configured model (Anthropic's free token-counting call).
- `node --test rate-limit.test.js` — the limits, against a fake model (no spend).
- A real review costs money on the key; run one by hand after a change to the prompt.

## After editing editor/ (or wiki/)

Copies run elsewhere and go stale until refreshed:

1. The live site: run `./deploy-pitch-coach.sh` (copies `../editor/` and `wiki/`).
2. The maintainer's one-file reviewer page, if you have it: rebuild it with its
   `build.py`, then republish its link.

To test a prompt change from a terminal, use `claude -p --bare`, so your own CLAUDE.md
rules stay out of the review.
