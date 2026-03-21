import dotenv from "dotenv";
dotenv.config();

import { WDKManager } from "../src/wdk/WDKManager.js";
import { LocalCache } from "../src/storage/LocalCache.js";
import { OnChainLedger } from "../src/storage/OnChainLedger.js";
import { CreditOracle } from "../src/agents/CreditOracle.js";
import { LLMNegotiator } from "../src/agents/LLMNegotiator.js";
import { RevenueWatcher } from "../src/agents/RevenueWatcher.js";
import { YieldOptimizer } from "../src/agents/YieldOptimizer.js";
import { LendingAgent } from "../src/agents/LendingAgent.js";
import { createDashboard } from "../src/dashboard/server.js";

let app: any = null;

export default async function handler(req: any, res: any) {
  try {
    if (!app) {
      console.log("[Vercel] Cold start initialization...");
      
      // 1. Check Env Vars
      if (!process.env.WDK_MNEMONIC) {
        throw new Error("Missing WDK_MNEMONIC in environment variables.");
      }
      
      console.log("[Vercel] Env check passed. Initializing infrastructure...");
      const wdk = new WDKManager();
      const cache = new LocalCache();
      const poolPrivateKey = await wdk.getPoolPrivateKey();
      const ledger = new OnChainLedger(poolPrivateKey, wdk.getProvider(), wdk);

      const oracle = new CreditOracle(cache, ledger);
      const negotiator = new LLMNegotiator();
      const watcher = new RevenueWatcher(wdk, cache, ledger, oracle);
      const optimizer = new YieldOptimizer(wdk, poolPrivateKey);

      const lendingAgent = new LendingAgent(
        wdk, oracle, negotiator, watcher, optimizer, cache, ledger
      );

      console.log("[Vercel] Infrastructure ready. Initializing agent...");
      await lendingAgent.init();
      
      console.log("[Vercel] Creating dashboard server...");
      app = createDashboard(lendingAgent);
      console.log("[Vercel] Initialization successful.");
    }
    
    return app(req, res);
  } catch (error: any) {
    console.error("[Vercel] Handler Crash:", error.message);
    res.status(500).json({
      error: "Internal Server Error during initialization",
      message: error.message,
      stack: process.env.NODE_ENV === "development" ? error.stack : undefined
    });
  }
}
