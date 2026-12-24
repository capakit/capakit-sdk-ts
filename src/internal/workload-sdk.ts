import type {
    Caller,
    CallerName,
    EndpointPath,
    WorkloadSdk,
    WorkloadSdkMount,
    WorkloadSdkOptions,
} from "../index.js";
import { BridgeSecrets, WorkloadBridgeClient } from "./bridge.js";
import { CAPAKIT_ORIGIN, removeSocket, serveHosted } from "./http.js";
import type { HostedServer } from "./http.js";
import { installHostConsoleLogging } from "./logging.js";
import { createCaller, readRuntimeContract } from "./runtime.js";
import type { RuntimeContract } from "./runtime.js";

const HOST_CHECK_INTERVAL_MS = 5000;
const ORPHAN_EXIT_TIMEOUT_MS = 2000;

export class HostedWorkloadSdk implements WorkloadSdk {
    readonly secrets: BridgeSecrets;

    private readonly env: RuntimeContract;
    private readonly bridge: WorkloadBridgeClient;
    private readonly onShutdown?: () => void | Promise<void>;
    private readonly mounts = new Map<EndpointPath, WorkloadSdkMount>();
    private server: HostedServer | null = null;
    private started: Promise<void> | null = null;
    private stopping: Promise<void> | null = null;
    private hostMonitor?: ReturnType<typeof setInterval>;
    private readonly onSignal = () => {
        void this.exitAfterStop();
    };

    constructor(options: WorkloadSdkOptions) {
        this.env = readRuntimeContract();
        this.bridge = new WorkloadBridgeClient(this.env.bridge);
        this.secrets = new BridgeSecrets(this.bridge);
        this.onShutdown = options.onShutdown;
    }

    caller(name: CallerName): Caller {
        return createCaller(this.env.callers, name);
    }

    mount(mount: WorkloadSdkMount): void {
        if (this.mounts.has(mount.endpoint)) {
            throw new Error(`endpoint \`${mount.endpoint}\` is already mounted`);
        }
        this.mounts.set(mount.endpoint, mount);
    }

    hijackConsoleLogging(): () => void {
        return installHostConsoleLogging();
    }

    start(): Promise<void> {
        if (this.stopping) {
            return this.stopping.catch(() => undefined).then(() => this.start());
        }
        this.started ??= this.startOnce().catch(async (error: unknown) => {
            try {
                await this.release();
            } finally {
                this.started = null;
            }
            throw error;
        });
        return this.started;
    }

    stop(): Promise<void> {
        this.stopping ??= this.stopOnce().finally(() => {
            this.stopping = null;
        });
        return this.stopping;
    }

    private async startOnce(): Promise<void> {
        this.server = await serveHosted(this.env.ingress, (request) => this.handleRequest(request));
        await this.bridge.call("workload_ready", null);
        process.once("SIGINT", this.onSignal);
        process.once("SIGTERM", this.onSignal);
        this.hostMonitor = monitorHost(this.env.hostPid, () => {
            console.error("[@capakit/sdk] CapaKit's host process exited; stopping");
            setTimeout(() => process.exit(0), ORPHAN_EXIT_TIMEOUT_MS).unref();
            void this.exitAfterStop();
        });
    }

    private async stopOnce(): Promise<void> {
        await this.started?.catch(() => undefined);
        this.started = null;
        process.off("SIGINT", this.onSignal);
        process.off("SIGTERM", this.onSignal);
        clearInterval(this.hostMonitor);
        this.hostMonitor = undefined;
        try {
            await this.onShutdown?.();
        } finally {
            await this.release();
        }
    }

    private async release(): Promise<void> {
        const server = this.server;
        this.server = null;
        try {
            await server?.close();
        } finally {
            if (this.env.ingress.kind === "uds") {
                await removeSocket(this.env.ingress.path);
            }
        }
    }

    private async exitAfterStop(): Promise<void> {
        try {
            await this.stop();
            process.exit(0);
        } catch (error) {
            console.error("[@capakit/sdk] shutdown failed", error);
            process.exit(1);
        }
    }

    private async handleRequest(request: Request): Promise<Response> {
        const received = new URL(request.url);
        const url = new URL(CAPAKIT_ORIGIN);
        url.pathname = received.pathname;
        url.search = received.search;
        const routed = Array.from(this.mounts.values())
            .flatMap((mount) => {
                const suffix = suffixUnder(url.pathname, mount.endpoint);
                return suffix === undefined ? [] : [{ mount, suffix }];
            })
            .sort((left, right) => right.mount.endpoint.length - left.mount.endpoint.length)[0];
        if (!routed) {
            return Response.json({ error: `no handler is mounted for \`${url.pathname}\`` }, { status: 404 });
        }
        url.pathname = routed.suffix;
        try {
            return await routed.mount.handler(url.href === request.url ? request : new Request(url, request));
        } catch (error) {
            return Response.json(
                { error: error instanceof Error ? error.message : String(error) },
                { status: 500 },
            );
        }
    }
}

function monitorHost(
    hostPid: number | undefined,
    onExit: () => void,
): ReturnType<typeof setInterval> | undefined {
    const parentPid = process.ppid;
    if (hostPid === undefined && parentPid <= 1) {
        return undefined;
    }
    const monitor = setInterval(() => {
        const hostAlive = hostPid === undefined ? process.ppid === parentPid : processExists(hostPid);
        if (!hostAlive) {
            clearInterval(monitor);
            onExit();
        }
    }, HOST_CHECK_INTERVAL_MS);
    monitor.unref();
    return monitor;
}

function processExists(pid: number): boolean {
    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        return (error as NodeJS.ErrnoException).code === "EPERM";
    }
}

function suffixUnder(path: string, endpoint: EndpointPath): string | undefined {
    if (path === endpoint) {
        return "/";
    }
    const base = endpoint.endsWith("/") ? endpoint : `${endpoint}/`;
    return path.startsWith(base) ? `/${path.slice(base.length)}` : undefined;
}
