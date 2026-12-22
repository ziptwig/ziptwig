CREATE TABLE ziptwig_query_revisions (
  name text NOT NULL PRIMARY KEY,
  revision text NOT NULL
);
--> statement-breakpoint
INSERT INTO ziptwig_query_revisions (name, revision) VALUES ('robots-codes', replace(gen_random_uuid()::text, '-', ''));
--> statement-breakpoint
CREATE FUNCTION ziptwig_invalidate_robots_codes() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE ziptwig_query_revisions SET revision = replace(gen_random_uuid()::text, '-', '') WHERE name = 'robots-codes';
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER ziptwig_robots_codes_insert AFTER INSERT ON links FOR EACH ROW
WHEN (NEW.crawlable = 1) EXECUTE FUNCTION ziptwig_invalidate_robots_codes();
--> statement-breakpoint
CREATE TRIGGER ziptwig_robots_codes_update AFTER UPDATE OF code, crawlable ON links FOR EACH ROW
WHEN ((NEW.crawlable = 1 OR OLD.crawlable = 1) AND (NEW.code <> OLD.code OR NEW.crawlable <> OLD.crawlable))
EXECUTE FUNCTION ziptwig_invalidate_robots_codes();
--> statement-breakpoint
CREATE TRIGGER ziptwig_robots_codes_delete AFTER DELETE ON links FOR EACH ROW
WHEN (OLD.crawlable = 1) EXECUTE FUNCTION ziptwig_invalidate_robots_codes();
--> statement-breakpoint
CREATE TRIGGER ziptwig_robots_codes_truncate AFTER TRUNCATE ON links FOR EACH STATEMENT
EXECUTE FUNCTION ziptwig_invalidate_robots_codes();
