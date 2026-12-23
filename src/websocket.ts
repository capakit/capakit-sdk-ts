import type WebSocket from "ws";

import type { CallerName, WorkloadSdk } from "./index.js";
import { openWebSocket } from "./internal/websocket-upgrade.js";

export type WebSocketOptions = {
    signal?: AbortSignal;
};

export async function connectWebSocket(
    sdk: WorkloadSdk,
    caller: CallerName,
    options: WebSocketOptions = {},
): Promise<WebSocket> {
    return await openWebSocket(sdk.caller(caller).bind, "/", options.signal);
}
