# Homebrew delivery

Ship every installable command-line tool and Mac app through Homebrew: one tap per publisher (`owner/homebrew-tap`), installed with `brew install owner/tap/<name>` and kept current by `brew upgrade`. Web applications and services are deployed, not installed; their API clients can use this route.

## Make it installable first

- **Standalone:** the released archive runs on its own. It must not read the repository checkout, sibling workspace packages or local source files at runtime. Bundle what it needs; prefer no runtime dependencies.
- **Thin client, protected server:** public archives contain no credentials, customer data or proprietary rules. Authentication, data and business logic stay on the service; the client signs in, for example through `cloudflared` or OAuth.
- **`--version`** prints exactly the release version, and the tool never updates itself; Homebrew owns upgrades.
- **Mac apps:** build, sign with a Developer ID and notarize before publishing. Unsigned apps are not shipped.

## Configure

Run `groundworks homebrew init` to preview, then `--write`. It creates only missing files: `groundworks/homebrew.json` from `package.json` and `.github/workflows/homebrew.yml`. Review the configuration:

- `kind`: `formula` for CLIs, `cask` for Mac apps; `name` is the Homebrew token.
- `description`: at most 80 characters, no leading article; `homepage`, `license`.
- `tap` and `release_repository`; `asset` with `{version}`.
- `formula.executables` maps commands to package files; `install` is `files` without runtime dependencies, otherwise `npm`. `depends_on` adds Homebrew dependencies such as `cloudflared`; `test_ruby` adds test lines; `install_source_env` lets the tool recognize a Homebrew installation.
- `cask.app`, `cask.minimum_macos`, optional `cask.zap`.

`groundworks homebrew check` validates it; `groundworks homebrew render --release <version> --sha256 <hex>` shows the result.

## Private development, public releases

A privately developed project can publish releases through a mirror: `mirror.include` and `mirror.map` declare exactly what becomes public, `release_repository` is the public repository, and each release becomes one commit and tag there. `mirror.deny` lists terms that must never appear publicly, such as company, customer or project names; keep them only in this configuration. The guard also refuses local home paths, personal e-mail addresses, credentials, broken links and an archive that differs from the exported source. Exceptions name a file, a rule and the exact text. Review the exported tree once by hand before the first release; a guard is not a privacy review.

## Publish

`groundworks homebrew publish --release <version> --archive <file>` checks the archive, exports and guards a mirror, renders the formula or cask and prints the plan without contacting GitHub. With `--write` it records the mirror commit, ensures the release carries the archive and `SHA256SUMS`, reads them back and commits the tap entry only when it changed. Reruns with identical content change nothing; different content under an existing tag is refused. Before the first stable release the tap follows prereleases, afterwards stable releases only.

The workflow runs this on every published release once `HOMEBREW_RELEASE` is `enabled`.

## Rehearse before the first release

1. `homebrew publish` without `--write` for the candidate.
2. A full run against private stand-in repositories (copy of the configuration pointing at them).
3. The rendered formula from a throwaway local tap: `brew install`, `brew test`, `brew audit --strict`. Developer commands switch on Homebrew's developer mode; switch it back off if it was off.

## Owner actions

Ask the owner, never decide alone:

- create the tap repository and, for a mirror, the public repository with private vulnerability reporting;
- create a fine-grained token with *Contents: read and write* on exactly those repositories and store it as `HOMEBREW_RELEASE_TOKEN` through a hidden prompt; it never appears in chat;
- set `HOMEBREW_RELEASE=enabled` and commission the first release.

Submission to Homebrew's official collections, which gives a page on formulae.brew.sh, is a later owner decision: it requires a stable release and public interest under Homebrew's acceptance policy.
