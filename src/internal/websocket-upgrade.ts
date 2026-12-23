import { createHash, randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { createConnection, type Socket } from "node:net";
import { dirname, join } from "node:path";

import type WebSocket from "ws";

import type { HostedBind } from "../index.js";

const require = createRequire(import.meta.url);
const wsRoot = dirname(require.resolve("ws/package.json"));
const wsModule = require(join(wsRoot, "index.js")) as typeof import("ws");
const WebSocketCtor = (wsModule.WebSocket ?? wsModule) as unknown as RawWebSocketConstructor;
const WEB_SOCKET_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const RAW_WEB_SOCKET_OPTIONS = {
    allowSynchronousEvents: true,
    autoPong: true,
    closeTimeout: 30_000,
    maxBufferedChunks: 1024 * 1024,
    maxFragments: 128 * 1024,
    maxPayload: 100 * 1024 * 1024,
    skipUTF8Validation: false,
};

type RawWebSocket = WebSocket & {
    _isServer: boolean;
    _url: string;
    setSocket(socket: Socket, head: Buffer, options: typeof RAW_WEB_SOCKET_OPTIONS): void;
};

type RawWebSocketConstructor = {
    new(
        address: string | URL | null,
        protocols?: string | string[],
        options?: typeof RAW_WEB_SOCKET_OPTIONS,
    ): RawWebSocket;
};

export function openWebSocket(bind: HostedBind, path: string, signal?: AbortSignal): Promise<WebSocket> {
    signal?.throwIfAborted();
    return new Promise<WebSocket>((resolve, reject) => {
        const socket = connectRawSocket(bind);
        const key = randomBytes(16).toString("base64");
        let received = Buffer.alloc(0);
        const detach = () => {
            signal?.removeEventListener("abort", onAbort);
            socket.off("connect", onConnect).off("data", onData).off("error", fail).off("end", onClose).off("close", onClose);
        };
        const fail = (error: unknown) => {
            detach();
            socket.destroy();
            reject(error);
        };
        const onAbort = () => fail(signal?.reason);
        const onClose = () => fail(new Error("the WebSocket connection closed before its upgrade completed"));
        const onConnect = () => socket.write(rawUpgradeRequest(path, key));
        const onData = (chunk: Buffer) => {
            received = Buffer.concat([received, chunk]);
            const headerEnd = received.indexOf("\r\n\r\n");
            if (headerEnd < 0) {
                return;
            }
            try {
                assertUpgradeAccepted(received.subarray(0, headerEnd).toString("latin1"), key);
            } catch (error) {
                fail(error);
                return;
            }
            detach();
            const webSocket = newRawWebSocket(webSocketUrl(bind, path));
            webSocket.setSocket(socket, received.subarray(headerEnd + 4), RAW_WEB_SOCKET_OPTIONS);
            resolve(webSocket);
        };
        signal?.addEventListener("abort", onAbort, { once: true });
        socket.on("connect", onConnect).on("data", onData).on("error", fail).on("end", onClose).on("close", onClose);
    });
}

function webSocketUrl(bind: HostedBind, path: string): string {
    return bind.kind === "tcp" ? `ws://${bind.host}:${bind.port}${path}` : `ws://localhost${path}`;
}

function connectRawSocket(bind: HostedBind): Socket {
    switch (bind.kind) {
        case "uds":
            return createConnection({ path: bind.path });
        case "named_pipe":
            return createConnection({ path: bind.name });
        case "tcp":
            return createConnection({ host: bind.host, port: bind.port });
    }
}

function newRawWebSocket(url: string): RawWebSocket {
    const webSocket = new WebSocketCtor(
        null as never,
        undefined,
        RAW_WEB_SOCKET_OPTIONS,
    ) as RawWebSocket;
    webSocket._isServer = false;
    webSocket._url = url;
    return webSocket;
}

function rawUpgradeRequest(path: string, key: string): string {
    return [
        `GET ${path} HTTP/1.1`,
        "Host: localhost",
        "Upgrade: websocket",
        "Connection: Upgrade",
        `Sec-WebSocket-Key: ${key}`,
        "Sec-WebSocket-Version: 13",
        "",
        "",
    ].join("\r\n");
}

function assertUpgradeAccepted(responseHead: string, key: string): void {
    const lines = responseHead.split("\r\n");
    const status = lines.shift();
    if (!status?.startsWith("HTTP/1.1 101 ") && !status?.startsWith("HTTP/1.0 101 ")) {
        throw new Error(`unexpected websocket upgrade response: ${status ?? "<empty>"}`);
    }
    const headers = new Map<string, string>();
    for (const line of lines) {
        const separator = line.indexOf(":");
        if (separator > 0) {
            headers.set(
                line.slice(0, separator).trim().toLowerCase(),
                line.slice(separator + 1).trim(),
            );
        }
    }
    const accept = createHash("sha1").update(key + WEB_SOCKET_GUID).digest("base64");
    if (headers.get("upgrade")?.toLowerCase() !== "websocket") {
        throw new Error("invalid websocket upgrade header");
    }
    if (headers.get("sec-websocket-accept") !== accept) {
        throw new Error("invalid websocket accept header");
    }
}
