# ZipTwig domain cutover

Prefer `ziptwig.org`: it already matches the package homepage. Keep [ziptwig.github.io](https://ziptwig.github.io/) as the launch URL until the new domain is verified and working over HTTPS. The 1 January 2027 launch does not depend on this cutover.

## Buy and verify ownership

- [ ] Recheck `ziptwig.org` via [ICANN Lookup](https://lookup.icann.org/) and the registrar's search. No RDAP record does not guarantee availability. Compare the first year, renewal, taxes and fees, and included privacy. Consider `ziptwig.com` or `ziptwig.dev` only if needed; neither matches the existing metadata.
- [ ] Register the chosen name in a project-controlled account. Verify the registrant email, confirm privacy is enabled, turn on 2FA and auto-renew, and save recovery codes securely.
- [ ] In the `ziptwig` **organization** settings → **Pages**, add the apex and publish the exact TXT record GitHub supplies. Confirm it resolves, click **Verify**, and keep the TXT record. Follow [GitHub's ownership verification steps](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/verifying-your-custom-domain-for-github-pages#verifying-a-domain-for-your-organization-site).

## Connect GitHub Pages

- [ ] Schedule the change outside the launch window. GitHub may redirect the old address as soon as the custom domain is active, before HTTPS is ready. If that gap is unacceptable, launch on `ziptwig.github.io` and defer the binding.
- [ ] In [`ziptwig/ziptwig.github.io`](https://github.com/ziptwig/ziptwig.github.io) **Settings → Pages**, confirm the source is `main` / `/(root)` and save the apex as **Custom domain** before pointing web DNS at Pages. GitHub creates `CNAME` in the publishing repo; the [source workflow](../workflows/pages.yml) already excludes `/CNAME` from its sync.
- [ ] Replace conflicting parking/web records with all four apex `A` records: `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153`. Set `www` `CNAME` directly to `ziptwig.github.io` so Pages can redirect `www` to the apex. Use DNS-only records, no wildcards. If CAA is configured, allow `letsencrypt.org`. See [GitHub's DNS instructions](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/managing-a-custom-domain-for-your-github-pages-site#dns-records-for-your-custom-domain).
- [ ] Check the apex `A` and `www` `CNAME` with `dig`. Allow time for DNS propagation and certificate issuance, then select **Enforce HTTPS**. Check the home page, `/guide/getting-started`, `/api/`, and assets over HTTPS. Confirm HTTP and `www` redirect to the HTTPS apex, and old `github.io` links still reach the same pages.

## Switch public links

- [ ] After those checks, set the source repository’s Actions variable `ZIPTWIG_DOCS_ORIGIN` to the new HTTPS origin, for example `https://ziptwig.org`. Changing the variable alone does not trigger a build. Leave the package homepage alone: it supplies health links and API problem identifiers. Confirm the next documentation deployment preserves `CNAME` and serves `/sitemap.xml`, `/robots.txt` and `/llms.txt` with the new origin. Then update the README and launch links.
- [ ] If the cutover fails, stop promoting the new URL. Remove the Pages-pointing web DNS records, clear **Custom domain**, and verify the old Pages URL works again. Keep the ownership TXT record. Clear `ZIPTWIG_DOCS_ORIGIN` and rebuild to restore the Pages links.
