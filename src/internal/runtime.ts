import type { Caller, CallerName, HostedBind } from "../index.js";
import { createHostedFetch } from "./http.js";

export const CALLER_ORIGIN = "http://capakit.local";

const RUNTIME_ENV = {
    bridge: "CAPAKIT_SDK_BRIDGE",
    callers: "CAPAKIT_SDK_CALLERS",
    hostPid: "CAPAKIT_SDK_HOST_PID",
    ingress: "CAPAKIT_SDK_INGRESS",
} as const;

export type RuntimeContract = {
    ingress: HostedBind;
    bridge: HostedBind;
    hostPid?: number;
    callers: Readonly<Record<string, HostedBind>>;
};

export function readRuntimeContract(env: NodeJS.ProcessEnv = process.env): RuntimeContract {
    const hostPid = env[RUNTIME_ENV.hostPid];
    return {
        ingress: runtimeJson<HostedBind>(env, RUNTIME_ENV.ingress),
        bridge: runtimeJson<HostedBind>(env, RUNTIME_ENV.bridge),
        hostPid: hostPid === undefined ? undefined : Number(hostPid),
        callers: runtimeJson<Record<string, HostedBind>>(env, RUNTIME_ENV.callers, "{}"),
    };
}

export function createCaller(
    callers: Readonly<Record<string, HostedBind>>,
    name: CallerName,
): Caller {
    if (!Object.hasOwn(callers, name)) {
        throw new Error(
            `caller \`${name}\` is not declared; add \`--call=...,name=${name}\` to the command`,
        );
    }
    const bind = callers[name];
    const hostedFetch = createHostedFetch(bind);
    return {
        name,
        bind,
        fetch: (input, init) =>
            hostedFetch(input instanceof Request ? input : new URL(input, CALLER_ORIGIN), init),
    };
}

function runtimeJson<T>(env: NodeJS.ProcessEnv, key: string, fallback?: string): T {
    const value = env[key] ?? fallback;
    if (value === undefined) {
        throw new Error(`${key} is not set; the workload must run under CapaKit`);
    }
    return JSON.parse(value, (_key, parsed: unknown) =>
        typeof parsed === "object" && parsed !== null ? Object.freeze(parsed) : parsed,
    ) as T;
}
