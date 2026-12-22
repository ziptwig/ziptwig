# Implementation plan: Preview custom short domains

## Context

The homepage introduces short links on the operator’s own domain.

## Goals and scope

Illustrate different uses without running a shortening service or implying customer endorsements.

## Decisions

Stack addresses vertically on one perforated ticket. Link the stub to the custom-domain guide.

## Risks and trade-offs

Use reserved `.test` names and plain text so visitors don’t mistake examples for live links.

## Verification and constitution check

Check the rendered ticket in development and in the static build. This extends the [public documentation](../002-shlink-api/spec.md) without a form, proxy, reset endpoint or change to the API or stored data.
