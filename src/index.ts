import { WorkloadBridgeClient } from "./internal/bridge.js";
import { readRuntimeContract } from "./internal/runtime.js";
import { HostedWorkloadSdk } from "./internal/workload-sdk.js";

declare const CAPAKIT_BRAND: unique symbol;

type Brand<T, Name extends string> = T & {
    readonly [CAPAKIT_BRAND]: Name;
};

export type EndpointPath = Brand<string, "EndpointPath">;
export type CallerName = Brand<string, "CallerName">;
export type SecretKey = Brand<string, "SecretKey">;

export type HostedBind = Readonly<
    | { kind: "uds"; path: string }
    | { kind: "tcp"; host: string; port: number }
    | { kind: "named_pipe"; name: string }
>;

export type Caller = {
    readonly name: CallerName;
    readonly bind: HostedBind;
    readonly fetch: typeof fetch;
};

export type WorkloadSecrets = {
    resolve(secretKey: SecretKey): Promise<string>;
};

export type EndpointHandler = (request: Request) => Response | Promise<Response>;

export type WorkloadSdkMount = {
    endpoint: EndpointPath;
    handler: EndpointHandler;
};

export type WorkloadSdkOptions = {
    onShutdown?: () => void | Promise<void>;
};

export type WorkloadSdk = {
    readonly secrets: WorkloadSecrets;
    caller(name: CallerName): Caller;
    mount(mount: WorkloadSdkMount): void;
    hijackConsoleLogging(): () => void;
    start(): Promise<void>;
    stop(): Promise<void>;
};

export function createWorkloadSdk(options: WorkloadSdkOptions = {}): WorkloadSdk {
    return new HostedWorkloadSdk(options);
}

export async function reportWorkloadReady(): Promise<void> {
    await new WorkloadBridgeClient(readRuntimeContract().bridge).call("workload_ready", null);
}

export function endpointPath(value: string): EndpointPath {
    if (!/^\/(?:[A-Za-z0-9._~!$&'()*+,;=:@/-]|%[0-9A-Fa-f]{2})*$/.test(value)) {
        throw new Error(
            `endpoint path \`${value}\` must start with \`/\` and contain only URL path characters and percent-encoded bytes`,
        );
    }
    return value as EndpointPath;
}

export function callerName(value: string): CallerName {
    return key(value, "caller name") as CallerName;
}

export function secretKey(value: string): SecretKey {
    return key(value, "secret key") as SecretKey;
}

function key(value: string, kind: string): string {
    if (value.length > 63 || !/^[a-z](?:[a-z0-9_]*[a-z0-9])?$/.test(value)) {
        throw new Error(
            `${kind} \`${value}\` must start with a lowercase ASCII letter, end with a lowercase ASCII letter or digit, contain only lowercase ASCII letters, digits or \`_\`, and be at most 63 bytes`,
        );
    }
    return value;
}
