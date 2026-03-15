import dotenv from "dotenv";
dotenv.config();

import { WDKManager } from "./wdk/WDKManager";
import { LocalCache } from "./storage/LocalCache";
import { OnChainLedger } from "./storage/OnChainLedger";
import { CreditOracle } from "./agents/CreditOracle";
import { LLMNegotiator } from "./agents/LLMNegotiator";
import { RevenueWatcher } from "./agents/RevenueWatcher";
import { YieldOptimizer } from "./agents/YieldOptimizer";
import { LendingAgent } from "./agents/LendingAgent";
import { createDashboard } from "./dashboard/server";

const DEMO_MODE = process.env.DEMO_MODE !== "false";

async function main(): Promise<void> {
  console.log("╔══════════════════════════════════════════════════╗");
  console.log("║   FlowLend — Agent Lending Protocol              ║");
  console.log("║   Tether WDK Hackathon Galáctica 2026           ║");
  console.log(DEMO_MODE
    ? "║   🎭 DEMO MODE — full simulation, no keys needed ║"
    : "║   🔗 REAL MODE — live blockchain integration     ║");
  console.log("╚══════════════════════════════════════════════════╝\n");

  // ── 1. Validate env vars ─────────────────────────────────────────────────────
  const required = ["WDK_MNEMONIC"];
  if (!DEMO_MODE) {
    required.push(
      "WDK_NETWORK", "WDK_CHAIN", "ANTHROPIC_API_KEY",
      "ETH_RPC_URL", "LEDGER_CONTRACT_ADDRESS",
      "USDT_CONTRACT_ADDRESS", "AAVE_V3_POOL", "AAVE_V3_USDT_ATOKEN"
    );
  }
  for (const key of required) {
    if (!process.env[key]) {
      throw new Error(`Missing required env var: ${key}\nCopy .env.example to .env and fill in values.`);
    }
  }

  // ── 2. Infrastructure ────────────────────────────────────────────────────────
  const wdk   = new WDKManager();
  const cache = new LocalCache();
  const poolPrivateKey = await wdk.getPoolPrivateKey();
  const ledger = new OnChainLedger(poolPrivateKey);

  // ── 3. Agents ────────────────────────────────────────────────────────────────
  const oracle     = new CreditOracle(cache, ledger);
  const negotiator = new LLMNegotiator();
  const watcher    = new RevenueWatcher(wdk, cache, ledger, oracle);
  const optimizer  = new YieldOptimizer(wdk, poolPrivateKey);

  const lendingAgent = new LendingAgent(wdk, oracle, negotiator, watcher, optimizer, cache, ledger);

  // ── 4. Initialize ────────────────────────────────────────────────────────────
  await lendingAgent.init();

  // ── 5. Dashboard ─────────────────────────────────────────────────────────────
  const app  = createDashboard(lendingAgent);
  const port = parseInt(process.env.PORT || "3000");

  app.listen(port, () => {
    console.log(`\n[Dashboard] ✅ Open http://localhost:${port}`);
    if (DEMO_MODE) {
      console.log(`[Demo] POST http://localhost:${port}/api/demo/happy-path  — run happy path`);
      console.log(`[Demo] POST http://localhost:${port}/api/demo/default-path — run default path`);
      console.log(`[Demo] POST http://localhost:${port}/api/demo/zk-proof    — generate ZK proof`);
    }
    console.log("");
  });

  // ── 6. Graceful shutdown ─────────────────────────────────────────────────────
  process.on("SIGINT", async () => {
    console.log("\n[FlowLend] Shutting down...");
    optimizer.stop();
    await optimizer.withdrawFromAave().catch(() => {});
    process.exit(0);
  });
}

main().catch((err) => {
  console.error("[FlowLend] Fatal error:", err.message);
  process.exit(1);
});
