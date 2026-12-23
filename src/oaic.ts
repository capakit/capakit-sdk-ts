import OpenAI from "openai";

import { CALLER_ORIGIN } from "./internal/runtime.js";
import type { CallerName, WorkloadSdk } from "./index.js";

export function createOaicClient(sdk: WorkloadSdk, caller: CallerName): OpenAI {
    return new OpenAI({
        apiKey: "capakit-local",
        baseURL: `${CALLER_ORIGIN}/v1`,
        fetch: sdk.caller(caller).fetch,
    });
}
