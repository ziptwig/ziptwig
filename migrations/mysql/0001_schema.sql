CREATE TABLE IF NOT EXISTS domains (
  domain VARCHAR(259) PRIMARY KEY,
  base_url_redirect LONGTEXT,
  regular_404_redirect LONGTEXT,
  invalid_short_url_redirect LONGTEXT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
--> statement-breakpoint
INSERT INTO domains (domain) VALUES ('') ON DUPLICATE KEY UPDATE domain = domain;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ziptwig_domain_ids (
  id INT AUTO_INCREMENT PRIMARY KEY,
  authority VARCHAR(259) UNIQUE NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS register_domain_id AFTER INSERT ON domains FOR EACH ROW
BEGIN
  IF NEW.domain <> '' THEN
    INSERT INTO ziptwig_domain_ids (authority) VALUES (NEW.domain) ON DUPLICATE KEY UPDATE authority = authority;
  END IF;
END;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ziptwig_api_keys (
  ordinal BIGINT AUTO_INCREMENT PRIMARY KEY,
  name LONGTEXT NOT NULL,
  name_digest BINARY(32) GENERATED ALWAYS AS (UNHEX(SHA2(name, 256))) STORED UNIQUE,
  key_hash CHAR(64) UNIQUE,
  expires_at BIGINT,
  enabled INT NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  author_only INT NOT NULL DEFAULT 0 CHECK (author_only IN (0, 1)),
  domain VARCHAR(259),
  no_orphan_visits INT NOT NULL DEFAULT 0 CHECK (no_orphan_visits IN (0, 1)),
  key_id CHAR(36) NOT NULL UNIQUE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS tags (
  name LONGTEXT NOT NULL,
  name_digest BINARY(32) GENERATED ALWAYS AS (UNHEX(SHA2(name, 256))) STORED UNIQUE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS links (
  id INT AUTO_INCREMENT PRIMARY KEY,
  domain VARCHAR(259) NOT NULL DEFAULT '',
  code LONGTEXT NOT NULL,
  code_digest BINARY(32) GENERATED ALWAYS AS (UNHEX(SHA2(code, 256))) STORED,
  long_url LONGTEXT NOT NULL,
  created_at VARCHAR(40) NOT NULL,
  tags LONGTEXT NOT NULL DEFAULT ('[]') CHECK (JSON_TYPE(tags) = 'ARRAY'),
  valid_since VARCHAR(40),
  valid_until VARCHAR(40),
  max_visits BIGINT,
  title LONGTEXT,
  crawlable INT NOT NULL DEFAULT 0,
  forward_query INT NOT NULL DEFAULT 1,
  total BIGINT NOT NULL DEFAULT 0,
  bots BIGINT NOT NULL DEFAULT 0,
  rules LONGTEXT NOT NULL DEFAULT ('[]') CHECK (JSON_TYPE(rules) = 'ARRAY'),
  api_key_name LONGTEXT,
  managed_api_key_id CHAR(36),
  import_source VARCHAR(64),
  import_code LONGTEXT,
  import_digest BINARY(32) GENERATED ALWAYS AS (UNHEX(SHA2(import_code, 256))) STORED,
  UNIQUE KEY links_domain_code (domain, code_digest),
  UNIQUE KEY links_import_identity (import_source, import_digest, domain),
  INDEX links_created (created_at, id),
  INDEX links_target (long_url(191)),
  FOREIGN KEY (managed_api_key_id) REFERENCES ziptwig_api_keys(key_id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS register_link AFTER INSERT ON links FOR EACH ROW
BEGIN
  INSERT INTO domains (domain) VALUES (NEW.domain) ON DUPLICATE KEY UPDATE domain = domain;
  INSERT INTO tags (name)
    SELECT j.value FROM JSON_TABLE(NEW.tags, '$[*]' COLUMNS(value LONGTEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin PATH '$')) AS j
    ON DUPLICATE KEY UPDATE name = name;
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS register_tags AFTER UPDATE ON links FOR EACH ROW
BEGIN
  IF NEW.tags <> OLD.tags THEN
    INSERT INTO tags (name)
      SELECT j.value FROM JSON_TABLE(NEW.tags, '$[*]' COLUMNS(value LONGTEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin PATH '$')) AS j
      ON DUPLICATE KEY UPDATE name = name;
  END IF;
END;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS visits (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  link_id INT,
  domain LONGTEXT NOT NULL,
  type VARCHAR(32),
  visited_at VARCHAR(40) NOT NULL,
  referer LONGTEXT NOT NULL,
  user_agent LONGTEXT NOT NULL,
  location LONGTEXT NOT NULL,
  potential_bot INT NOT NULL CHECK (potential_bot IN (0,1)),
  visited_url LONGTEXT NOT NULL,
  redirect_url LONGTEXT,
  remote_addr LONGTEXT,
  import_token CHAR(36),
  CHECK ((link_id IS NULL) = (type IS NOT NULL)),
  FOREIGN KEY (link_id) REFERENCES links(id) ON DELETE CASCADE,
  INDEX visits_link (link_id, visited_at, id),
  INDEX visits_domain (domain(259), visited_at, id),
  INDEX visits_date (visited_at, id),
  INDEX visits_checkpoint (link_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS count_visit AFTER INSERT ON visits FOR EACH ROW
BEGIN
  IF NEW.link_id IS NOT NULL THEN
    UPDATE links SET total = total + 1, bots = bots + NEW.potential_bot WHERE id = NEW.link_id;
  END IF;
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS uncount_visit AFTER DELETE ON visits FOR EACH ROW
BEGIN
  IF OLD.link_id IS NOT NULL THEN
    UPDATE links SET total = total - 1, bots = bots - OLD.potential_bot WHERE id = OLD.link_id;
  END IF;
END;
