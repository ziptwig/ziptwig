## ADDED Requirements

### Requirement: Independent layers
Domain and application code SHALL remain independent of controllers, database drivers and host runtimes. Production code SHALL NOT import test tooling.

#### Scenario: Run one verification level
- **WHEN** a contributor selects unit, component, integration or end-to-end tests
- **THEN** only the selected level runs with its required dependencies
