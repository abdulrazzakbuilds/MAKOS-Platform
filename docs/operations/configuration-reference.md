# Configuration Reference

Every environment variable MAKOS understands. Values shown are defaults.

## Required

| Variable | Default | Purpose |
| --- | --- | --- |
| `MAKOS_SECRET` | - (required in compose) | Encryption key for the secrets vault: provider credentials and license data at rest (AES-256-GCM). Generate with `openssl rand -hex 32`. When unset, a per-installation key file is generated at `data/.orgvault.key` (fine for a single server, not portable - set the variable for anything you may migrate). |

## Database

| Variable | Default | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | `file:/app/data/makos.db` | Prisma datasource. SQLite file (default, lives in the data volume) or a `postgresql://…` URL to the compose Postgres service. The container entrypoint applies the schema on every start (idempotent). |
| `MAKOS_PORT` | `3000` | Host port published by compose. |

## Model providers

| Variable | Default | Purpose |
| --- | --- | --- |
| `MAKOS_KEV_URL` | - | OpenAI-compatible local model endpoint (vLLM, llama.cpp, Ollama…). Used by the Decision Core's provider chain with a deterministic fallback when unreachable. |
| `MAKOS_LOCAL_MODEL` | `glm-4.6` | Default model name routed through the local runtime. |
| `ZAI_API_KEY` | - | Optional cloud model provider. **Only set this if company policy allows outbound AI calls** - an unset value means no data ever leaves the deployment. |

## Context Engine (.mctx)

| Variable | Default | Purpose |
| --- | --- | --- |
| `MCTX_ENABLED` | `true` | Master switch for the Context Intelligence engine. |
| `MCTX_COMPILE_ON_INGEST` | `true` | Compile sources into the portable artifact as they are ingested. |
| `MCTX_PORTABLE_EXPORT` | `true` | Expose the `.mctx` artifact download. |

## Security notes

- Secrets are **never** committed: `.env` is git-ignored, and `.env.example`
  contains placeholders only.
- Provider credentials entered in the product UI are sealed with the vault
  key at rest and never returned by any API (responses carry `hasSecret`
  instead). Losing `MAKOS_SECRET` (or the key file) means re-entering
  provider credentials - plan your backup accordingly.
- The compose file refuses to start without `MAKOS_SECRET` set
  (`:?` guard) to prevent accidental default-secret deployments.
