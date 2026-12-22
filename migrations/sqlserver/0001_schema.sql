CREATE TABLE dbo.domains (
  domain nvarchar(259) COLLATE Latin1_General_100_BIN2 PRIMARY KEY,
  base_url_redirect nvarchar(max),
  regular_404_redirect nvarchar(max),
  invalid_short_url_redirect nvarchar(max)
);
INSERT INTO dbo.domains (domain) VALUES (N'');
CREATE TABLE dbo.ziptwig_domain_ids (
  id int IDENTITY PRIMARY KEY,
  authority nvarchar(259) COLLATE Latin1_General_100_BIN2 NOT NULL UNIQUE
);
--> statement-breakpoint
CREATE TRIGGER dbo.register_domain_id ON dbo.domains AFTER INSERT AS
BEGIN
  SET NOCOUNT ON;
  INSERT INTO dbo.ziptwig_domain_ids (authority)
    SELECT domain FROM inserted AS i WHERE domain <> N'' AND NOT EXISTS (
      SELECT 1 FROM dbo.ziptwig_domain_ids WITH (UPDLOCK, HOLDLOCK) WHERE authority = i.domain
    );
END;
--> statement-breakpoint
CREATE TABLE dbo.ziptwig_api_keys (
  key_id nvarchar(36) COLLATE Latin1_General_100_BIN2 PRIMARY KEY,
  name nvarchar(max) COLLATE Latin1_General_100_BIN2 NOT NULL,
  name_digest AS CONVERT(binary(32), HASHBYTES('SHA2_256', name)) PERSISTED UNIQUE,
  key_hash nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL UNIQUE,
  expires_at bigint,
  enabled int NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
  author_only int NOT NULL DEFAULT 0 CHECK (author_only IN (0,1)),
  domain nvarchar(259) COLLATE Latin1_General_100_BIN2,
  no_orphan_visits int NOT NULL DEFAULT 0 CHECK (no_orphan_visits IN (0,1)),
  ordinal bigint NOT NULL
);
CREATE TABLE dbo.tags (
  name nvarchar(max) COLLATE Latin1_General_100_BIN2 NOT NULL,
  name_digest AS CONVERT(binary(32), HASHBYTES('SHA2_256', name)) PERSISTED UNIQUE
);
CREATE TABLE dbo.links (
  id int IDENTITY PRIMARY KEY,
  domain nvarchar(259) COLLATE Latin1_General_100_BIN2 NOT NULL DEFAULT N'',
  code nvarchar(max) COLLATE Latin1_General_100_BIN2 NOT NULL,
  code_digest AS CONVERT(binary(32), HASHBYTES('SHA2_256', code)) PERSISTED,
  long_url nvarchar(max) COLLATE Latin1_General_100_BIN2 NOT NULL,
  created_at nvarchar(32) NOT NULL,
  tags nvarchar(max) COLLATE Latin1_General_100_BIN2 NOT NULL DEFAULT N'[]' CHECK (ISJSON(tags, ARRAY) = 1),
  valid_since nvarchar(32),
  valid_until nvarchar(32),
  max_visits int,
  title nvarchar(max) COLLATE Latin1_General_100_BIN2,
  crawlable int NOT NULL DEFAULT 0,
  forward_query int NOT NULL DEFAULT 1,
  total int NOT NULL DEFAULT 0,
  bots int NOT NULL DEFAULT 0,
  rules nvarchar(max) NOT NULL DEFAULT N'[]' CHECK (ISJSON(rules, ARRAY) = 1),
  api_key_name nvarchar(max) COLLATE Latin1_General_100_BIN2,
  managed_api_key_id nvarchar(36) COLLATE Latin1_General_100_BIN2 REFERENCES dbo.ziptwig_api_keys(key_id) ON DELETE SET NULL,
  import_source nvarchar(64) COLLATE Latin1_General_100_BIN2,
  import_code nvarchar(max) COLLATE Latin1_General_100_BIN2,
  import_digest AS CONVERT(binary(32), HASHBYTES('SHA2_256', import_code)) PERSISTED,
  UNIQUE (domain, code_digest)
);
CREATE INDEX links_created ON dbo.links(created_at, id);
CREATE INDEX links_managed_api_key_id ON dbo.links(managed_api_key_id);
CREATE UNIQUE INDEX links_import_identity ON dbo.links(import_source, import_digest, domain)
  WHERE import_source IS NOT NULL;
--> statement-breakpoint
CREATE TRIGGER dbo.register_link ON dbo.links AFTER INSERT, UPDATE AS
BEGIN
  IF ROWCOUNT_BIG() = 0 RETURN;
  SET NOCOUNT ON;
  IF UPDATE(domain)
    INSERT INTO dbo.domains (domain)
      SELECT DISTINCT i.domain FROM inserted AS i WHERE NOT EXISTS (
        SELECT 1 FROM dbo.domains WITH (UPDLOCK, HOLDLOCK) WHERE domain = i.domain
      );
  IF UPDATE(tags)
    INSERT INTO dbo.tags (name)
      SELECT DISTINCT j.value FROM inserted AS i CROSS APPLY OPENJSON(i.tags) AS j
      WHERE NOT EXISTS (SELECT 1 FROM dbo.tags WITH (UPDLOCK, HOLDLOCK) WHERE name = j.value);
END;
--> statement-breakpoint
CREATE TABLE dbo.visits (
  id bigint IDENTITY PRIMARY KEY,
  link_id int REFERENCES dbo.links(id) ON DELETE CASCADE,
  domain nvarchar(259) COLLATE Latin1_General_100_BIN2 NOT NULL,
  type nvarchar(32),
  visited_at nvarchar(32) NOT NULL,
  referer nvarchar(max) NOT NULL,
  user_agent nvarchar(max) NOT NULL,
  location nvarchar(max) NOT NULL,
  potential_bot int NOT NULL CHECK (potential_bot IN (0,1)),
  visited_url nvarchar(max) NOT NULL,
  redirect_url nvarchar(max),
  remote_addr nvarchar(64),
  import_token nvarchar(36),
  CHECK ((link_id IS NULL AND type IS NOT NULL) OR (link_id IS NOT NULL AND type IS NULL))
);
CREATE INDEX visits_link ON dbo.visits(link_id, visited_at, id);
CREATE INDEX visits_domain ON dbo.visits(domain, visited_at, id);
CREATE INDEX visits_date ON dbo.visits(visited_at, id);
CREATE INDEX visits_import_checkpoint ON dbo.visits(link_id, id DESC) WHERE import_token IS NOT NULL;
CREATE INDEX visits_orphan_checkpoint ON dbo.visits(id DESC) WHERE link_id IS NULL;
--> statement-breakpoint
CREATE TRIGGER dbo.count_visits ON dbo.visits AFTER INSERT, DELETE AS
BEGIN
  SET NOCOUNT ON;
  WITH changes AS (
    SELECT link_id, 1 AS amount, potential_bot AS bots FROM inserted WHERE link_id IS NOT NULL
    UNION ALL SELECT link_id, -1, -potential_bot FROM deleted WHERE link_id IS NOT NULL
  ), counts AS (
    SELECT link_id, SUM(amount) AS total, SUM(bots) AS bots FROM changes GROUP BY link_id
  )
  UPDATE l SET total = l.total + c.total, bots = l.bots + c.bots
    FROM dbo.links AS l JOIN counts AS c ON c.link_id = l.id;
END;
--> statement-breakpoint
-- LIKE and CHARINDEX cap their pattern size. For oversized search filters, consume
-- the first occurrence of each %-separated segment, checking it in bounded pieces.
CREATE FUNCTION dbo.ziptwig_long_match(@source nvarchar(max), @pattern nvarchar(max), @literal bit)
RETURNS bit AS
BEGIN
  IF @source IS NULL RETURN 0;
  DECLARE @size int = DATALENGTH(@source) / 2, @position int = 1,
          @length int = DATALENGTH(@pattern) / 2, @start int = 1,
          @width int, @offset int, @chunk int, @part nvarchar(4000);
  WHILE @start <= @length
  BEGIN
    SET @width = CASE WHEN @literal = 1 THEN @length ELSE
      CHARINDEX(N'%', @pattern COLLATE Latin1_General_100_BIN2 + N'%', @start) - @start END;
    SET @offset = 0;
    WHILE @offset < @width
    BEGIN
      IF @position + @width - 1 > @size RETURN 0;
      -- Escaping every '[' can triple the number of characters in one piece.
      SET @chunk = LEAST(@width - @offset, 1300);
      SET @part = REPLACE(SUBSTRING(@pattern COLLATE Latin1_General_100_BIN2, @start + @offset, @chunk), N'[', N'[[]');
      IF @literal = 1 SET @part = REPLACE(REPLACE(@part, N'%', N'[%]'), N'_', N'[_]');
      IF SUBSTRING(@source COLLATE Latin1_General_100_BIN2, @position + @offset, @chunk) LIKE @part
        SET @offset += @chunk;
      ELSE
      BEGIN
        SET @position += 1;
        SET @offset = 0;
      END;
    END;
    SET @position += @width;
    SET @start += @width + 1;
  END;
  RETURN 1;
END;
