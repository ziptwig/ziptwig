CREATE TABLE domains (
  domain text PRIMARY KEY,
  base_url_redirect text,
  regular_404_redirect text,
  invalid_short_url_redirect text
);
--> statement-breakpoint
INSERT INTO domains (domain) VALUES ('');
--> statement-breakpoint
CREATE TABLE ziptwig_domain_ids (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  authority text UNIQUE NOT NULL
);
--> statement-breakpoint
CREATE FUNCTION register_domain_id() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO ziptwig_domain_ids (authority) VALUES (NEW.domain) ON CONFLICT DO NOTHING;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER register_domain_id AFTER INSERT ON domains FOR EACH ROW
WHEN (NEW.domain <> '') EXECUTE FUNCTION register_domain_id();
--> statement-breakpoint

CREATE TABLE ziptwig_api_keys (
  name text PRIMARY KEY,
  key_hash text UNIQUE,
  expires_at bigint,
  enabled integer NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  author_only integer NOT NULL DEFAULT 0 CHECK (author_only IN (0, 1)),
  domain text,
  no_orphan_visits integer NOT NULL DEFAULT 0 CHECK (no_orphan_visits IN (0, 1)),
  ordinal bigint NOT NULL,
  key_id text
);
--> statement-breakpoint
CREATE UNIQUE INDEX ziptwig_api_key_id ON ziptwig_api_keys(key_id);
--> statement-breakpoint

CREATE TABLE tags (name text COLLATE "C" PRIMARY KEY);
--> statement-breakpoint
CREATE TABLE links (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  domain text NOT NULL DEFAULT '',
  code text COLLATE "C" NOT NULL,
  long_url text NOT NULL,
  created_at text NOT NULL,
  tags text NOT NULL DEFAULT '[]' CHECK (json_typeof(tags::json) = 'array'),
  valid_since text,
  valid_until text,
  max_visits integer,
  title text,
  crawlable integer NOT NULL DEFAULT 0,
  forward_query integer NOT NULL DEFAULT 1,
  total integer NOT NULL DEFAULT 0,
  bots integer NOT NULL DEFAULT 0,
  rules text NOT NULL DEFAULT '[]' CHECK (json_typeof(rules::json) = 'array'),
  api_key_name text,
  managed_api_key_id text REFERENCES ziptwig_api_keys(key_id) ON DELETE SET NULL,
  import_source text,
  import_code text,
  UNIQUE (domain, code)
);
--> statement-breakpoint
CREATE INDEX links_created ON links(created_at, id);
--> statement-breakpoint
CREATE INDEX links_target ON links USING hash(long_url);
--> statement-breakpoint
CREATE INDEX links_managed_api_key_id ON links(managed_api_key_id);
--> statement-breakpoint
CREATE UNIQUE INDEX links_import_identity ON links(import_source, import_code, domain)
WHERE import_source IS NOT NULL;
--> statement-breakpoint

CREATE FUNCTION register_link() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO domains (domain) VALUES (NEW.domain) ON CONFLICT DO NOTHING;
  END IF;
  INSERT INTO tags (name) SELECT value FROM json_array_elements_text(NEW.tags::json)
    ORDER BY value ON CONFLICT DO NOTHING;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER register_link AFTER INSERT OR UPDATE OF tags ON links
  FOR EACH ROW EXECUTE FUNCTION register_link();
--> statement-breakpoint

CREATE TABLE visits (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  link_id integer REFERENCES links(id) ON DELETE CASCADE,
  domain text NOT NULL,
  type text,
  visited_at text NOT NULL,
  referer text NOT NULL,
  user_agent text NOT NULL,
  location text NOT NULL,
  potential_bot integer NOT NULL CHECK (potential_bot IN (0,1)),
  visited_url text NOT NULL,
  redirect_url text,
  remote_addr text,
  import_token text,
  CHECK ((link_id IS NULL) = (type IS NOT NULL))
);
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

CREATE FUNCTION count_visits() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE links SET total = total + 1, bots = bots + NEW.potential_bot WHERE id = NEW.link_id;
  ELSE
    UPDATE links SET total = total - 1, bots = bots - OLD.potential_bot WHERE id = OLD.link_id;
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER count_visit AFTER INSERT ON visits
  FOR EACH ROW WHEN (NEW.link_id IS NOT NULL) EXECUTE FUNCTION count_visits();
--> statement-breakpoint
CREATE TRIGGER uncount_visit AFTER DELETE ON visits
  FOR EACH ROW WHEN (OLD.link_id IS NOT NULL) EXECUTE FUNCTION count_visits();
