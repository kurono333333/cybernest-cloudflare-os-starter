# Personal Wiki gatekeeper

With `CYBERNEST_01_WORK_NOTES_ENABLED=true`, the Manager's private Knowledge account exposes `recordWorkNote`, `workNoteStatus`, and `recallWorkWiki`. The owner requests a save in chat. The OS freezes the cited sources and the Knowledge worker returns a receipt. Recall returns a published Wiki section and recent work notes with their sources.

Core installs Manager-bound capabilities through the native OS bridge. Persisted account, writer and source-reader identifiers allow existing accounts to use the current worker after an update.

Run `pnpm run test:work-wiki` for the agent surface, account permissions, concurrent role installation and cross-worker persistence tests. The Cybernest Knowledge integration suite runs the adopted OS with local PostgreSQL and SurrealDB. With those fixtures configured, `CYBERNEST_RUN_LOCAL_DB=1 pnpm run test:native:os` runs that scenario from this package.

Work-note and Wiki reads report the `private-work-notes` subresource. The Manager owns these reads, and the Gatekeeper denies collaborators access to both current reads and pre-upgrade history.
