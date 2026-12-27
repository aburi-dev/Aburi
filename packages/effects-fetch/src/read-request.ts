import type { Confidence } from "@aburi/types"
import type { DescribedRequest } from "./request"

/** A request a reader of the plugin places. */
export interface ReadRequest extends DescribedRequest {
  readonly confidence: Confidence
  /** The request opens a WebSocket. */
  readonly webSocket?: boolean
}
