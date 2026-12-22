# Security policy

Report suspected vulnerabilities privately through **Security → Report a vulnerability** on the GitHub repository. If private reporting is unavailable, ask a maintainer to enable it without disclosing any details. Do not open a public exploit report or attach a production database.

Include the affected revision, runtime and backend, a minimal reproduction with synthetic URLs and credentials, the impact and any safe workaround. Redact API keys, query strings, visitor information, tokens and connection strings. Rotate credentials immediately if they were exposed.

During development, fixes target the default branch. Do not assume support for older snapshots. Maintainers should reproduce privately, review all affected adapters and coordinate disclosure with the reporter.

For deployment, restrict administrative access, require HTTPS and use an isolated database role. Treat destinations, query parameters and visit reports as sensitive. Short links are public redirects; rules are not an authorization mechanism. Limit abuse at the ingress and keep database backups outside the application container.
