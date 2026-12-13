-- Per-IP token bucket for the request-cost endpoints (/thanks, /activate, /deactivate), so a
-- flood of crafted requests can't drive unbounded Stripe lookups or D1 writes. One row per bucket
-- (ip+window); counts reset when the window passes and expired rows are swept opportunistically.
CREATE TABLE ratelimit (
  bucket TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  reset_at INTEGER NOT NULL
);
