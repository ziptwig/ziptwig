import { STATUS_CODES } from 'node:http'
import { emittedProblems } from './problem-emitters'

// Titles, statuses and type URLs come from the HTTP adapter. Keep client guidance here.
const guidance: Record<string, { description: string; remedy: string }> = {
  'domain-not-found': {
    description: 'The domain in a visit report is unknown, invalid or not visible to the API key. Updating fallback redirects can also return this problem when a domain-scoped key targets a different domain. The `authority` field identifies the requested domain.',
    remedy: 'Use [List domains](/api/domains#operation-listDomains) to find a hostname visible to your key. For the default domain’s report, use `DEFAULT`; for a fallback update, send the domain’s actual hostname, with its port if needed. If the key cannot access that domain, use an authorized key.',
  },
  forbidden: {
    description: 'The API key is valid, but its author, domain or orphan-visit restrictions prevent it from subscribing to all Mercure topics.',
    remedy: 'Use an unrestricted key for [Mercure subscriptions](/api/mercure), or use the [visit endpoints](/api/visits) to read the data your scoped key can access.',
  },
  'forbidden-tag-operation': {
    description: 'An author-only or domain-scoped key tried to rename or delete tags globally.',
    remedy: 'Use a key without an author or domain restriction to [rename or delete tags](/api/tags). To change tags on a link you can edit, [replace the link’s tag list](/api/links#operation-editShortUrl) instead.',
  },
  'internal-server-error': {
    description: 'ZipTwig could not finish processing the request. This includes unexpected storage or server failures and some request shapes that the Shlink-compatible API treats as internal errors.',
    remedy: 'Check the operation’s request format and the instance’s [readiness](/api/health). If the error persists, share the method, redacted path and `X-Request-Id` with the operator. Before retrying a write, check whether it already took effect.',
  },
  'invalid-api-key': {
    description: 'The key was not accepted. It may be wrong, disabled or expired. Single-step shortening also rejects duplicate or malformed `apiKey` parameters.',
    remedy: 'Check that you have a current key for this instance. Follow the [authentication instructions](/api/#authentication) and send exactly one credential in the required location. Prefer the POST endpoint so the key stays out of the URL.',
  },
  'invalid-data': {
    description: 'ZipTwig rejected a path, query parameter or request field. The `invalidElements` array identifies the rejected input; its entries can include indexes or names of nested fields.',
    remedy: 'Compare those entries against the relevant [operation](/api/#operations), correct the values and retry. If `invalidElements` contains `path`, check that the path is correctly percent-encoded as UTF-8.',
  },
  'invalid-short-url-deletion': {
    description: 'The link has reached or exceeded the configured visit threshold. The response includes `shortCode`, `threshold`, and `domain` if applicable.',
    remedy: 'Leave the link in place if its address must stay valid, or ask the operator to review the [deletion threshold](/deploy/configuration#short-codes-and-redirects) before retrying. Changing the server-wide threshold affects other links too.',
  },
  'malformed-request-body': {
    description: 'ZipTwig could not parse the request as UTF-8 JSON or as the form encoding declared in `Content-Type`.',
    remedy: 'Send a valid UTF-8 JSON object with `Content-Type: application/json`, without a byte-order mark. Reduce deeply nested JSON or correct invalid Unicode escapes. If you send form data, use a client that sets the correct encoding and, for multipart requests, generates the matching boundary.',
  },
  'mercure-not-configured': {
    description: 'The instance has no public Mercure hub URL configured, so it cannot issue a subscription token.',
    remedy: 'Use the [visit endpoints](/api/visits) without live updates, or have the operator [configure the hub and signing secret](/deploy/configuration#visit-data-and-notifications) before requesting a subscription token.',
  },
  'missing-authentication': {
    description: 'The API did not receive a non-empty credential in the required location. The problem names either `expectedHeaders` or the expected query `param`.',
    remedy: 'Send `X-Api-Key` on management requests. Single-step shortening under `/rest/v1`, `/rest/v2` or `/rest/v3` requires the `apiKey` query parameter instead, for both GET and HEAD. See [authentication](/api/#authentication).',
  },
  'non-unique-slug': {
    description: 'A short link on the same domain already uses the requested custom slug. The response includes `customSlug` and, for a custom domain, `domain`.',
    remedy: 'In the [create request](/api/links#operation-createShortUrl), change `customSlug` or omit it to let ZipTwig generate the code. If you meant to change the existing link, use the [edit endpoint](/api/links#operation-editShortUrl).',
  },
  'not-found': {
    description: 'No REST route matched the URL and method. This differs from a named link, tag or domain that does not exist on a valid endpoint.',
    remedy: 'Check the [operation’s method and path](/api/#operations), the instance’s `BASE_PATH`, and the REST version. Management endpoints use `/rest/v1`, `/rest/v2` or `/rest/v3`.',
  },
  'payload-too-large': {
    description: 'The request body passed to the API body parser exceeds 2,000,000 bytes.',
    remedy: 'Reduce the encoded body before retrying. Omit unnecessary data or split independent operations into separate requests. Do not split a [redirect-rule replacement](/api/rules#operation-setShortUrlRedirectRules) into batches: each replacement overwrites the entire rule list.',
  },
  'short-url-not-found': {
    description: 'No short link with the requested code and domain is visible to the API key. This applies to management operations on a link, its rules or its visits; it is not the public redirect’s HTML error page.',
    remedy: 'Use the exact `shortCode` and URL-encode it in the path. For a custom domain, pass its hostname and any non-default port in `domain`. For a default-domain link, omit `domain`. Use [List short links](/api/links#operation-listShortUrls) to confirm that the key can see the link.',
  },
  'tag-conflict': {
    description: 'The requested tag rename would use a tag name that already exists. The response identifies `oldName` and `newName`.',
    remedy: 'Choose an unused `newName`. To combine tags, update the affected links’ tag lists explicitly; [Rename tag](/api/tags#operation-renameTag) does not merge them.',
  },
  'tag-not-found': {
    description: 'The tag named by a report or rename request does not exist or is not visible to the key. The `tag` field identifies the requested name.',
    remedy: 'Check [List tags](/api/tags#operation-listTags) for the exact tag name. URL-encode the name in a visit-report path, or send it as `oldName` in the rename body.',
  },
}

export default {
  paths() {
    const problems = emittedProblems()
    const missing = problems.filter(({ slug }) => !Object.hasOwn(guidance, slug)).map(({ slug }) => slug)
    const slugs = new Set(problems.map(({ slug }) => slug))
    const stale = Object.keys(guidance).filter(slug => !slugs.has(slug))
    if (missing.length || stale.length) {
      throw new Error(`Problem reference is out of sync. Undocumented: ${missing.join(', ') || 'none'}; no longer emitted: ${stale.join(', ') || 'none'}.`)
    }

    const rows = ['| Type | HTTP status | Title |', '| --- | --- | --- |']
    const pages = problems.map(({ type, slug, title, statuses }) => {
      const path = new URL(type).pathname
      if (path !== `/api/error/${slug}` || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug === 'index') {
        throw new Error(`Cannot publish problem type at ${type}`)
      }
      const { description, remedy } = guidance[slug]
      const codes = [...statuses].sort((a, b) => a - b)
      rows.push(`| [\`${slug}\`](${path}) | ${codes.join(', ')} | ${title} |`)
      return {
        params: { slug },
        content: [
          `---\ndescription: ${JSON.stringify(description)}\n---`,
          `# ${title}`,
          `**Type:** \`${type}\``,
          `**HTTP status:** ${codes.map(status => `\`${status}\` ${STATUS_CODES[status]}`).join(', ')}`,
          description,
          '## What to do',
          remedy,
          '[All API problem types](/api/error/)',
        ].join('\n\n'),
      }
    })
    return [{
      params: { slug: 'index' },
      content: [
        '---\ndescription: Look up a ZipTwig API problem type and find out how to fix it.\n---',
        '# API problem types',
        'When a response contains a problem document, use its `type` URI and HTTP status to handle the error. The `title` and `detail` are for people, not for matching in client code. These links document the types; they are not endpoints on your ZipTwig instance.',
        'Send `Accept: application/json` to receive `application/problem+json`. Negotiated problems can also return `application/problem+xml`. The table shows the statuses for responses that contain the listed `type`.',
        'If negotiation falls back to plain text, the response has no `type`. That fallback preserves `401`, `403`, `413` and `400` for `invalid-data`; other negotiated problems fall back to `500`.',
        rows.join('\n'),
        'A public redirect can return HTML, readiness uses `application/health+json`, and an ingress or proxy can generate its own errors. Do not assume every `4xx` or `5xx` contains a problem document. See the [HTTP API reference](/api/) for response formats and operation details.',
      ].join('\n\n'),
    }, ...pages]
  },
}
