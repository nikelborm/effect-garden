# opencode-activity-grid

Live hourly heatmap of my OpenCode messages over the last 14 days in
Europe/Moscow time.

Rows are the 14 Moscow calendar days ending today (oldest on top), columns
are hours `00`–`23`. Gray means no messages of mine were sent in that hour,
and cells get progressively greener with more activity. The single switch
on the left chooses what "activity" means:

1. off — message count in each hour (default)
2. on — typed character count in each hour

Only messages sent by me count: `user` entries of the local OpenCode
database (`~/.local/share/opencode/opencode.db`, override with
`OPENCODE_DB_PATH`). A session contributes on the days its messages were
appended to, however long ago the session itself was created. Hovering a
cell shows both numbers for that hour.

The page is dynamic (`force-dynamic`, no client-router caching), so every
visit re-reads the database and even the message that opened the current
chat is already counted.

Run it with:

```sh
bun install
bun run dev
```
