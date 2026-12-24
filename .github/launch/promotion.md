# ZipTwig v1.0.0 promotion

## Before either announcement

- [ ] Start release work at **2027-01-01 00:00 UTC**. After publication, pull `ghcr.io/ziptwig/ziptwig:v1.0.0` from [GHCR](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry#pulling-container-images) on a clean Docker installation with no registry credentials or cached ZipTwig images.
- [ ] Open the [Docker quickstart](https://ziptwig.github.io/guide/getting-started#docker) signed out. Make sure the Docker section points to the environment setup above it and leads with a verified, pinned public image, not a private checkout. Follow it from scratch: start with SQLite, check health, create a link, verify the `302` and its `Location`, then confirm one recorded visit. No registry login or source checkout should be needed. Hold both announcements if this fails. Don't claim open source or link a private repository.

## Product Hunt listing

| Field | Copy | Characters |
| --- | --- | ---: |
| Name | ZipTwig | 7 / 40 |
| Tagline | Self-hosted short links on your own domain | 42 / 60 |
| Description | Run a URL shortener on your own domain. Create and manage links with the CLI or REST API, change destinations without changing short links, and choose what visit data to record. Start with Docker and SQLite. | 207 / 500 |
| Product link | https://ziptwig.github.io/guide/getting-started#docker | |

**First Maker comment (324 / 5,000 characters, Product Hunt only):**

> A QR code can outlast the page it points to. ZipTwig lets you keep the short link and change the destination without reprinting the code. The Docker quickstart walks through creating a link, checking the redirect and reading the visit count. If you already use Shlink, which workflow would you want to test before switching?

### Gallery

Use the [logo](logo.png) and these 1270 × 760 images in order:

1. [Overview](overview.png): one domain, multiple short links.
2. [Create a link](create.png): choose a custom slug with the ZipTwig CLI.
3. [Check the result](redirect.png): confirm the redirect and read the visit count.

The command examples use a disposable local installation. Check legibility in the preview. If adding a screenshot from [Shlink Web Client](https://ziptwig.github.io/guide/compatibility#connect-an-existing-client), label it as a separate client and remove keys, visitor identifiers and private hosts.

### Launch checklist

- [ ] Confirm posting access on a [personal account](https://help.producthunt.com/en/articles/481909-how-can-i-get-access-to-post), not a company account. New accounts normally wait one week; Product Hunt lists subscribing to its newsletter as an immediate-access option. Self-submit as the maker and credit any co-makers.
- [ ] Follow the [page builder](https://help.producthunt.com/en/articles/17834537-4-build-your-product-page): add copy, logo, gallery (at least one image required), maker role and up to three relevant launch tags (start with Developer Tools if offered). Keep it in draft until the public try-it path passes. Only live products are eligible for [featuring](https://help.producthunt.com/en/articles/9883485-product-hunt-featuring-guidelines); a listing doesn't guarantee it.
- [ ] [Schedule from tomorrow through 30 days out](https://help.producthunt.com/en/articles/17734355-3-set-your-goals-and-pick-your-launch-date) once ready. January 1 Pacific starts its Product Hunt launch at **08:01 UTC (00:01 PST)**, not at New Year UTC. Use that date only if the release checks pass, the scheduler still offers the slot, and review and maker coverage are feasible. Otherwise pick a later staffed day; January 4 at 08:01 UTC is an option if eligible.
- [ ] Be available to answer setup questions. Share the Product Hunt page for feedback only: [no vote requests, rewards, paid engagement or spam](https://help.producthunt.com/en/articles/17734384-5-how-to-promote-your-launch-and-what-to-avoid).

## Show HN preparation

- [ ] Submit the [runnable Docker quickstart](https://ziptwig.github.io/guide/getting-started#docker) only after anonymous pulls and the end-to-end quickstart pass. Use the actual try-it path, not Product Hunt, a landing page or a waitlist.
- [ ] The maker who did the work submits manually and writes the title (starting with `Show HN`), any post text and all comments by hand. Don't use generated or AI-edited text, including the Product Hunt copy. Prepare to explain why you built it, one technical trade-off and a known limitation in your own words.
- [ ] Choose a time after the release checks when you can answer questions and help with setup. Don't solicit votes or comments, automate posting, or delete and repost. See the [Show HN rules](https://news.ycombinator.com/showhn.html), [HN guidelines](https://news.ycombinator.com/newsguidelines.html) and [moderator tips](https://news.ycombinator.com/item?id=22336638).
