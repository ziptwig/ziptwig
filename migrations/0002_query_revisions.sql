CREATE TABLE ziptwig_query_revisions (
  name TEXT NOT NULL PRIMARY KEY,
  revision TEXT NOT NULL
) STRICT;
--> statement-breakpoint
INSERT INTO ziptwig_query_revisions (name, revision) VALUES ('robots-codes', lower(hex(randomblob(16))));
--> statement-breakpoint
CREATE TRIGGER ziptwig_robots_codes_insert AFTER INSERT ON links
WHEN NEW.crawlable = 1 BEGIN
  UPDATE ziptwig_query_revisions SET revision = lower(hex(randomblob(16))) WHERE name = 'robots-codes';
END;
--> statement-breakpoint
CREATE TRIGGER ziptwig_robots_codes_update AFTER UPDATE OF code, crawlable ON links
WHEN (NEW.crawlable = 1 OR OLD.crawlable = 1) AND (NEW.code <> OLD.code OR NEW.crawlable <> OLD.crawlable) BEGIN
  UPDATE ziptwig_query_revisions SET revision = lower(hex(randomblob(16))) WHERE name = 'robots-codes';
END;
--> statement-breakpoint
CREATE TRIGGER ziptwig_robots_codes_delete AFTER DELETE ON links
WHEN OLD.crawlable = 1 BEGIN
  UPDATE ziptwig_query_revisions SET revision = lower(hex(randomblob(16))) WHERE name = 'robots-codes';
END;
