import { createServer, request as requestHttp } from "node:http";
import type {
    IncomingHttpHeaders,
    IncomingMessage,
    OutgoingHttpHeaders,
    RequestOptions,
    Server as HttpServer,
    ServerResponse,
} from "node:http";
import { unlink } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";

import type { HostedBind } from "../index.js";

export const CAPAKIT_ORIGIN = "http://capakit.local";

const NULL_BODY_STATUSES = new Set([101, 103, 204, 205, 304]);

type HostedHandler = (request: Request) => Promise<Response>;

export type HostedServer = {
    close(): Promise<void>;
};

type BunServer = {
    stop(closeActiveConnections: boolean): Promise<void>;
};

type BunRuntime = {
    serve(
        options: ({ unix: string } | { hostname: string; port: number }) & {
            idleTimeout: number;
            fetch: HostedHandler;
            error: (error: Error) => Response;
        },
    ): BunServer;
};

export async function serveHosted(bind: HostedBind, handler: HostedHandler): Promise<HostedServer> {
    if (bind.kind === "uds") {
        await removeSocket(bind.path);
    }
    const bun = (globalThis as { Bun?: BunRuntime }).Bun;
    return bun === undefined || bind.kind === "named_pipe"
        ? await serveWithNode(bind, handler)
        : serveWithBun(bun, bind, handler);
}

function serveWithBun(
    bun: BunRuntime,
    bind: Exclude<HostedBind, { kind: "named_pipe" }>,
    handler: HostedHandler,
): HostedServer {
    const server = bun.serve({
        ...(bind.kind === "tcp" ? { hostname: bind.host, port: bind.port } : { unix: bind.path }),
        idleTimeout: 0,
        fetch: handler,
        error: (error) =>
            new Response(error.message, { status: 500, headers: { "content-type": "text/plain; charset=utf-8" } }),
    });
    return { close: () => server.stop(true) };
}

async function serveWithNode(bind: HostedBind, handler: HostedHandler): Promise<HostedServer> {
    const server = createServer((request, response) => {
        void serve(request, response, handler);
    });
    await listen(server, bind);
    return { close: () => closeServer(server) };
}

async function listen(server: HttpServer, bind: HostedBind): Promise<void> {
    await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        const listening = () => {
            server.off("error", reject);
            resolve();
        };
        switch (bind.kind) {
            case "uds":
                server.listen(bind.path, listening);
                return;
            case "named_pipe":
                server.listen(bind.name, listening);
                return;
            case "tcp":
                server.listen(bind.port, bind.host, listening);
                return;
        }
    });
}

async function closeServer(server: HttpServer): Promise<void> {
    await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
    });
}

export async function removeSocket(path: string): Promise<void> {
    try {
        await unlink(path);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
            throw error;
        }
    }
}

export function createHostedFetch(bind: HostedBind): typeof fetch {
    return async (input, init) => {
        const request = new Request(input, init);
        const body = request.body ? Buffer.from(await request.arrayBuffer()) : null;
        request.signal.throwIfAborted();
        return await send(bind, request, body);
    };
}

async function serve(
    incoming: IncomingMessage,
    outgoing: ServerResponse,
    handler: HostedHandler,
): Promise<void> {
    const exchange = new AbortController();
    const disconnected = () => exchange.abort(new Error("the client disconnected"));
    incoming.socket.once("close", disconnected);
    try {
        const method = incoming.method ?? "GET";
        const body = method === "GET" || method === "HEAD" ? undefined : await readBody(incoming);
        const response = await handler(
            new Request(`${CAPAKIT_ORIGIN}${incoming.url ?? "/"}`, {
                method,
                headers: nodeHeadersToWeb(incoming.headers),
                body,
                signal: exchange.signal,
            }),
        );
        if (exchange.signal.aborted) {
            await response.body?.cancel();
            return;
        }
        outgoing.writeHead(response.status, response.statusText, webHeadersToNode(response.headers));
        if (!response.body) {
            outgoing.end();
            return;
        }
        await pipeline(Readable.fromWeb(response.body as NodeReadableStream<Uint8Array>), outgoing, {
            signal: exchange.signal,
        });
    } catch (error) {
        if (exchange.signal.aborted) {
            return;
        }
        if (outgoing.headersSent) {
            outgoing.destroy();
            return;
        }
        outgoing.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
        outgoing.end(error instanceof Error ? error.message : String(error));
    } finally {
        incoming.socket.off("close", disconnected);
    }
}

function send(bind: HostedBind, request: Request, body: Buffer | null): Promise<Response> {
    return new Promise<Response>((resolve, reject) => {
        const url = new URL(request.url);
        const headers = webHeadersToNode(request.headers);
        if (body && headers["content-length"] === undefined) {
            headers["content-length"] = String(body.length);
        }
        const outgoing = requestHttp(
            { ...bindRequestOptions(bind), method: request.method, path: `${url.pathname}${url.search}`, headers },
            (incoming) => {
                try {
                    const status = incoming.statusCode ?? 200;
                    const bodyless = request.method === "HEAD" || NULL_BODY_STATUSES.has(status);
                    if (bodyless) {
                        incoming.resume();
                    }
                    resolve(
                        new Response(bodyless ? null : (Readable.toWeb(incoming) as ReadableStream<Uint8Array>), {
                            status,
                            statusText: incoming.statusMessage,
                            headers: nodeHeadersToWeb(incoming.headers),
                        }),
                    );
                } catch (error) {
                    incoming.destroy();
                    reject(error);
                }
            },
        );
        outgoing.on("error", reject);
        const abort = () => {
            reject(request.signal.reason);
            outgoing.destroy(request.signal.reason);
        };
        request.signal.addEventListener("abort", abort, { once: true });
        outgoing.on("close", () => request.signal.removeEventListener("abort", abort));
        outgoing.end(body ?? undefined);
    });
}

function bindRequestOptions(bind: HostedBind): RequestOptions {
    switch (bind.kind) {
        case "uds":
            return { socketPath: bind.path, host: "localhost" };
        case "named_pipe":
            return { socketPath: bind.name, host: "localhost" };
        case "tcp":
            return { host: bind.host, port: bind.port };
    }
}

async function readBody(incoming: IncomingMessage): Promise<Blob> {
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    for await (const chunk of incoming) {
        chunks.push(chunk);
    }
    return new Blob(chunks);
}

function webHeadersToNode(headers: Headers): OutgoingHttpHeaders {
    const node: OutgoingHttpHeaders = Object.fromEntries(headers);
    const cookies = headers.getSetCookie();
    if (cookies.length > 0) {
        node["set-cookie"] = cookies;
    }
    return node;
}

function nodeHeadersToWeb(headers: IncomingHttpHeaders): Headers {
    const web = new Headers();
    for (const [name, value] of Object.entries(headers)) {
        for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) {
            web.append(name, item);
        }
    }
    return web;
}
