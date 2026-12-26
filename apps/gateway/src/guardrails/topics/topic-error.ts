export class TopicGuardError extends Error {
  constructor(
    readonly code:
      | "topic_blocked"
      | "topics_unavailable"
      | "topics_invalid_content"
      | "topics_scan_limit",
    readonly status: 400 | 403 | 503,
  ) {
    super(code);
    this.name = "TopicGuardError";
  }
}
