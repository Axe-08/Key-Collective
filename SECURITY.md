# Security Policy

## Supported Versions

Security fixes are applied to the active production (`master`) and integration (`develop`) branches.

| Branch | Status |
|---|---|
| `master` | Supported (Production) |
| `develop` | Supported (Staging) |

## Reporting a Vulnerability

**Please do NOT open public GitHub issues for security vulnerabilities, cryptographic flaws, tenant isolation bypasses, or key exposure.**

Report vulnerabilities privately via GitHub Security Advisories:
- https://github.com/Axe-08/Key-Collective/security/advisories/new

Please include:
1. A clear description of the vulnerability and its potential impact.
2. Minimal reproduction steps or a proof-of-concept (redacting any live keys or tokens).
3. Affected file paths or endpoints if known.

## Response & Disclosure Process

- We aim to acknowledge reports within **48 hours** and provide a remediation timeline after triage.
- Once a patch is verified against `npm run gate` and deployed, we will publish a security advisory and credit the reporter (unless anonymity is requested).

## Security Invariants

All changes affecting authentication, encryption, or pool isolation must preserve:
- AES-256-GCM encryption with unique 12-byte nonces and HKDF/PBKDF2 key derivation (`src/crypto/`).
- Strict per-tenant Durable Object isolation (`KEY_POOL`, `TENANT_QUOTA`).
- Zero plaintext provider keys in D1, logs, Analytics Engine, or API responses.
