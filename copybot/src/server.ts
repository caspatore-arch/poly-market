import { createServer, IncomingMessage, ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { spawn, ChildProcess } from "node:child_process";
import { extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";

import { loadTrades } from "./state.ts";
import { json } from "./bullpen.ts";
import { DASHBOARD_PORT, ROOT } from "./config.ts";

const PUBLIC_DIR = resolve(ROOT, "public");
const BOT_ENTRY = resolve(dirname(fileURLToPath(import.meta.url)), "bot.ts");

let botProcess: ChildProcess | null = null;
let botStartedAt: number | null = null;

interface Position {
  market_slug?: string;
  slug?: string;
  market?: { slug?: string; title?: string };
  title?: string;
  outcome?: string;
  outcome_name?: string;
  shares?: number;
  size?: number;
  cost_basis?: number;
  cost?: number;
  current_value?: number;
  value?: number;
  realized_pnl?: number;
  pnl?: number;
  status?: string;
  resolved?: boolean;
  redeemable?: boolean;
}

interface PositionsCache {
  ts: number;
  active: Position[];
  closed: Position[];
}

let posCache: PositionsCache | null = null;

async function getPositions(): Promise<PositionsCache> {
  if (posCache && Date.now() - posCache.ts < 10_000) return posCache;
  const [activeRaw, closedRaw] = await Promise.all([
    json<unknown>(["polymarket", "positions"]),
    json<unknown>(["polymarket", "positions", "--closed"]),
  ]);
  const flatten = (d: unknown): Position[] => {
    if (!d) return [];
    if (Array.isArray(d)) return d as Position[];
    return (d as { positions?: Position[] }).positions ?? [];
  };
  posCache = { ts: Date.now(), active: flatten(activeRaw), closed: flatten(closedRaw) };
  return posCache;
}

function slugOf(p: Position): string | undefined {
  return p.market_slug ?? p.slug ?? p.market?.slug;
}

function outcomeOf(p: Position): string | undefined {
  return p.outcome ?? p.outcome_name;
}

function pnlOf(p: Position): number {
  if (typeof p.pnl === "number") return p.pnl;
  if (typeof p.realized_pnl === "number") return p.realized_pnl;
  const val = p.current_value ?? p.value ?? 0;
  const cost = p.cost_basis ?? p.cost ?? 0;
  return val - cost;
}

async function computeState() {
  const trades = await loadTrades();
  const executed = trades.filter((t) => t.status === "executed");
  const failed = trades.filter((t) => t.status === "failed").length;
  const skipped = trades.filter((t) => t.status === "skipped").length;

  let positions: PositionsCache;
  let positionsError: string | null = null;
  try {
    positions = await getPositions();
  } catch (err) {
    positions = { ts: Date.now(), active: [], closed: [] };
    positionsError = String(err);
  }

  const key = (slug: string, outcome: string) => `${slug}|${outcome.toLowerCase()}`;
  const ourKeys = new Set(
    executed
      .filter((t) => t.action === "buy")
      .map((t) => key(t.market_slug, t.outcome))
  );

  let winners = 0;
  let losers = 0;
  let realized = 0;
  let unrealized = 0;

  for (const p of positions.closed) {
    const slug = slugOf(p);
    const outcome = outcomeOf(p);
    if (!slug || !outcome) continue;
    if (!ourKeys.has(key(slug, outcome))) continue;
    const pnl = pnlOf(p);
    realized += pnl;
    if (pnl > 0) winners++;
    else if (pnl < 0) losers++;
  }

  for (const p of positions.active) {
    const slug = slugOf(p);
    const outcome = outcomeOf(p);
    if (!slug || !outcome) continue;
    if (!ourKeys.has(key(slug, outcome))) continue;
    unrealized += pnlOf(p);
  }

  const decided = winners + losers;
  const winRate = decided > 0 ? winners / decided : null;

  return {
    running: botProcess !== null && botProcess.exitCode === null,
    pid: botProcess?.pid ?? null,
    started_at: botStartedAt,
    totals: {
      trades_logged: trades.length,
      executed: executed.length,
      failed,
      skipped,
      winners,
      losers,
      win_rate: winRate,
      realized_pnl: Number(realized.toFixed(2)),
      unrealized_pnl: Number(unrealized.toFixed(2)),
      total_pnl: Number((realized + unrealized).toFixed(2)),
    },
    positions_error: positionsError,
    trades: trades.slice(-100).reverse(),
    active_positions: positions.active.length,
  };
}

function startBot() {
  if (botProcess && botProcess.exitCode === null) return;
  botProcess = spawn("npx", ["tsx", BOT_ENTRY], {
    cwd: ROOT,
    stdio: ["ignore", "inherit", "inherit"],
    env: process.env,
  });
  botStartedAt = Date.now();
  botProcess.on("exit", () => {
    botStartedAt = null;
  });
}

function stopBot() {
  if (!botProcess) return;
  botProcess.kill("SIGTERM");
  setTimeout(() => botProcess?.kill("SIGKILL"), 3000);
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
};

async function serveStatic(req: IncomingMessage, res: ServerResponse) {
  const urlPath = req.url === "/" ? "/index.html" : (req.url ?? "/");
  const filePath = resolve(PUBLIC_DIR, "." + urlPath);
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403).end("forbidden");
    return;
  }
  try {
    const body = await readFile(filePath);
    res.writeHead(200, { "Content-Type": MIME[extname(filePath)] ?? "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404).end("not found");
  }
}

function sendJson(res: ServerResponse, status: number, value: unknown) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(value));
}

const server = createServer(async (req, res) => {
  try {
    if (req.url === "/api/state") {
      sendJson(res, 200, await computeState());
      return;
    }
    if (req.url === "/api/start" && req.method === "POST") {
      startBot();
      sendJson(res, 200, { running: true, pid: botProcess?.pid ?? null });
      return;
    }
    if (req.url === "/api/stop" && req.method === "POST") {
      stopBot();
      sendJson(res, 200, { running: false });
      return;
    }
    await serveStatic(req, res);
  } catch (err) {
    sendJson(res, 500, { error: String(err) });
  }
});

process.on("SIGINT", () => { stopBot(); process.exit(0); });
process.on("SIGTERM", () => { stopBot(); process.exit(0); });

server.listen(DASHBOARD_PORT, () => {
  console.log(`copybot dashboard → http://localhost:${DASHBOARD_PORT}`);
});
