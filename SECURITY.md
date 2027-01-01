# Security Policy

## Supported Versions

| Version | Supported |
| :--- | :--- |
| 1.x | Yes |

## Security Model

Planlock runs 100% locally against files inside your Git repository.

- Zero network calls during `init`, `approve`, `check`, `receipt`, or `demo`.
- Zero telemetry, zero external API keys, and zero cloud accounts.
- `planlock board` binds strictly to `127.0.0.1` (loopback only) so your local repository state is never exposed on a network interface.
- All file paths resolved from `roadmap/plan.md` or `plan.lock.json` are contained strictly inside the repository root; directory traversal paths (`../`) and absolute paths outside the repository are rejected.

## Reporting a Vulnerability

Please report security issues privately to **richard@exogram.ai** with reproduction steps. Do not open public GitHub issues for undisclosed vulnerabilities.
