# Trusted Cloudflare location headers: plan

Map headers to the existing request location shape at the Bun boundary, before rule selection. Reuse shared normalization and opt-outs. Operators must prevent direct access and overwrite all location fields. Remove the strategy to roll back. No persistence change.

Test the compiled server with a real redirect and REST visit report, plus untrusted and invalid inputs.
