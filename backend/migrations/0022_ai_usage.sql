-- Compteur d'appels IA par compte et par période (jour "d:AAAA-MM-JJ", mois "m:AAAA-MM"),
-- voir src/lib/quota.js.
CREATE TABLE IF NOT EXISTS ai_usage (
  user_id TEXT NOT NULL,
  period TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, period)
);
