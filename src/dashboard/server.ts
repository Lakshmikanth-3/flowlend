import express from "express";
import cors from "cors";
import path from "path";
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
  app.use(express.static(path.join(__dirname, "public")));

  const zk = new CreditProofGenerator();
  const cache = new LocalCache(); // To fetch real scores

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
    res.json(lendingAgent.getActiveLoans());
  });

  app.get("/api/stats", async (_req, res) => {
    const activeLoans = lendingAgent.getActiveLoans();
    const allLoans = cache.getAllLoans();
    const totalDisbursed = allLoans.reduce((sum, l) => sum + l.principal, 0);
    const totalFees = allLoans.reduce((sum, l) => sum + (l.feeAmount || 0), 0);
    const repaidCount = allLoans.filter(l => l.status === "REPAID").length;
    const defaultCount = allLoans.filter(l => l.status === "DEFAULTED").length;
    
    res.json({
      activeLoans: activeLoans.length,
      totalLoans: allLoans.length,
      totalDisbursed: totalDisbursed.toFixed(6),
      totalFees: totalFees.toFixed(6),
      repaidCount,
      defaultCount,
      poolAddress: lendingAgent.getPoolAddress(),
      riskReserve: lendingAgent.getRiskReserveBalance().toFixed(6),
    });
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
      // Return a structured rejection — not an opaque 500 — so borrower agents can parse it
      res.status(200).json({
        approved: false,
        reason: error.message?.includes("Groq")
          ? "Negotiation service temporarily unavailable. Retry in 60 seconds."
          : `Protocol error: ${error.message}`,
      });
    }
  });

  /**
   * Protocol Validation Endpoint
   * Triggers a validated loan request using wallet addresses from .env.
   * Requires BORROWER_TEST_WALLET and TEST_CLIENT_WALLET to be set.
   */
  app.post("/api/test/trigger-loan", async (_req, res) => {
    const testWallet = process.env.BORROWER_TEST_WALLET;
    const testClient = process.env.TEST_CLIENT_WALLET;

    if (!testWallet || !testClient) {
      return res.status(400).json({
        approved: false,
        reason:
          "BORROWER_TEST_WALLET and TEST_CLIENT_WALLET must be set in .env to use this endpoint.",
      });
    }

    try {
      const testRequest: LoanRequest = {
        agentDid: `did:key:TestBot-${Date.now()}`,          // unique per trigger
        walletAddress: testWallet,                          // from .env
        amountUsdt: parseFloat(process.env.TEST_LOAN_AMOUNT || "50"),
        token: "USDT",
        expectedRevenue: parseFloat(process.env.TEST_EXPECTED_REVENUE || "120"),
        taskType: "market_research",
        deadlineHours: parseFloat(process.env.TEST_DEADLINE_HOURS || "6"),
        clientWallet: testClient,                           // from .env
        requestedAt: Date.now(),
      };
      const result = await lendingAgent.processLoanRequest(testRequest);
      res.json(result);
    } catch (error: any) {
      console.error("[Dashboard] Error triggering protocol test:", error.message);
      res.status(200).json({
        approved: false,
        reason: `Validation failed: ${error.message}`,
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
      
      // Calculate a "real" score for the proof (0-1023)
      // If no history, use a baseline score of 500
      let score = 500;
      if (history) {
        score = Math.min(1023, 300 + (history.loansRepaid * 50) - (history.loansDefaulted * 200));
      }

      const threshold = parseInt(process.env.MIN_CREDIT_SCORE || "300");
      const proof = await zk.generateProof(score, threshold);
      
      res.json(proof);
    } catch (error: any) {
      console.error("[Dashboard] ZK Error:", error.message);
      res.status(500).json({ error: error.message });
    }
  });

  /**
   * ⚠️ DEMO INITIALIZER ONLY — NOT FOR PRODUCTION
   * Seed Credit History Endpoint
   * ------------------------------
   * For hackathon demos and testing ONLY: manually inject credit history
   * to simulate agents with established repayment records.
   * 
   * In production, credit history should ONLY be built from:
   * - Real on-chain loan transactions
   - Real repayment events
   - Real task completion data
   * 
   * TODO: Remove this endpoint before mainnet deployment.
   */
  app.post("/api/seed-history", async (req, res) => {
    try {
      const { agentDid, loansTaken, loansRepaid, loansLate, loansDefaulted, taskSuccessRate, walletAgeDays, avgLoanSize, consecutiveRepayments } = req.body;
      
      if (!agentDid) {
        return res.status(400).json({ error: "agentDid is required" });
      }

      const history = {
        agentDid,
        loansTaken: loansTaken || 0,
        loansRepaid: loansRepaid || 0,
        loansLate: loansLate || 0,
        loansDefaulted: loansDefaulted || 0,
        taskSuccessRate: taskSuccessRate || 0.5,
        walletAgeDays: walletAgeDays || 30,
        avgLoanSize: avgLoanSize || 0,
        consecutiveRepayments: consecutiveRepayments || 0,
      };

      cache.upsertCreditHistory(history);
      
      console.log(`[Dashboard] Seeded credit history for ${agentDid}:`, history);
      res.json({ success: true, message: `Credit history seeded for ${agentDid}`, history });
    } catch (error: any) {
      console.error("[Dashboard] Seed history error:", error.message);
      res.status(500).json({ error: error.message });
    }
  });

  return app;
}
