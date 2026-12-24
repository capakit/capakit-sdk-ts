import { GoogleGenAI } from "@google/genai";

import { CAPAKIT_ORIGIN } from "./internal/http.js";
import type { CallerName, WorkloadSdk } from "./index.js";

export function createGoogleAiStudioClient(sdk: WorkloadSdk, caller: CallerName): GoogleGenAI {
    return new GoogleGenAI({
        apiKey: "capakit-local",
        httpOptions: {
            baseUrl: CAPAKIT_ORIGIN,
            apiVersion: "v1beta",
            fetch: sdk.caller(caller).fetch,
        },
    });
}
