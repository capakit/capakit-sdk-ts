import OpenAI from "openai";

import { CAPAKIT_ORIGIN } from "./internal/http.js";
import type { CallerName, WorkloadSdk } from "./index.js";

export function createOaicClient(sdk: WorkloadSdk, caller: CallerName): OpenAI {
    return new OpenAI({
        apiKey: "capakit-local",
        baseURL: `${CAPAKIT_ORIGIN}/v1`,
        fetch: sdk.caller(caller).fetch,
    });
}
