# Gemini embedding integration smoke

Observed at `2026-12-26T19:43:37.221Z` using the configured Gemini key and short synthetic inputs. This is a local development adapter integration check, not an EC2 throughput benchmark or full-platform E2E run.

- Model: `gemini-embedding-001`
- Task: `SEMANTIC_SIMILARITY`
- Dimensions: `768`
- Profile: `embedding-v1-2f9fde07a8c65fb08b0eab615c6ffcf2e8bc6218b8357b01bde540eff82a63fb`
- Unit norms: all within floating-point tolerance of 1.

| Case                      | Counted input tokens | Dimensions | Preflight through normalization ms |
| ------------------------- | -------------------: | ---------: | ---------------------------------: |
| English refund question   |                    7 |        768 |                                539 |
| English refund paraphrase |                    7 |        768 |                                756 |
| Unrelated cake question   |                    8 |        768 |                                517 |
| Hindi refund question     |                   13 |        768 |                                720 |

Reported duration begins after local input/admission checks and includes model-specific token preflight, embedding HTTP request, response validation and local L2 normalization. Preflight counts are not settled billing usage. Four completed embeddings and five token counts were made by this run; the fifth preflight rejected the oversized synthetic input before embedding.

Cosine similarity against the first English refund question:

| Comparison                | Similarity |
| ------------------------- | ---------: |
| English refund paraphrase |   0.958313 |
| Unrelated cake question   |   0.656102 |
| Hindi refund question     |   0.944694 |

The related English example scored above the unrelated example, and Hindi input returned a valid vector. These four examples do not calibrate a cache threshold or establish safe answer equivalence. Token-limit rejection passed. No credentials, vectors or customer data are included in this artifact; no billing/account settings changed.

Reproduce only when a live provider test is authorized:

```sh
bun run --cwd apps/gateway verify:embeddings --live
```

The script is excluded from default tests/CI provider traffic and requires explicit `--live`. Earlier bounded contract probes established model availability and effective native parameter placement; they are not part of the timing sample above. See [implementation and remaining scope](../gemini-embeddings.md).
