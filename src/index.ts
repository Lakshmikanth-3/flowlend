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

async function main(): Promise<void> {
  console.log("╔══════════════════════════════════════════╗");
  console.log("║   FlowLend — Agent Lending Protocol      ║");
  console.log("║   Tether WDK Hackathon 2026              ║");
  console.log("╚══════════════════════════════════════════╝\n");

  // ── 1. Validate all required env vars before doing anything ──────────────────
  const required = [
    "WDK_MNEMONIC",
    "WDK_NETWORK",
    "WDK_CHAIN",
    "GROQ_API_KEY",
    "ETH_RPC_URL",
    "ETH_PRICE_USD",
    "MIN_LOAN_AMOUNT",
    "MAX_LOAN_AMOUNT",
    "MIN_CREDIT_SCORE",
    "RISK_RESERVE_PERCENT",
    "YIELD_DEPLOY_THRESHOLD",
    "SCORE_REPAY_WEIGHT",
    "SCORE_CONSEC_WEIGHT",
    "SCORE_TASK_WEIGHT",
    "SCORE_LATE_WEIGHT",
    "SCORE_DEFAULT_WEIGHT",
    "LEDGER_CONTRACT_ADDRESS",
    "USDT_CONTRACT_ADDRESS",
    "AAVE_V3_POOL",
    // "AAVE_V3_USDT_ATOKEN", // Disabled - invalid address on Base Sepolia
    "PORT",
  ];

  for (const key of required) {
    if (!process.env[key]) {
      throw new Error(
        `Missing required environment variable: ${key}\n` +
        `Copy .env.example to .env and fill in all values.`
      );
    }
  }

  // ── 2. Infrastructure ──────────────────────────────────────────────────────
  const wdk = new WDKManager();
  const cache = new LocalCache();

  // Derive pool private key from WDK mnemonic — no hardcoded keys anywhere
  const poolPrivateKey = await wdk.getPoolPrivateKey();
  const ledger = new OnChainLedger(poolPrivateKey, wdk.getProvider(), wdk);

  // ── 3. Build agents ────────────────────────────────────────────────────────
  const oracle = new CreditOracle(cache, ledger);
  const negotiator = new LLMNegotiator();
  const watcher = new RevenueWatcher(wdk, cache, ledger, oracle);
  const optimizer = new YieldOptimizer(wdk, poolPrivateKey);

  const lendingAgent = new LendingAgent(
    wdk, oracle, negotiator, watcher, optimizer, cache, ledger
  );

  // ── 4. Initialize ──────────────────────────────────────────────────────────
  await lendingAgent.init();

  // ── 5. Crash recovery: resume all active loan watchers ────────────────────
  const activeLoans = cache.getActiveLoans();
  if (activeLoans.length > 0) {
    console.log(`[Recovery] ${activeLoans.length} active loan(s) found — resuming watchers...`);
    for (const loan of activeLoans) {
      try {
        if (Date.now() > loan.dueBy) {
          // Deadline passed while process was down — evaluate immediately
          console.log(`[Recovery] Loan ${loan.loanId} deadline passed during downtime. Evaluating now...`);
          await watcher.checkDeadlineNow(loan);
        } else {
          // Deadline still in the future — resume watching
          watcher.startWatching(loan);
          console.log(`[Recovery] Resumed watcher for ${loan.loanId}`);
        }
      } catch (recoveryErr: any) {
        console.error(`[Recovery] Failed to restore watcher for ${loan.loanId}:`, recoveryErr.message);
      }
    }
    console.log(`[Recovery] All watchers restored.`);
  }

  // ── 5. Start dashboard ────────────────────────────────────────────────────
  const app = createDashboard(lendingAgent);
  const port = parseInt(process.env.PORT!);

  app.listen(port, () => {
    console.log(`\n[Dashboard] Open http://localhost:${port}`);
    console.log("[FlowLend] All 5 agents running. Ready for loan requests.\n");
  });

  // ── 6. Graceful shutdown ───────────────────────────────────────────────────
  process.on("SIGINT", async () => {
    console.log("\n[FlowLend] Shutting down...");
    // optimizer.stop();
    // await optimizer.withdrawFromAave().catch(() => {});
    process.exit(0);
  });
}

main().catch((err) => {
  console.error("[FlowLend] Fatal error:", err.message);
  process.exit(1);
});
