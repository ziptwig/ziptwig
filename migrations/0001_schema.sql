CREATE TABLE domains (
  domain TEXT PRIMARY KEY NOT NULL,
  base_url_redirect TEXT,
  regular_404_redirect TEXT,
  invalid_short_url_redirect TEXT
) STRICT;
--> statement-breakpoint
INSERT INTO domains (domain) VALUES ('');
--> statement-breakpoint
CREATE TABLE ziptwig_domain_ids (
  id INTEGER PRIMARY KEY,
  authority TEXT UNIQUE NOT NULL
) STRICT;
--> statement-breakpoint
CREATE TRIGGER register_domain_id AFTER INSERT ON domains WHEN NEW.domain <> '' BEGIN
  INSERT INTO ziptwig_domain_ids (authority) VALUES (NEW.domain) ON CONFLICT DO NOTHING;
END;
--> statement-breakpoint

CREATE TABLE ziptwig_api_keys (
  name TEXT NOT NULL PRIMARY KEY,
  key_hash TEXT UNIQUE,
  expires_at BIGINT,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  author_only INTEGER NOT NULL DEFAULT 0 CHECK (author_only IN (0, 1)),
  domain TEXT,
  no_orphan_visits INTEGER NOT NULL DEFAULT 0 CHECK (no_orphan_visits IN (0, 1)),
  ordinal BIGINT NOT NULL,
  key_id TEXT
);
--> statement-breakpoint
CREATE UNIQUE INDEX ziptwig_api_key_id ON ziptwig_api_keys(key_id);
--> statement-breakpoint

CREATE TABLE tags (name TEXT PRIMARY KEY NOT NULL) STRICT;
--> statement-breakpoint
CREATE TABLE links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  domain TEXT NOT NULL DEFAULT '',
  code TEXT NOT NULL,
  long_url TEXT NOT NULL,
  created_at TEXT NOT NULL,
  tags TEXT NOT NULL DEFAULT '[]' CHECK (json_type(tags) = 'array'),
  valid_since TEXT,
  valid_until TEXT,
  max_visits INTEGER,
  title TEXT,
  crawlable INTEGER NOT NULL DEFAULT 0,
  forward_query INTEGER NOT NULL DEFAULT 1,
  total INTEGER NOT NULL DEFAULT 0,
  bots INTEGER NOT NULL DEFAULT 0,
  rules TEXT NOT NULL DEFAULT '[]' CHECK (json_type(rules) = 'array'),
  api_key_name TEXT,
  managed_api_key_id TEXT REFERENCES ziptwig_api_keys(key_id) ON DELETE SET NULL,
  import_source TEXT,
  import_code TEXT,
  UNIQUE (domain, code)
) STRICT;
--> statement-breakpoint
CREATE INDEX links_created ON links(created_at, id);
--> statement-breakpoint
CREATE INDEX links_target ON links(long_url);
--> statement-breakpoint
CREATE INDEX links_managed_api_key_id ON links(managed_api_key_id);
--> statement-breakpoint
CREATE UNIQUE INDEX links_import_identity ON links(import_source, import_code, domain)
WHERE import_source IS NOT NULL;
--> statement-breakpoint

-- A tag remains visible after its last link is removed, until explicitly deleted.
CREATE TRIGGER register_link AFTER INSERT ON links BEGIN
  INSERT OR IGNORE INTO domains (domain) VALUES (NEW.domain);
  INSERT OR IGNORE INTO tags (name) SELECT value FROM json_each(NEW.tags);
END;
--> statement-breakpoint
CREATE TRIGGER register_tags AFTER UPDATE OF tags ON links BEGIN
  INSERT OR IGNORE INTO tags (name) SELECT value FROM json_each(NEW.tags);
END;
--> statement-breakpoint

CREATE TABLE visits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  link_id INTEGER REFERENCES links(id) ON DELETE CASCADE,
  domain TEXT NOT NULL,
  type TEXT,
  visited_at TEXT NOT NULL,
  referer TEXT NOT NULL,
  user_agent TEXT NOT NULL,
  location TEXT NOT NULL,
  potential_bot INTEGER NOT NULL CHECK (potential_bot IN (0, 1)),
  visited_url TEXT NOT NULL,
  redirect_url TEXT,
  remote_addr TEXT,
  import_token TEXT,
  CHECK ((link_id IS NULL) = (type IS NOT NULL))
) STRICT;
--> statement-breakpoint
CREATE INDEX visits_link ON visits(link_id, visited_at, id);
--> statement-breakpoint
CREATE INDEX visits_domain ON visits(domain, visited_at, id);
--> statement-breakpoint
CREATE INDEX visits_date ON visits(visited_at, id);
--> statement-breakpoint
CREATE INDEX visits_import_checkpoint ON visits(link_id, id DESC) WHERE import_token IS NOT NULL;
--> statement-breakpoint
CREATE INDEX visits_orphan_checkpoint ON visits(id DESC) WHERE link_id IS NULL;
--> statement-breakpoint

-- Limits and reports read the same counters; update them in the visit's transaction.
CREATE TRIGGER count_visit AFTER INSERT ON visits WHEN NEW.link_id IS NOT NULL BEGIN
  UPDATE links SET total = total + 1, bots = bots + NEW.potential_bot WHERE id = NEW.link_id;
END;
--> statement-breakpoint
CREATE TRIGGER uncount_visit AFTER DELETE ON visits WHEN OLD.link_id IS NOT NULL BEGIN
  UPDATE links SET total = total - 1, bots = bots - OLD.potential_bot WHERE id = OLD.link_id;
END;
