/**
 * DataBot Loop — runs DataBot every 5 minutes looking for jobs
 * Run: npx ts-node agents/databot/loop.ts
 */

import * as dotenv from "dotenv";
dotenv.config();

async function runLoop() {
  console.log("[DataBot Loop] Starting. Will look for jobs every 5 minutes.");
  console.log("[DataBot Loop] Watch dashboard at http://localhost:3000");
  
  while (true) {
    console.log(`\n[DataBot Loop] ${new Date().toLocaleTimeString()} — Checking for jobs...`);
    
    try {
      // Import and run main agent
      const { main } = await import("./index");
      await main();
    } catch (err: any) {
      console.error(`[DataBot Loop] Run failed: ${err.message}`);
    }
    
    console.log("[DataBot Loop] Sleeping for 5 minutes before next job search...");
    await new Promise(r => setTimeout(r, 5 * 60 * 1000));
  }
}

runLoop().catch(console.error);
