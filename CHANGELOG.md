# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.13.0] - 2026-12-15

### Added

- `actualize` tool: page catalog file refs to the agent (MCP has no workspace), apply missing-path strips and orphan-entry deletes, fingerprint sizes for review, validate, and recap what was wrong vs fixed. Same `runId` continues after a validate failure; `reset` starts a new run.

## [1.12.2] - 2026-12-15

### Changed

- Wait up to 10 minutes for npm to serve the new version (public registry curl, no auth token) so MCP Registry publish is not skipped after a slow npm ingest.

## [1.12.1] - 2026-12-15

### Security

- Bump `@modelcontextprotocol/sdk` to 1.32.2 (session binding, request-body limits, OAuth, validation memory).
- Refresh transitive audit overrides: `hono` 4.13.27, `@hono/node-server` 2.1.12, `body-parser` 2.4.0, `qs` 6.17.2, `fast-uri` 3.1.9, `ip-address` 10.7.7, `proxy-addr` 2.0.8, `cross-spawn` 7.1.2, `express-rate-limit` 8.7.6, `ajv` 8.20.0.

### Changed

- GitHub Actions publishes to npm with OIDC trusted publishing (no `NPM_TOKEN`). Wait until the version is visible on npm before publishing to the MCP Registry.

## [1.12.0] - 2026-11-24

### Security

- Upgrade Zod from 3.25.76 to 4.6.7 so constrained collections (`array` / `record` / `set` / `map` with `.max()`) no longer allocate unbounded memory ([GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5)). MCP tool schemas are unchanged; `@modelcontextprotocol/sdk` already accepts `zod@^4`.

## [1.11.1] - 2026-09-27

### Security

- Pin transitive audit overrides (`ajv`, `qs`, `hono`, `ip-address`, `@hono/node-server`, `body-parser`, `fast-uri`, `esbuild`) without downgrading the MCP SDK.

## [1.11.0] - 2026-09-01

### Added

- `fix-data` tool: scan a project catalog, repair leftover JSON after the first object, remove stale `.tmp` files, and rebuild the entry index (`dryRun` supported).
- Atomic catalog writes (`tmp` + flush + rename) and extra-data recovery on read.

### Fixed

- Concurrent in-place `architecture.json` writes could leave leftover bytes and make `list-modules`, `get-module-details`, and `validate` fail with broken JSON.

## [1.10.0] - 2026-08-20

### Changed

- `projectId` is required on every tool except `list-projects`. `default-project` and unsubstituted `workspaceFolder` ids are rejected.

## [1.9.0] - 2026-05-29

### Added

- `refactor-architecture` tool for in-catalog post-refactor sync (scan, path/text mutations, dry-run, pagination).

## [1.8.1] - 2026-05-24

### Changed

- Cap bulk imports at 50 entries per call.
- Drop `module-too-many-entries` from validate.

## [1.8.0] - 2026-05-24

### Added

- Bulk catalog import tools: `import-entries`, `validate-import`, `get-import-stats`, `replace-entries`, `delete-entries`.

## [1.7.0] - 2026-05-23

### Added

- Semantic `validate` report, compact `search-entries`, and the Cursor onboarding rule.

## [1.6.1] - 2026-05-22

### Fixed

- `validate` `outputSchema` `projectId` field.

## [1.6.0] - 2026-05-22

### Added

- Unified module facts, `validate` tool, and entry coverage checks.

## [1.5.0] - 2026-05-22

### Added

- Entries, slices, and stricter local storage layout.

[1.13.0]: https://github.com/theSharque/mcp-architect/compare/v1.12.2...v1.13.0
[1.12.2]: https://github.com/theSharque/mcp-architect/compare/v1.12.1...v1.12.2
[1.12.1]: https://github.com/theSharque/mcp-architect/compare/v1.12.0...v1.12.1
[1.12.0]: https://github.com/theSharque/mcp-architect/compare/v1.11.1...v1.12.0
[1.11.1]: https://github.com/theSharque/mcp-architect/compare/v1.11.0...v1.11.1
[1.11.0]: https://github.com/theSharque/mcp-architect/compare/v1.10.0...v1.11.0
[1.10.0]: https://github.com/theSharque/mcp-architect/compare/v1.9.0...v1.10.0
[1.9.0]: https://github.com/theSharque/mcp-architect/compare/v1.8.1...v1.9.0
[1.8.1]: https://github.com/theSharque/mcp-architect/compare/v1.8.0...v1.8.1
[1.8.0]: https://github.com/theSharque/mcp-architect/compare/v1.7.0...v1.8.0
[1.7.0]: https://github.com/theSharque/mcp-architect/compare/v1.6.1...v1.7.0
[1.6.1]: https://github.com/theSharque/mcp-architect/compare/v1.6.0...v1.6.1
[1.6.0]: https://github.com/theSharque/mcp-architect/compare/v1.5.0...v1.6.0
[1.5.0]: https://github.com/theSharque/mcp-architect/releases/tag/v1.5.0
