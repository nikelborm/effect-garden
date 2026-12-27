# opencode-activity-grid

Live hourly heatmap of my OpenCode messages over the last 56 days in
Europe/Moscow time.

On portrait screens rows are the 56 Moscow calendar days ending today
(today on top, oldest at the bottom) and columns are hours `00`–`23`; on
horizontally stretched screens the grid transposes, so hours become rows
and days become columns (today on the left). Gray means no messages of
mine were sent in that hour, and cells get progressively greener with
more activity. The switches (on the left in the initial layout, at the
top center in the transposed one) choose what "activity" means — off:
message count in each hour (default), on: typed character count in each
hour — and whether to flip the layout your screen shape picks.

Only messages sent by me count: `user` entries of the local OpenCode
database (`~/.local/share/opencode/opencode.db`, override with
`OPENCODE_DB_PATH`). A session contributes on the days its messages were
appended to, however long ago the session itself was created. Hovering a
cell shows both numbers for that hour.

The page is dynamic (`force-dynamic`), so every visit re-reads the
database and even the message that opened the current chat is already
counted.

Run it with:

```sh
bun install
bun run dev
```
