/**
 * Thrown by useApiQuery and useApiMutation when a request runs past its
 * timeout. The server may still finish the request.
 */
export class RequestTimeoutError extends Error {
  constructor() {
    super("Request timed out");
    this.name = "RequestTimeoutError";
  }
}
