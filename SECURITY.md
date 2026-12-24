# Security policy

Report suspected vulnerabilities privately to a ZipTwig maintainer. If you don’t have a private contact, ask for a secure reporting channel without describing the vulnerability. Do not post details publicly or attach a production database.

Include the affected revision, runtime and backend, a minimal reproduction with synthetic URLs and credentials, the impact and any safe workaround. Redact API keys, query strings, visitor information, tokens and connection strings. Rotate credentials immediately if they were exposed.

Security fixes target `main`. Do not assume fixes are backported to older releases. Maintainers should reproduce privately, review all affected adapters and coordinate disclosure with the reporter.

For deployment, restrict administrative access, require HTTPS and use an isolated database role. Treat destinations, query parameters and visit reports as sensitive. Short links are public redirects; rules are not an authorization mechanism. Limit abuse at the ingress and keep database backups outside the application container.
