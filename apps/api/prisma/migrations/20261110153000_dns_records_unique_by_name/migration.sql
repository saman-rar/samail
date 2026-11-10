-- Stalwart publishes more than one DKIM record per domain (ed25519 and RSA),
-- so a DNS check row is uniquely identified by (domainId, type, name), not by
-- (domainId, type).

DROP INDEX IF EXISTS "dns_record_checks_domainId_type_key";

CREATE UNIQUE INDEX "dns_record_checks_domainId_type_name_key"
  ON "dns_record_checks"("domainId", "type", "name");
