import type { HostedBind, SecretKey, WorkloadSecrets } from "../index.js";
import { CAPAKIT_ORIGIN, createHostedFetch } from "./http.js";

const BRIDGE_CONTENT_TYPE = "application/x-capakit-workload-bridge-jsonl";

export class WorkloadBridgeClient {
    private nextId = 1;
    private readonly hostedFetch: typeof fetch;

    constructor(bind: HostedBind) {
        this.hostedFetch = createHostedFetch(bind);
    }

    async call<Result>(op: string, params: unknown): Promise<Result> {
        const id = String(this.nextId++);
        const response = await this.hostedFetch(`${CAPAKIT_ORIGIN}/rpc`, {
            method: "POST",
            headers: { "content-type": BRIDGE_CONTENT_TYPE },
            body: `${JSON.stringify({ id, op, params })}\n`,
        });
        const contentType = response.headers.get("content-type")?.split(";")[0]?.trim();
        if (response.status !== 200 || contentType !== BRIDGE_CONTENT_TYPE) {
            throw new Error(
                `workload bridge answered \`${op}\` with status ${response.status} and content type \`${contentType}\``,
            );
        }
        const reply = JSON.parse((await response.text()).trim()) as {
            id?: unknown;
            ok?: unknown;
            error?: unknown;
        };
        if (reply.id !== id) {
            throw new Error(`workload bridge answered \`${op}\` with response id \`${String(reply.id)}\``);
        }
        if ("error" in reply) {
            throw new Error(bridgeErrorMessage(op, reply.error), { cause: reply.error });
        }
        return reply.ok as Result;
    }
}

function bridgeErrorMessage(op: string, error: unknown): string {
    if (error && typeof error === "object" && "message" in error) {
        return String(error.message);
    }
    return `workload bridge failed \`${op}\`: ${JSON.stringify(error)}`;
}

export class BridgeSecrets implements WorkloadSecrets {
    constructor(private readonly bridge: WorkloadBridgeClient) {}

    async resolve(secretKey: SecretKey): Promise<string> {
        const result = await this.bridge.call<{ value: string }>("resolve_secret", {
            secret_key: secretKey,
        });
        return result.value;
    }
}
