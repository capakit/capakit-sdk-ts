import Anthropic from "@anthropic-ai/sdk";

import { CALLER_ORIGIN } from "./internal/runtime.js";
import type { CallerName, WorkloadSdk } from "./index.js";

export function createAnthropicClient(sdk: WorkloadSdk, caller: CallerName): Anthropic {
    return new Anthropic({
        apiKey: "capakit-local",
        baseURL: CALLER_ORIGIN,
        fetch: sdk.caller(caller).fetch,
    });
}
