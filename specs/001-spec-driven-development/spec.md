# Feature: Plan a new ZipTwig capability

**Status**: Implemented | **Created**: 2026-12-22

## User scenarios and testing

### US1 — Begin a feature from a user need (P1)

As a contributor, I want to describe a new capability before choosing its implementation. Given a fresh checkout on `feat/custom-alias`, when I start a specification for custom aliases, I get a numbered feature directory. My branch stays unchanged. I can record success and failure scenarios, plan the work and break it into verifiable tasks.

### US2 — Review an implementation (P2)

As a reviewer, I want to see the requirements, design and task list together. Given a feature missing its task list, when checks run, they identify the missing artifact and fail. Once all required artifacts exist, the check passes without modifying the contributor's current feature selection.

## Functional requirements

- FR-001: Authors must be able to use the workflow with different coding agents, without installing global commands or creating another Git branch.
- FR-002: A reviewer must be able to trace every accepted requirement, including earlier decisions and their verification tasks, within the numbered Spec Kit features.
- FR-003: CI must check every feature for a spec, plan and task list. Drafts may be written locally but must meet these prerequisites before merging.

## Success criteria

A clean checkout can check all committed features without network access after dependency installation. Starting a new feature changes neither branch nor historical requirements. A missing required artifact fails the check for that feature.
