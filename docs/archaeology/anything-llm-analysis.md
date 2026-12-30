# Archaeology: AnythingLLM → Venus (Knowledge Plane)

Origin: `vendor/anything-llm` (MIT) · studied at HEAD of main.

## Repository cartography
- Entry points: `server/index.js` (Express API), `collector/index.js` (document processing), `frontend/` (Vite SPA)
- Core modules studied:
  - `server/utils/TextSplitter/index.js` — THE chunking DNA
  - `server/utils/chats/stream.js` — the RAG context assembly flow
  - `server/utils/helpers/chat/index.js` — fillSourceWindow backfill
  - `server/utils/EmbeddingEngines/native/index.js` — native embedder (chunk/query prefixes)
  - `server/utils/vectorDbProviders/` — 8-provider vector abstraction
  - `server/models/` — workspace/document isolation models
- Data models: workspaces, documents, document_vectors, workspace_chats, users,
  system_settings, invites, api_keys, embed_configs, slash_commands, threads
- Config: env-based (STORAGE_DIR, EMBEDDING_MODEL_PREF, LLM_PROVIDER…)

## Primary journey traced: "upload PDF → chunk → embed → retrieve → answer"
1. Upload → collector parses → text extracted
2. `TextSplitter` (chunkSize 1000, overlap 20, RecursiveCharacterTextSplitter)
   with `<document_metadata>` header injection per chunk (title/published/source)
3. Native embedder (all-MiniLM-L6-v2 via transformers.js) with chunk/query prefixes
4. `performSimilaritySearch({namespace: workspace.slug, topN, similarityThreshold, rerank})`
5. stream.js assembles contextTexts = pinned docs + parsed files + vector hits;
   `fillSourceWindow` backfills citations from history to fill topN
6. Query mode with 0 hits → REFUSAL ("no relevant information") — never hallucinate
7. `chatPrompt` builds the system prompt (`saneDefaultSystemPrompt` verbatim:
   "Given the following conversation, relevant context, and a follow up question…")
8. compressMessages to fit the model window → LLM → citations surfaced to UI

## MARZ port destinations (src/lib/makos/venus/)
| Origin | MARZ | Fidelity notes |
|--------|------|----------------|
| TextSplitter + RecursiveCharacterTextSplitter | chunker.ts | Verbatim algorithm port (mergeSplits window slide, separators ["\n\n","\n"," ",""]); metadata header identical |
| NativeEmbedder | embedder.ts | Ported concept: asymmetric prefixes, L2-normalized dense vectors — implemented as marz-native-hybrid-v1 (FNV-1a signed hashing, uni/bi-grams + char trigrams, sublinear TF) since the sandbox has no local transformer runtime |
| vectorDbProviders (LanceDB default) | vectorstore.ts | 9-provider registry preserved; embedded "marz-sqlite" provider as the zero-config default (LanceDB's spiritual equivalent), upgraded to HYBRID cosine+BM25 with RRF fusion and coverage rerank |
| stream.js + fillSourceWindow | retrieval.ts | fillSourceWindow backfill ported exactly (history-cited chunks dedupe into the source window); query refusal preserved |
| saneDefaultSystemPrompt | retrieval.ts | Verbatim with {datetime} interpolation |
| workspace isolation | engine.ts assertDocumentAccess + Prisma schema | Slug-namespaced retrieval |
| Supported formats | ingestion.ts | Text-lane formats + magic-byte sniffing + EICAR virus-scan hook (ClamAV integration point) |
