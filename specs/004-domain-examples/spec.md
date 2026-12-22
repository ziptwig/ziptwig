# Feature: Preview custom short domains

**Status**: Implemented | **Created**: 2026-12-22

## User scenarios and testing

### US1 — Explore domain examples (P1)

As a reader, I want to see what a short link could look like on my domain without submitting a destination or credentials.

1. **Compare examples** (FR-001): When a visitor opens the development or production site, the ticket lists fictional short domains vertically as non-interactive examples.
2. **Configure a domain** (FR-001): When a visitor follows the ticket’s link, the guide shows how to use a custom domain.

## Functional requirements

- **FR-001 — Example domain ticket.** The homepage must illustrate fictional short domains without connecting to a shortening service or collecting credentials.

## Success criteria

On desktop and mobile, in both themes, the examples are plain text and the guide link opens the custom-domain instructions. Viewing the ticket makes no request to a shortening service.
