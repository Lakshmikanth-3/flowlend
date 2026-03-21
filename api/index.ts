import dotenv from "dotenv";
dotenv.config();

import { WDKManager } from "../src/wdk/WDKManager";
import { LocalCache } from "../src/storage/LocalCache";
import { OnChainLedger } from "../src/storage/OnChainLedger";
import { CreditOracle } from "../src/agents/CreditOracle";
import { LLMNegotiator } from "../src/agents/LLMNegotiator";
import { RevenueWatcher } from "../src/agents/RevenueWatcher";
import { YieldOptimizer } from "../src/agents/YieldOptimizer";
import { LendingAgent } from "../src/agents/LendingAgent";
import { createDashboard } from "../src/dashboard/server";

let app: any = null;

export default async function handler(req: any, res: any) {
  if (!app) {
    console.log("[Vercel] Cold start initialization...");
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

    await lendingAgent.init();
    app = createDashboard(lendingAgent);
    console.log("[Vercel] Initialization complete.");
  }
  
  return app(req, res);
}
