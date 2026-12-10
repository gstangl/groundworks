# Contributing

Thank you for helping improve Groundworks. It is MIT licensed ([LICENSE](LICENSE)); contributions are accepted under the same license.

## How this repository works

Groundworks is developed in a private repository. This public repository receives one commit per release, tagged `v<version>`, together with the GitHub release that Homebrew and other installations download. Its history therefore shows releases, not individual changes.

- **Issues** are the main way to contribute: bug reports, confusing experiences, suggestions and results worth keeping. Use the issue form; your agent can prepare a report with the `groundworks-feedback` skill.
- **Pull requests** are welcome for focused fixes. A maintainer reproduces the change in development, keeps you as author or co-author, and closes the pull request with a link once the release containing it is published.
- **Security problems** go through the private route in [SECURITY.md](SECURITY.md), never through a public issue or pull request.

## A useful report or change

Start from a concrete task or failure: what you tried, what should have happened, what happened instead, the Groundworks version and how someone else can reproduce it with synthetic data. Everything here is public. Remove credentials, private project names, customer data, personal identifiers and private URLs.

Keep changes bounded. Show what improves for a person starting a project or joining an existing one, preserve their conventions, and avoid adding a dependency, skill or mandatory document when an existing surface suffices. Skills are written once in `skills/` and generated for each agent runtime.

## Checking a change

The release CI installs the packed package on Node 20, 22 and 24 and exercises the CLI in a fresh project; run the same steps from [.github/workflows/package.yml](.github/workflows/package.yml) locally. For CLI changes, test both an empty and an existing project and confirm that no existing file is overwritten. For instruction changes, try realistic requests and counterexamples: matching phrases do not show that an agent decides well.

Describe what you checked and what remains unverified. Use an English imperative commit subject.
