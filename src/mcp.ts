import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createMcpHandler } from "@modelcontextprotocol/server";
import type { McpServerFactory } from "@modelcontextprotocol/server";

import { CALLER_ORIGIN } from "./internal/runtime.js";
import type { CallerName, EndpointPath, WorkloadSdk } from "./index.js";

export type MountMcpOptions = {
    endpoint: EndpointPath;
    createServer: McpServerFactory;
};

export type McpClientOptions = {
    timeoutMs?: number;
};

export async function createMcpClient(
    sdk: WorkloadSdk,
    caller: CallerName,
    options: McpClientOptions = {},
): Promise<Client> {
    const client = new Client(
        { name: "@capakit/sdk", version: "1" },
        { versionNegotiation: { mode: "auto" } },
    );
    const transport = new StreamableHTTPClientTransport(new URL(CALLER_ORIGIN), {
        fetch: sdk.caller(caller).fetch,
    });
    await client.connect(transport, { timeout: options.timeoutMs });
    return client;
}

export function mountMcp(sdk: WorkloadSdk, options: MountMcpOptions): void {
    const handler = createMcpHandler(options.createServer);
    sdk.mount({
        endpoint: options.endpoint,
        handler: (request) => handler.fetch(request),
    });
}
