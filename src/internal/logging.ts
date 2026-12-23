import { format } from "node:util";

type ConsoleMethod = "debug" | "info" | "log" | "warn" | "error";

const LEVEL_BY_METHOD: Record<ConsoleMethod, "Debug" | "Info" | "Warn" | "Error"> = {
    debug: "Debug",
    info: "Info",
    log: "Info",
    warn: "Warn",
    error: "Error",
};

const METHODS = Object.keys(LEVEL_BY_METHOD) as ConsoleMethod[];

export function installHostConsoleLogging(): () => void {
    const originals = Object.fromEntries(METHODS.map((method) => [method, console[method]]));
    for (const method of METHODS) {
        console[method] = (...args: unknown[]) => {
            const record = {
                v: 1,
                ev: { level: LEVEL_BY_METHOD[method], msg: format(...args), time: Date.now() },
                ctx: { pid: process.pid },
            };
            const stream = method === "warn" || method === "error" ? process.stderr : process.stdout;
            stream.write(`${JSON.stringify(record)}\n`);
        };
    }
    return () => {
        for (const method of METHODS) {
            console[method] = originals[method];
        }
    };
}
