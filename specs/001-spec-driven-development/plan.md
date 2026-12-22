# Implementation plan: Spec-driven development

## Context and constitution check

Contributors need to find existing requirements and the decisions behind them in the same place they plan new work. This change affects contributor tools only. It adds no runtime dependencies, customer data, database changes or HTTP behavior.

## Design

Use GitHub Spec Kit 1.5.1 with the generic integration and its bundled Bash scripts. Keep the Git extension disabled: the contributor chooses a conventional branch independently of the feature number. Keep local feature selection out of version control. Run the official prerequisite checker once per directory with explicit, nonpersistent selection.

Keep all accepted behavior in `specs/`. Group the [API](../002-shlink-api/spec.md), [console and project boundaries](../003-management-console/spec.md), [domain examples](../004-domain-examples/spec.md), [distribution](../005-server-and-cli/spec.md) and [release policy](../006-release-management/spec.md) by feature. Each `spec.md` links acceptance scenarios to requirement IDs. Its sibling `plan.md` records decisions and risks, and `tasks.md` preserves the implementation checklist. Git history retains superseded drafts.

## Verification

Compare the migrated requirements, scenarios and tasks against the accepted records. Check relative links. In a disposable checkout, create the next feature, confirm branch stability and check both missing and complete task lists. Verify that validation leaves the selected feature unchanged. The design satisfies the constitution without exceptions.
