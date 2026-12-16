# Changelog

## 2.2.0 — 2026-12-16

### Languages

- Public client boards can be viewed in English, Simplified Chinese, Spanish,
  French, and Arabic, with right-to-left layout for Arabic. Visitors choose a
  language from the board; the choice is saved in a cookie for that browser,
  and English is used for anything not yet translated.
- The rest of the workspace is still English. See
  `docs/internationalization.md` for how to add or review translations.

### Fixes

- Put the server name and URL before `--header` in the Claude and Gemini MCP
  setup commands on the token settings page. The old order failed with
  `missing required argument 'name'`.
- Remove `limits.cpu_ms` from `wrangler.jsonc` so deploys work on the Workers
  Free plan, which rejected it with API error 100328. Workers Paid keeps its
  default 30-second CPU limit.

### Contributors

Thanks to Alan Shan for the MCP setup fix and ulises2k for the Workers Free
deploy report.

## 2.1.1 — 2026-10-07

### Fixes

- Allow the first owner to sign up after the VCS migration adds a bot account.
- Select the database driver for the target runtime so Cloudflare builds exclude
  the Node-only libSQL client. Keep the Cloudflare build covered by CI.

### Release process

- Add a manual release workflow for public `main` that checks both builds,
  publishes versioned container images, and creates release notes with the
  complete commit and contributor lists.
- Rebuild the static landing page after a release so its version and changelog
  follow the published GitHub release.

## 2.1.0 — 2026-09-14

### Git integration

- Connect GitHub or GitLab repositories with a repository URL and read-only token.
- Link commits and branches to tasks and client requests by ticket code. Choose
  branch-based linking or codes in individual commit messages.
- Backfill recent commits on connect and receive new activity through webhooks.
- View project Git activity, task development details, and branch/latest-commit
  badges on task cards. Linking does not automatically change task statuses.

### MCP and workspace improvements

- Add client-specific token setup guides for Claude, Codex, Cursor, and Gemini.
- Add the read-only `list-commits` MCP tool for project and task commit history.
- Reduce MCP read-response size and bound workspace reads.
- Add navigation progress and immediate sidebar feedback.
- Fix responsive Kanban flicker, scrolling, empty-column drops, and project loading.
- Improve Enter-key support and add admin user search and deactivated-user deletion.
- Publish official amd64/arm64 Docker images on GHCR and Docker Hub.

### Upgrade requirements

- Back up the database and uploads before upgrading.
- Set `VCS_ENCRYPTION_KEY` before starting 2.1 wherever `BETTER_AUTH_URL` is set,
  even if no Git repository is connected. Generate a separate key with
  `openssl rand -base64 32`, then store it in Worker secrets or the Node/Docker
  environment. Preserve an existing key from development builds; replacing it
  makes stored provider tokens and webhook secrets unreadable.
- Apply all pending migrations before serving the new code, including
  `0038_vcs_core.sql` and `0039_activity_entity_add_commit.sql`. Official Docker
  images apply migrations on startup.
- Source installations use Node 24 and npm 11.
- See the [upgrade guide](https://seederpm.xyz/docs/operations/upgrading).

### Contributors

Thanks to Timothy Duong for Docker support and Manuele J. Sarfatti for the
responsive board fix and navigation progress experience.
