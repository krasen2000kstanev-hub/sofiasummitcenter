-- Nails Restart Second Edition (11.04.2027). Separate event: first-edition orders stay untouched.
-- OR IGNORE: the rows were already added to production by hand; existing rows stay as they are.
INSERT OR IGNORE INTO events (id,slug,name,starts_at,venue,capacity,status,created_at,updated_at)
VALUES ('event-nails-restart-2','nails-restart-second-edition','Nails Restart Second Edition','2027-04-11T09:00:00+03:00','Sofia Summit Center',100,'active',datetime('now'),datetime('now'));
-- dsk_url: links for 1, 2 and 3 people, space-separated.
INSERT OR IGNORE INTO ticket_types (id,event_id,ticket_key,name,price_cents,currency,dsk_url,active) VALUES
('ticket-nr2-basic','event-nails-restart-2','basic','Основен билет',9000,'EUR','https://epg.dskbank.bg/sc/rZEOqvRxHZZGmNmX https://epg.dskbank.bg/sc/TpZBEsGCQbGSdaKC https://epg.dskbank.bg/sc/QmJyebJMgosIhPBQ',1),
('ticket-nr2-module','event-nails-restart-2','module','Един модул',2000,'EUR','https://epg.dskbank.bg/sc/WrgjEBrgFrpFNxyc https://epg.dskbank.bg/sc/iNzyzFqdnXgBLMsi https://epg.dskbank.bg/sc/aLXDEkrtYAOVLqFE',1),
('ticket-nr2-full','event-nails-restart-2','full','Пълен пакет',12000,'EUR','https://epg.dskbank.bg/sc/dXQtokbOTffuQfnI https://epg.dskbank.bg/sc/bNqpENrwmWXRBiZH https://epg.dskbank.bg/sc/PUIigJZOhekWBbAd',1);
