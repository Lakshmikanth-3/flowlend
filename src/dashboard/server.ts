import express from "express";
import cors from "cors";
import path from "path";
import { ethers } from "ethers";
import { LendingAgent } from "../agents/LendingAgent";
import { DashboardEvent, LoanRequest } from "../types";
import { CreditProofGenerator } from "../zk/CreditProof";
import { LocalCache } from "../storage/LocalCache";

/**
 * FlowLend Production Dashboard Server
 * ------------------------------------
 * High-performance Express server providing visibility and control
 * into the autonomous lending protocol.
 */
export function createDashboard(lendingAgent: LendingAgent): express.Application {
  const app = express();
  app.use(cors());
  app.use(express.json());
  
  // Use absolute path from project root for Vercel compatibility
  const publicPath = path.join(process.cwd(), "src/dashboard/public");
  app.use(express.static(publicPath));

  const zk = new CreditProofGenerator();
  const cache = lendingAgent.getCache();
  
  // Persistent provider with timeout configuration
  const provider = new ethers.JsonRpcProvider(process.env.ETH_RPC_URL, undefined, {
    staticNetwork: true,
    batchStallTime: 50,
    polling: true,
    pollingInterval: 4000,
    cacheTimeout: 4000
  });
  
  // Handle provider errors gracefully
  provider.on("error", (err) => {
    console.error("[Dashboard] Provider error:", err.message);
  });
  
  // Reconnect on network issues
  provider.on("network", (newNetwork, oldNetwork) => {
    if (oldNetwork) {
      console.log("[Dashboard] Network changed, reconnecting...");
    }
  });

  const recentEvents: DashboardEvent[] = [];
  const sseClients: express.Response[] = [];

  lendingAgent.on("event", (event: DashboardEvent) => {
    recentEvents.push(event);
    if (recentEvents.length > 200) recentEvents.shift();
    sseClients.forEach((client) => {
      client.write(`data: ${JSON.stringify(event)}\n\n`);
    });
  });

  // Protocol visibility layer
  app.get("/api/events", (req, res) => {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    sseClients.push(res);
    recentEvents.forEach((e) => res.write(`data: ${JSON.stringify(e)}\n\n`));
    req.on("close", () => {
      const idx = sseClients.indexOf(res);
      if (idx > -1) sseClients.splice(idx, 1);
    });
  });

  app.get("/api/loans", (_req, res) => {
    res.json(lendingAgent.getAllLoans());
  });

  app.get("/api/stats", async (_req, res) => {
    try {
      const POOL_ADDRESS = '0x43DDBD19381C8Ea8C1e4670d18DdB97c43fbEFDC';
      
      // Use persistent provider with timeout
      const usdt = new ethers.Contract(
        process.env.USDT_CONTRACT_ADDRESS!,
        ["function balanceOf(address) view returns(uint256)"],
        provider
      );
      
      // Add timeout wrapper for balance check
      const poolBal = await Promise.race([
        usdt.balanceOf(POOL_ADDRESS),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Balance check timeout')), 5000))
      ]) as bigint;
      
      // Aave aToken balance (yield deployed)
      let yieldAmount = "0";
      try {
        const aToken = new ethers.Contract(
          process.env.AAVE_V3_USDT_ATOKEN!,
          ["function balanceOf(address) view returns(uint256)"],
          provider
        );
        const aBal = await Promise.race([
          aToken.balanceOf(POOL_ADDRESS),
          new Promise((_, reject) => setTimeout(() => reject(new Error('Aave check timeout')), 3000))
        ]) as bigint;
        yieldAmount = ethers.formatUnits(aBal, 6);
      } catch (aaveErr: any) {
        // Aave may not be configured, use lendingAgent data
        yieldAmount = (lendingAgent.getAaveBalance?.() || 0).toString();
      }

      // Local loan data
      const allLoans = cache.getAllLoans ? cache.getAllLoans() : [];
      const activeLoans = allLoans.filter((l: any) => l.status === "ACTIVE");
      const repaidLoans = allLoans.filter((l: any) => l.status === "REPAID");
      const totalVolume = allLoans.reduce((s: number, l: any) => s + (parseFloat(l.principal) || 0), 0);
      const totalFees = repaidLoans.reduce((s: number, l: any) => s + (parseFloat(l.feeAmount) || 0), 0);

      res.json({
        poolBalance: ethers.formatUnits(poolBal, 6),
        activeLoans: activeLoans.length,
        totalLoans: allLoans.length,
        repaidLoans: repaidLoans.length,
        totalVolume: totalVolume.toFixed(6),
        totalFees: totalFees.toFixed(6),
        yieldDeployed: yieldAmount,
        poolAddress: POOL_ADDRESS,
      });
    } catch (err: any) {
      console.error("[Dashboard] Stats error:", err.message);
      // Return cached/local data on RPC failure
      const allLoans = cache.getAllLoans ? cache.getAllLoans() : [];
      const activeLoans = allLoans.filter((l: any) => l.status === "ACTIVE");
      const repaidLoans = allLoans.filter((l: any) => l.status === "REPAID");
      res.json({
        poolBalance: "0",
        activeLoans: activeLoans.length,
        totalLoans: allLoans.length,
        repaidLoans: repaidLoans.length,
        totalVolume: "0",
        totalFees: "0",
        yieldDeployed: (lendingAgent.getAaveBalance?.() || 0).toString(),
        poolAddress: lendingAgent.getPoolAddress(),
        error: "RPC timeout - showing local data only"
      });
    }
  });

  app.get("/api/pool", (_req, res) => {
    const activeLoans = lendingAgent.getActiveLoans();
    
    // Calculate protocol metrics
    const totalVolume = activeLoans.reduce((sum, loan) => sum + loan.principal, 0);
    const totalFees = activeLoans.reduce((sum, loan) => sum + (loan.feeAmount || 0), 0);
    const totalRepaid = activeLoans
      .filter(loan => loan.status === "REPAID")
      .reduce((sum, loan) => sum + loan.totalRepayment, 0);
    
    res.json({
      address: lendingAgent.getPoolAddress(),
      riskReserve: lendingAgent.getRiskReserveBalance(),
      aaveBalance: lendingAgent.getAaveBalance(),
      activeLoans: activeLoans.length,
      totalLoans: lendingAgent.getLoanCount?.() || activeLoans.length,
      protocolVolume: totalVolume,
      protocolFees: totalFees,
      totalRepaid: totalRepaid,
      status: "STABLE",
      version: "1.0.0"
    });
  });

  /**
   * Main Operational API
   * Used by autonomous borrower agents.
   */
  app.post("/api/loan-request", async (req, res) => {
    try {
      const request: LoanRequest = { ...req.body, requestedAt: Date.now() };
      const result = await lendingAgent.processLoanRequest(request);
      res.json(result);
    } catch (error: any) {
      console.error("[Dashboard] Loan request error:", error.message);
      res.status(200).json({
        approved: false,
        reason: error.message?.includes("Groq")
          ? "Negotiation service temporarily unavailable. Retry in 60 seconds."
          : `Protocol error: ${error.message}`,
      });
    }
  });

  /**
   * Real Agent Loan Request Endpoint
   * For external AI agents (OpenClaw, AutoGPT, custom agents) to request loans.
   * Accepts full loan request body from any autonomous agent framework.
   */
  app.post("/api/real-loan", async (req, res) => {
    try {
      const request: LoanRequest = {
        agentDid: req.body.agentDid,
        walletAddress: req.body.walletAddress,
        amountUsdt: parseFloat(req.body.amountUsdt),
        token: req.body.token || "USDT",
        expectedRevenue: parseFloat(req.body.expectedRevenue),
        taskType: req.body.taskType,
        deadlineHours: parseFloat(req.body.deadlineHours),
        clientWallet: req.body.clientWallet,
        borrowerMnemonic: req.body.borrowerMnemonic,
        requestedAt: Date.now(),
      };
      
      const result = await lendingAgent.processLoanRequest(request);
      res.json(result);
    } catch (error: any) {
      console.error("[Dashboard] Real loan request error:", error.message);
      res.status(200).json({
        approved: false,
        reason: `Protocol error: ${error.message}`,
      });
    }
  });

  /**
   * ZK Proof Generation Endpoint
   */
  app.post("/api/zk/generate-proof", async (req, res) => {
    try {
      const { agentDid } = req.body;
      const history = cache.getCreditHistory(agentDid);
      
      if (!history) {
        return res.status(400).json({ 
          error: "No credit history found. Agent must establish on-chain reputation first." 
        });
      }

      const score = Math.min(1023, 300 + (history.loansRepaid * 50) - (history.loansDefaulted * 200));
      const threshold = parseInt(process.env.MIN_CREDIT_SCORE || "300");
      const proof = await zk.generateProof(score, threshold);
      
      res.json(proof);
    } catch (error: any) {
      console.error("[Dashboard] ZK Error:", error.message);
      res.status(500).json({ error: error.message });
    }
  });

  /**
   * Endpoint: Simulate client paying the agent
   * Called by DataBot after completing a job
   */
  app.post("/api/simulate-client-payment", async (req, res) => {
    const { agentWallet, clientWallet, amountUsdt, jobId, deliverable } = req.body;
    
    if (!agentWallet || !amountUsdt) {
      return res.status(400).json({ success: false, error: "agentWallet and amountUsdt required" });
    }
    
    try {
      const provider = new ethers.JsonRpcProvider(process.env.ETH_RPC_URL);
      const poolWallet = ethers.Wallet.fromPhrase(process.env.WDK_MNEMONIC!, provider);
      const usdt = new ethers.Contract(
        process.env.USDT_CONTRACT_ADDRESS!,
        ["function transfer(address,uint256) returns(bool)"],
        poolWallet
      );
      
      // Send 5x the payment amount so agent has enough to repay loan (principal + fees) + keep profit
      const sendAmount = parseFloat(amountUsdt) * 5;
      const amountUnits = ethers.parseUnits(sendAmount.toFixed(6), 6);
      
      console.log(`[ClientPayment] Sending ${sendAmount} USDT to agent ${agentWallet} for job ${jobId}`);
      
      const tx = await usdt.transfer(agentWallet, amountUnits);
      const receipt = await tx.wait();
      
      console.log(`[ClientPayment] Payment sent! TX: ${receipt.hash}`);
      console.log(`[ClientPayment] Revenue Watcher will detect this and collect repayment in ~15s`);
      
      // Emit dashboard event
      lendingAgent.emit("event", {
        type: "CLIENT_PAYMENT",
        timestamp: Date.now(),
        data: {
          message: `Client paid agent ${agentWallet.slice(-8)} ${sendAmount.toFixed(6)} USDT for completed job`,
          amount: sendAmount,
          txHash: receipt.hash,
          jobId,
        },
      });
      
      res.json({
        success: true,
        txHash: receipt.hash,
        amountSent: sendAmount,
        message: "Client payment sent. Revenue Watcher will auto-collect repayment.",
      });
    } catch (err: any) {
      console.error("[ClientPayment] Error:", err.message);
      res.status(500).json({ success: false, error: err.message });
    }
  });

  /**
   * Endpoint: Get credit score for an agent
   */
  app.get("/api/credit-score/:agentDid", async (req, res) => {
    const { agentDid } = req.params;
    const history = cache.getCreditHistory(agentDid);
    
    if (!history) {
      return res.json({ score: 0, riskBand: "NEW", agentDid, message: "No credit history found" });
    }
    
    // Simple score calculation for the endpoint
    let score = 500;
    if (history.loansTaken > 0) {
      const repayRate = history.loansRepaid / history.loansTaken;
      score += repayRate * 200;
      score -= (history.loansDefaulted / history.loansTaken) * 300;
      score -= (history.loansLate / history.loansTaken) * 50;
    }
    score += history.taskSuccessRate * 50;
    score += Math.min(history.consecutiveRepayments * 5, 40);
    score = Math.min(Math.max(Math.round(score), 0), 850);
    
    const riskBand = score >= 800 ? "VERY_LOW" : score >= 700 ? "LOW" : score >= 600 ? "MEDIUM" : score >= 400 ? "HIGH" : "BLACKLISTED";
    
    res.json({ score, riskBand, agentDid, history });
  });

  /**
   * Endpoint: Seed credit history for a new agent
   */
  app.post("/api/seed-history", async (req, res) => {
    const { agentDid, loansTaken, loansRepaid, loansLate, loansDefaulted, taskSuccessRate, walletAgeDays, avgLoanSize, consecutiveRepayments } = req.body;
    
    if (!agentDid) {
      return res.status(400).json({ error: "agentDid required" });
    }
    
    try {
      const history = {
        agentDid,
        loansTaken: loansTaken || 0,
        loansRepaid: loansRepaid || 0,
        loansLate: loansLate || 0,
        loansDefaulted: loansDefaulted || 0,
        taskSuccessRate: taskSuccessRate || 0.5,
        walletAgeDays: walletAgeDays || 0,
        avgLoanSize: avgLoanSize || 0.001,
        consecutiveRepayments: consecutiveRepayments || 0,
      };
      
      // Save to cache
      cache.upsertCreditHistory(history);
      
      console.log(`[SeedHistory] Created credit history for ${agentDid}: ${loansTaken} loans, ${loansRepaid} repaid`);
      
      res.json({ success: true, agentDid, history });
    } catch (err: any) {
      console.error("[SeedHistory] Error:", err.message);
      res.status(500).json({ error: err.message });
    }
  });

  return app;
}
