# Archaeology: TaskingAI → Core (Orchestration Plane)

Origin: `vendor/taskingai` (open source) · studied at HEAD of main.

## Repository cartography
- Entry: `backend/app/main.py` (FastAPI), `frontend/` (React console)
- Core modules studied:
  - `backend/app/models/assistant/memory/chat_memory.py` — THE memory trim DNA
  - `backend/app/models/assistant/{assistant,chat,message}.py`
  - `backend/app/operators/assistant/message.py` — generation loop
  - `backend/app/models/{tool,model,retrieval,action,token}.py`
- BaaS pattern: projects → assistants → chats → messages, with tools/RAG bindings

## Primary journey traced: "message → generation → tool loop → response"
1. Message created on a chat bound to an assistant (model + memory + tools + retrievals)
2. `ChatMemory.update_memory` — the exact trim logic:
   - naive: append everything
   - zero: clear on assistant reply
   - message_window: append then pop-from-front while len > max_messages or tokens > max_tokens
3. Context assembly (memory + system prompt) → model routing → SSE streaming
4. Token usage tracked per call (tokens ledger)
5. Project-based isolation + JWT auth + API keys

## MARZ port destinations (src/lib/makos/core/)
| Origin | MARZ | Fidelity notes |
|--------|------|----------------|
| ChatMemory (naive/zero/window) | memory.ts applyWindowMemory | Exact trim port (token estimate + front-popping while-loop) |
| ModelService (100+ providers, fallbacks, rate limits, usage) | llm-proxy.ts | Fallback chain + token-bucket per model + TokenUsage metering + JSON repair loop + SSE streaming |
| AssistantEngine (stateful conversations) | engine.ts chatTurn | Full turn orchestration: memory recall → route → execute → stream → persist |
| tokens ledger | TokenUsage model + admin/usage API | Per-plane/per-model aggregation with cost estimate |
| Auth/multi-tenancy | security.ts | RBAC matrix (admin/manager/default/viewer), plane-level permissions, audit log, HTTP rate limiter |
| retrievals telemetry | RetrievalRecord + venus/query API | Precision analytics preserved |

## New MARZ capabilities fused onto this DNA
- Two-stage intent router (router.ts): weighted regex fast-filter → LLM JSON
  classifier with a capability menu; bindability corrections; mesh detection
- Cross-plane hippocampus: MemoryEntry rows with embeddings written by every
  plane, recalled semantically with recency + importance weighting
- MCP host (mcp-host.ts): 10 marz_* tools over JSON-RPC 2.0
- The 6-edge mesh (mesh.ts)
