# Security

- Research-only: no custody, signing or transaction execution. The app never asks for seed phrases/private keys.
- Secrets (`SUPABASE_SERVICE_ROLE_KEY`, provider keys, `SMIA_ACCESS_PASSWORD`) are server-side env vars only. CI scans the client bundle for them.
- Database: RLS enabled on every table with no policies (deny-all for anon/authenticated); the server uses the service role.
- Interim auth: shared password via HTTP Basic (middleware). A deployment with a database but no password returns 503 (fail closed). Full auth/RLS design: M13.
- Logs are structured and redact keys/secrets/passwords/seed material.
- Report vulnerabilities privately to the repository owner; do not open public issues containing secrets.
