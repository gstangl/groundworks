# Security policy

## Supported versions

Security fixes are made in the latest Groundworks release. Update with `groundworks update` (pinned project version) or `brew upgrade groundworks` (Homebrew) to receive them.

## Reporting a vulnerability

Report vulnerabilities privately through GitHub: on the repository page open **Security → Report a vulnerability**, or go directly to <https://github.com/gstangl/groundworks/security/advisories/new>. Do not put exploitable details in a public issue, pull request or Groundworks feedback report.

Please include:

- the affected version or commit and your environment (operating system, Node.js version, agent runtime);
- the boundary you expected to hold and what you observed instead;
- the impact, as far as you can tell;
- a minimal reproduction with synthetic data.

State what you are unsure about. Do not include live credentials, customer data or access to someone else's project. Test only systems you are authorized to test.

Reports are acknowledged as soon as practical. Confirmed problems are fixed in a new release, and its changelog entry says how to update.

If you exposed a credential while investigating, revoke or rotate it first; deleting the text does not invalidate it.

## Boundaries

The CLI runs locally, and registered project checks execute commands the project defines. Review sources and commands before trusting them. Agent instructions and the bundled shell guard are not a sandbox. Passing checks or a clean secret scan do not establish that an application or repository is secure.
