export class RoutingError extends Error {
  constructor(
    readonly code:
      | "evaluation_model_unavailable"
      | "routing_unavailable"
      | "routing_route_not_found"
      | "routing_model_not_allowed"
      | "invalid_routing_route",
    readonly status: 400 | 503,
  ) {
    super(code);
    this.name = "RoutingError";
  }
}
