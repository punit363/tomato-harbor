export interface VectorScope {
  teamId: string;
  profileId: string;
}

export interface VectorKey extends VectorScope {
  candidateId: string;
}

export interface VectorInput extends VectorKey {
  vector: readonly number[];
}

export interface VectorSearch extends VectorScope {
  vector: readonly number[];
  limit?: number;
}

export interface VectorCandidate {
  candidateId: string;
  createdAt: Date;
}

export interface VectorMatch extends VectorCandidate {
  similarity: number;
}

export interface VectorStore {
  put: (input: VectorInput) => Promise<VectorCandidate>;
  search: (input: VectorSearch) => Promise<VectorMatch[]>;
  remove: (key: VectorKey) => Promise<boolean>;
}

export class VectorStoreError extends Error {
  constructor(
    public readonly code:
      | "invalid_vector_input"
      | "vector_team_unavailable"
      | "vector_candidate_conflict"
      | "vector_store_unavailable",
  ) {
    super("Vector storage operation could not complete.");
  }
}
