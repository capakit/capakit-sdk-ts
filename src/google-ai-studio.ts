import { GoogleGenAI } from "@google/genai";

import { CALLER_ORIGIN } from "./internal/runtime.js";
import type { CallerName, WorkloadSdk } from "./index.js";

export function createGoogleAiStudioClient(sdk: WorkloadSdk, caller: CallerName): GoogleGenAI {
    return new GoogleGenAI({
        apiKey: "capakit-local",
        httpOptions: {
            baseUrl: CALLER_ORIGIN,
            apiVersion: "v1beta",
            fetch: sdk.caller(caller).fetch,
        },
    });
}
