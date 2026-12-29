# Database measurements

`EXPLAIN ANALYZE` on PostgreSQL 17 in Docker, with 300,000 incidents from 20 cameras. Times are single runs
on a laptop that was training a model at the same time, so read them as sizes, not exact figures.

| Query | Before | After | What changed |
|---|---|---|---|
| Alerts per hour, last 24 hours | 209 to 682 ms | 2.5 ms | Count first, then join to the list of hours |
| Open alerts, when all of them are old | 31 ms | 0.03 ms | Partial index sorted like the list |
| Alerts from one camera | under 0.2 ms | 0.04 ms | Index on `(stream, id)` instead of `(stream, created_at)` |
| Page 8,000 of the alert list | 17 ms with `OFFSET` | 0.03 ms | Continue from the last id seen (used from the start) |

**The slow chart was not reading too much.** It read about 13,000 rows. PostgreSQL overestimated the cost of the join
and compiled the query to machine code first (JIT). With JIT off, the same query took 2.3 ms. Counting before joining
gives a realistic estimate, so the setting can stay on for queries that need it.

**The open alerts index is partial.** It only holds alerts nobody has acknowledged, so it stays small as history grows.
Without it, PostgreSQL walked back through all 300,000 rows to find 30 old ones.
