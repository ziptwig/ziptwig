## ADDED Requirements

### Requirement: Shlink console compatibility
The Bun executable SHALL support the Shlink 5.2.1 console commands, arguments, prompts, output and exit statuses using the installation's data.

#### Scenario: Manage records
- **WHEN** an operator creates a short URL and resolves it in another process
- **THEN** the destination matches and is available through HTTP

#### Scenario: Manage credentials
- **WHEN** an operator generates and then disables a key
- **THEN** HTTP accepts it only while enabled

#### Scenario: Reject invalid commands
- **WHEN** an operator passes an unknown command
- **THEN** the executable reports failure without starting a listener

#### Scenario: Import short URLs
- **WHEN** an operator imports a quoted CSV or a paginated Shlink export with visits
- **THEN** the destination, metadata and associated history can be read from the same installation

#### Scenario: Opt in to a Shlink cutover
- **WHEN** an operator explicitly selects domain redirects, API keys or link ownership during a Shlink import
- **THEN** ZipTwig preserves selected redirects and credential restrictions, rejects conflicting credentials and never assigns ownership to an unrelated link
- **AND** ordinary imports retain the original prompts and do not read a source database

### Requirement: Migration continuity
Drizzle SHALL apply migrations on SQLite, D1 and PostgreSQL without requiring Wrangler.

#### Scenario: Upgrade an installation
- **WHEN** a legacy database is migrated twice
- **THEN** its records survive and each pending migration is applied once

#### Scenario: Single initial migration
- **WHEN** a new database is initialized or a pre-release database completes its upgrade
- **THEN** the migration journal records a single baseline and replay preserves existing links, visits, domain IDs and key ownership

### Requirement: ZipTwig identity
HTTP responses SHALL identify ZipTwig independently of the supported Shlink release.

#### Scenario: Read metadata
- **WHEN** a client reads health or a problem response
- **THEN** the site is https://ziptwig.dev and health distinguishes the package release from Shlink 5.2.1

#### Scenario: Look up a problem type
- **WHEN** a client follows a ZipTwig problem type URL
- **THEN** the documentation site provides the status, cause and corrective action at that path
