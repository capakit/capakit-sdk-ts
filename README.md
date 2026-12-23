# @capakit/sdk

Official TypeScript SDK for Bun and Node.js 22+ workloads running inside CapaKit.

## Add To A Workload

```sh
bun add @capakit/sdk
```

Add provider packages only for the adapters your workload imports:

| Adapter                         | Packages                                                       |
|---------------------------------|----------------------------------------------------------------|
| `@capakit/sdk/mcp`              | `@modelcontextprotocol/server`, `@modelcontextprotocol/client` |
| `@capakit/sdk/oaic`             | `openai`                                                       |
| `@capakit/sdk/a2a`              | `@a2a-js/sdk`                                                  |
| `@capakit/sdk/anthropic`        | `@anthropic-ai/sdk`                                            |
| `@capakit/sdk/google-ai-studio` | `@google/genai`                                                |
| `@capakit/sdk/websocket`        | `ws`                                                           |

## Basic Workload

```ts
import {createWorkloadSdk, endpointPath} from "@capakit/sdk";

const sdk = createWorkloadSdk();
sdk.hijackConsoleLogging();

sdk.mount({
    endpoint: endpointPath("/http"),
    handler: async () => Response.json({ok: true}),
});

await sdk.start();
```

## MCP Endpoint

```ts
import {createWorkloadSdk, endpointPath} from "@capakit/sdk";
import {mountMcp} from "@capakit/sdk/mcp";
import {McpServer} from "@modelcontextprotocol/server";

const sdk = createWorkloadSdk();
sdk.hijackConsoleLogging();

mountMcp(sdk, {
    endpoint: endpointPath("/mcp"),
    createServer: () => {
        const server = new McpServer({
            name: process.env.CAPAKIT_WORKLOAD_KEY ?? "hello",
            version: "0.1.0",
        });
        server.registerTool(
            "hello-world",
            {description: "Return a hello world response."},
            async () => ({
                content: [{type: "text", text: "hello world"}],
                structuredContent: {text: "hello world"},
            }),
        );
        return server;
    },
});

await sdk.start();
```

## Call By Name

`sdk.caller(callerName(name))` returns the caller a command declares with `--call=...,name=<name>`. Request paths are relative to
the target endpoint.

```ts
import {callerName, createWorkloadSdk} from "@capakit/sdk";
import {createOaicClient} from "@capakit/sdk/oaic";

const sdk = createWorkloadSdk();
const results = await (await sdk.caller(callerName("search")).fetch("/?q=pear")).json();
const openai = createOaicClient(sdk, callerName("openai"));
```
