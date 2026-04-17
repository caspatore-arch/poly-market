import { spawn } from "node:child_process";
import { BULLPEN_BIN } from "./config.ts";

export interface RunResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  code: number | null;
  parsed?: unknown;
}

export function run(args: string[], timeoutMs = 30_000): Promise<RunResult> {
  return new Promise((resolve) => {
    const child = spawn(BULLPEN_BIN, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.stdout.on("data", (d) => (stdout += d.toString()));
    child.stderr.on("data", (d) => (stderr += d.toString()));
    child.on("close", (code) => {
      clearTimeout(timer);
      const result: RunResult = { ok: code === 0, stdout, stderr, code };
      const trimmed = stdout.trim();
      if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
        try { result.parsed = JSON.parse(trimmed); } catch { /* ignore */ }
      }
      resolve(result);
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({ ok: false, stdout, stderr: stderr + String(err), code: null });
    });
  });
}

export async function json<T = unknown>(args: string[], timeoutMs?: number): Promise<T | null> {
  const r = await run([...args, "--output", "json"], timeoutMs);
  if (!r.ok || r.parsed === undefined) return null;
  return r.parsed as T;
}
