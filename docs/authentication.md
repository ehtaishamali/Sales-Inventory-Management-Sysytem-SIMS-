# SIMS email verification and password recovery

Local password accounts must verify their email address before signing in.
Administrators continue to provision accounts from Administration; public
registration remains disabled. The trusted administrator setup command marks its
account verified so first-time setup does not depend on SMTP.

## SMTP deployment configuration

Set these variables in the private `.env` used by Docker Compose:

| Variable | Description |
| --- | --- |
| `SIMS_PUBLIC_URL` | Canonical external SIMS origin, such as `https://sims.example.com`; links are not built from request headers. |
| `SIMS_SMTP_HOST` | SMTP server hostname. |
| `SIMS_SMTP_PORT` | SMTP port (typically 587 for STARTTLS or 465 for implicit TLS). |
| `SIMS_SMTP_SECURE` | `false` for STARTTLS or `true` for implicit TLS. STARTTLS is required when `false`. |
| `SIMS_SMTP_USER` | SMTP authentication username. |
| `SIMS_SMTP_PASSWORD` | SMTP authentication password or provider app-password. |
| `SIMS_EMAIL_FROM` | Verified sender address, optionally formatted as `SIMS <noreply@example.com>`. |

Use the email provider's TLS-enabled SMTP endpoint and keep its credential in a
secret manager or private environment file. Do not commit credentials. Rebuild
or restart the backend after changing environment variables. Delivery is not
silently simulated: logs contain a safe error code, and user enrollment reports
whether its verification email was sent. Configure SMTP before enrolling
business users; administrators can resend verification from Administration
after fixing a delivery configuration.

## Account recovery behavior

- Verification links expire after 24 hours; password-reset links expire after
  one hour. Each link has 256 bits of randomness, is stored only as a SHA-256
  hash, is purpose-bound, and can be consumed once.
- A new link invalidates prior active links for that user and purpose. Requests
  are limited to three per user and purpose per 15-minute window.
- Unknown, inactive, already-verified, and non-local accounts receive the same
  public request response as eligible accounts to avoid email enumeration.
- Successful password reset clears login lockout, invalidates all outstanding
  auth-action tokens, increments the local session version, and requires a new
  sign-in. Existing signed-in sessions are rejected on their next request.
- Migration `0012_auth_actions.sql` preserves existing access by marking current
  users with an email as verified. Newly enrolled local users must verify before
  password sign-in. Migration `0012` is additive and does not change account
  passwords or role assignments.
- Recovery pages do not consume links on GET. Their responses are not cached and
  set `Referrer-Policy: no-referrer`; users explicitly submit the action.
  Tokens are carried in URL fragments, which browsers do not send to the web
  server or include in HTTP referrer headers.

Run the dedicated auth-action integration test with
`scripts/test-erp-auth-actions.ts` through `scripts/test-mysql-84.sh`.
