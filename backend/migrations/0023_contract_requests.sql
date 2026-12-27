-- Preuve des actes contractuels : acceptation des CGV à la commande, résiliation,
-- rétractation. Conservée même après suppression du compte (obligation légale de preuve).
CREATE TABLE IF NOT EXISTS contract_requests (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  type TEXT NOT NULL,
  name TEXT,
  email TEXT,
  details TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
