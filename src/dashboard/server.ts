import express from "express";
import cors from "cors";
import path from "path";
import { LendingAgent } from "../agents/LendingAgent";
import { DashboardEvent, LoanRequest } from "../types";

export function createDashboard(lendingAgent: LendingAgent): express.Application {
  const app = express();
  app.use(cors());
  app.use(express.json());
  app.use(express.static(path.join(__dirname, "public")));

  const recentEvents: DashboardEvent[] = [];
  const sseClients: express.Response[] = [];

  lendingAgent.on("event", (event: DashboardEvent) => {
    recentEvents.push(event);
    if (recentEvents.length > 200) recentEvents.shift();
    sseClients.forEach((client) => {
      try { client.write(`data: ${JSON.stringify(event)}\n\n`); } catch {}
    });
  });

  // ── SSE event stream ────────────────────────────────────────────────────────
  app.get("/api/events", (req, res) => {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders();
    sseClients.push(res);
    // Send all buffered events to new client
    recentEvents.forEach((e) => {
      try { res.write(`data: ${JSON.stringify(e)}\n\n`); } catch {}
    });
    req.on("close", () => {
      const idx = sseClients.indexOf(res);
      if (idx > -1) sseClients.splice(idx, 1);
    });
  });

  // ── REST endpoints ──────────────────────────────────────────────────────────
  app.get("/api/loans", (_req, res) => {
    res.json(lendingAgent.getAllLoans());
  });

  app.get("/api/pool", async (_req, res) => {
    try {
      const address = lendingAgent.getPoolAddress();
      res.json({
        address,
        stats: lendingAgent.getStats(),
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get("/api/events/history", (_req, res) => {
    res.json(recentEvents);
  });

  // ── Loan request — main API ─────────────────────────────────────────────────
  app.post("/api/loan-request", async (req, res) => {
    try {
      const request: LoanRequest = { ...req.body, requestedAt: Date.now() };
      const autoRepay = req.body.autoRepay !== false; // default true
      const result = await lendingAgent.processLoanRequest(request, autoRepay);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // ── Demo endpoints ──────────────────────────────────────────────────────────

  /**
   * POST /api/demo/happy-path
   * Runs the full happy path with a pre-configured agent (DataBot-7 equivalent).
   */
  app.post("/api/demo/happy-path", async (req, res) => {
    try {
      const { WDKManager: WDK } = require("../wdk/WDKManager");
      const { LocalCache } = require("../storage/LocalCache");
      const cache: any = (lendingAgent as any).cache;
      const wdk: any = (lendingAgent as any).wdk;

      const agentDid = `did:key:DataBot7-${Date.now()}`;

      // Give the agent a good credit history
      cache.upsertCreditHistory({
        agentDid,
        loansTaken: 12,
        loansRepaid: 12,
        loansLate: 0,
        loansDefaulted: 0,
        taskSuccessRate: 0.94,
        walletAgeDays: 90,
        avgLoanSize: 48,
        consecutiveRepayments: 12,
      });

      // Create borrower wallet
      const { address, mnemonic } = await wdk.createBorrowerWallet();
      cache.saveBorrowerMnemonic(agentDid, mnemonic, address);

      const request: LoanRequest = {
        agentDid,
        walletAddress: address,
        amountUsdt: req.body.amount || 50,
        token: "USDT",
        expectedRevenue: req.body.expectedRevenue || 120,
        taskType: req.body.taskType || "market_research",
        deadlineHours: req.body.deadlineHours || 6,
        clientWallet: "0xClientCo-Verified",
        requestedAt: Date.now(),
      };

      const result = await lendingAgent.processLoanRequest(request, true);
      res.json({ scenario: "happy-path", ...result });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  /**
   * POST /api/demo/default-path
   * Runs a default scenario — loan is issued but revenue never arrives.
   */
  app.post("/api/demo/default-path", async (req, res) => {
    try {
      const cache: any = (lendingAgent as any).cache;
      const wdk: any = (lendingAgent as any).wdk;

      const agentDid = `did:key:BadBot3-${Date.now()}`;

      cache.upsertCreditHistory({
        agentDid,
        loansTaken: 6,
        loansRepaid: 6,
        loansLate: 1,
        loansDefaulted: 0,
        taskSuccessRate: 0.70,
        walletAgeDays: 15,
        avgLoanSize: 25,
        consecutiveRepayments: 3,
      });

      const { address, mnemonic } = await wdk.createBorrowerWallet();
      cache.saveBorrowerMnemonic(agentDid, mnemonic, address);

      const deadlineHours = req.body.deadlineHours || 0.02; // ~72 seconds for demo

      const request: LoanRequest = {
        agentDid,
        walletAddress: address,
        amountUsdt: req.body.amount || 30,
        token: "USDT",
        expectedRevenue: req.body.expectedRevenue || 80,
        taskType: "translation",
        deadlineHours,
        clientWallet: "0xClientXYZ",
        requestedAt: Date.now(),
      };

      // autoRepay=false — revenue never arrives, deadline fires
      const result = await lendingAgent.processLoanRequest(request, false);
      res.json({ scenario: "default-path", deadlineInSeconds: Math.round(deadlineHours * 3600), ...result });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  /**
   * POST /api/demo/zk-proof
   * Generate a ZK credit proof for a given score / threshold.
   */
  app.post("/api/demo/zk-proof", async (req, res) => {
    try {
      const { CreditProofGenerator } = require("../zk/CreditProof");
      const gen = new CreditProofGenerator();
      const creditScore = req.body.creditScore || 741;
      const threshold   = req.body.threshold   || 600;
      const proof = await gen.generateProof(creditScore, threshold);
      const verified = await gen.verifyProof(proof);
      res.json({ creditScore, threshold, proof, verified });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  return app;
}
