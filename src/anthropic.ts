import Anthropic from "@anthropic-ai/sdk";

import { CAPAKIT_ORIGIN } from "./internal/http.js";
import type { CallerName, WorkloadSdk } from "./index.js";

export function createAnthropicClient(sdk: WorkloadSdk, caller: CallerName): Anthropic {
    return new Anthropic({
        apiKey: "capakit-local",
        baseURL: CAPAKIT_ORIGIN,
        fetch: sdk.caller(caller).fetch,
    });
}
