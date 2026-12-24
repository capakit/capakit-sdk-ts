import {
    A2A_VERSION_HEADER,
    AGENT_CARD_PATH,
    Extensions,
    HTTP_EXTENSION_HEADER,
} from "@a2a-js/sdk";
import type { AgentCard } from "@a2a-js/sdk";
import {
    Client,
    ClientFactory,
    ClientFactoryOptions,
    DefaultAgentCardResolver,
    JsonRpcTransportFactory,
} from "@a2a-js/sdk/client";
import {
    DefaultRequestHandler,
    InMemoryTaskStore,
    JsonRpcTransportHandler,
    defaultServerCallContextBuilder,
} from "@a2a-js/sdk/server";
import type {
    AgentExecutor,
    TaskStore,
} from "@a2a-js/sdk/server";

import type {
    CallerName,
    EndpointHandler,
    EndpointPath,
    WorkloadSdk,
} from "./index.js";
import { CAPAKIT_ORIGIN } from "./internal/http.js";

const AGENT_CARD_SUFFIX = `/${AGENT_CARD_PATH}`;

export type A2aMountOptions = {
    endpoint: EndpointPath;
    agentCard: AgentCard;
    executor: AgentExecutor;
    taskStore?: TaskStore;
};

export async function createA2aClient(
    sdk: WorkloadSdk,
    caller: CallerName,
): Promise<Client> {
    const fetchImpl = sdk.caller(caller).fetch;
    const card = await new DefaultAgentCardResolver({ fetchImpl }).resolve(CAPAKIT_ORIGIN, AGENT_CARD_SUFFIX);
    const factory = new ClientFactory(
        ClientFactoryOptions.createFrom(ClientFactoryOptions.default, {
            transports: [new JsonRpcTransportFactory({ fetchImpl })],
        }),
    );
    return await factory.createFromAgentCard({
        ...card,
        supportedInterfaces: card.supportedInterfaces.map((agentInterface) => ({
            ...agentInterface,
            url: CAPAKIT_ORIGIN,
        })),
    });
}

export function mountA2a(sdk: WorkloadSdk, options: A2aMountOptions): void {
    sdk.mount({ endpoint: options.endpoint, handler: a2aHandler(options) });
}

function a2aHandler(options: A2aMountOptions): EndpointHandler {
    const requestHandler = new DefaultRequestHandler(
        options.agentCard,
        options.taskStore ?? new InMemoryTaskStore(),
        options.executor,
    );
    const jsonRpc = new JsonRpcTransportHandler(requestHandler);

    return async (request) => {
        if (
            request.method === "GET" &&
            new URL(request.url).pathname === AGENT_CARD_SUFFIX
        ) {
            return Response.json(await requestHandler.getAgentCard());
        }

        if (request.method !== "POST") {
            return new Response(null, { status: 405, headers: { allow: "GET, POST" } });
        }

        let payload: unknown;
        try {
            payload = await request.json();
        } catch {
            return Response.json(
                { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } },
                { status: 400 },
            );
        }

        const context = defaultServerCallContextBuilder({
            extensions: Extensions.parseServiceParameter(
                request.headers.get(HTTP_EXTENSION_HEADER) ?? undefined,
            ),
            user: undefined,
            headers: Object.fromEntries(request.headers),
            requestedVersion: request.headers.get(A2A_VERSION_HEADER) ?? undefined,
        });
        const result = await jsonRpc.handle(payload as Record<string, unknown>, context);
        if (isAsyncIterable(result)) {
            return eventStreamResponse(result);
        }
        return Response.json(result);
    };
}

function eventStreamResponse(events: AsyncIterable<unknown>): Response {
    const encoder = new TextEncoder();
    const iterator = events[Symbol.asyncIterator]();
    return new Response(
        new ReadableStream<Uint8Array>({
            async pull(controller) {
                const next = await iterator.next();
                if (next.done) {
                    controller.close();
                    return;
                }
                controller.enqueue(encoder.encode(`data: ${JSON.stringify(next.value)}\n\n`));
            },
            async cancel() {
                await iterator.return?.();
            },
        }),
        { headers: { "content-type": "text/event-stream" } },
    );
}

function isAsyncIterable<T>(value: unknown): value is AsyncIterable<T> {
    return (
        typeof value === "object" &&
        value !== null &&
        Symbol.asyncIterator in value
    );
}

