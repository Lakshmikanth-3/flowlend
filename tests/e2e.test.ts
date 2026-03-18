/**
 * FlowLend End-to-End Test
 * -------------------------
 * Tests the complete loan lifecycle against real services:
 *   - Real WDK wallet creation
 *   - Real Anthropic Claude API call
 *   - Real on-chain Sepolia testnet interaction
 *   - Real ONNX model inference
 *
 * Requirements:
 *   - .env filled with real Sepolia testnet credentials
 *   - models/credit_model.onnx exists (run: npm run setup:ml)
 *   - LEDGER_CONTRACT_ADDRESS deployed to Sepolia
 *   - Pool wallet funded with testnet USDT
 *
 * Run: npm run test:e2e
 */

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
import { LoanRequest } from "../src/types";

describe("FlowLend E2E — real services", () => {
  let lendingAgent: LendingAgent;
  let wdk: WDKManager;
  let cache: LocalCache;

  beforeAll(async () => {
    wdk = new WDKManager();
    cache = new LocalCache();

    const poolPrivateKey = await wdk.getPoolPrivateKey();
    const ledger = new OnChainLedger(poolPrivateKey);
    const oracle = new CreditOracle(cache, ledger);
    const negotiator = new LLMNegotiator();
    const watcher = new RevenueWatcher(wdk, cache, ledger, oracle);
    const optimizer = new YieldOptimizer(wdk, poolPrivateKey);

    lendingAgent = new LendingAgent(
      wdk, oracle, negotiator, watcher, optimizer, cache, ledger
    );

    await lendingAgent.init();
  }, 60000);

  test("loan request with insufficient score is rejected", async () => {
    const did = `did:key:E2ELowScore-${Date.now()}`;
    cache.upsertCreditHistory({
      agentDid: did,
      loansTaken: 10,
      loansRepaid: 5,
      loansLate: 2,
      loansDefaulted: 3,
      taskSuccessRate: 0.3,
      walletAgeDays: 2,
      avgLoanSize: 20,
      consecutiveRepayments: 0,
    });

    const { address } = await wdk.createBorrowerWallet();

    const request: LoanRequest = {
      agentDid: did,
      walletAddress: address,
      amountUsdt: 50,
      token: "USDT",
      expectedRevenue: 120,
      taskType: "test",
      deadlineHours: 6,
      clientWallet: "0xTestClient",
      requestedAt: Date.now(),
    };

    const result = await lendingAgent.processLoanRequest(request);

    expect(result.approved).toBe(false);
    expect(result.reason).toBeTruthy();
  }, 90000);

  test("loan request with good history is approved by LLM", async () => {
    const did = `did:key:E2EGoodScore-${Date.now()}`;
    cache.upsertCreditHistory({
      agentDid: did,
      loansTaken: 15,
      loansRepaid: 15,
      loansLate: 0,
      loansDefaulted: 0,
      taskSuccessRate: 0.95,
      walletAgeDays: 60,
      avgLoanSize: 45,
      consecutiveRepayments: 15,
    });

    const { address, mnemonic } = await wdk.createBorrowerWallet();
    cache.saveBorrowerMnemonic(did, mnemonic, address);

    const request: LoanRequest = {
      agentDid: did,
      walletAddress: address,
      amountUsdt: 50,
      token: "USDT",
      expectedRevenue: 120,
      taskType: "market_research",
      deadlineHours: 6,
      clientWallet: "0xRealClient",
      requestedAt: Date.now(),
    };

    const result = await lendingAgent.processLoanRequest(request);

    expect(result.approved).toBe(true);
    expect(result.loan).toBeTruthy();
    expect(result.loan!.disburseTxHash).toBeTruthy();
    expect(result.loan!.principal).toBe(50);
    expect(result.loan!.status).toBe("ACTIVE");
    expect(result.terms!.feePercent).toBeGreaterThanOrEqual(1);
    expect(result.terms!.feePercent).toBeLessThanOrEqual(15);

    // Clean up — stop watching to avoid test timeout
    lendingAgent["watcher"].stopWatching(result.loan!.loanId);
  }, 120000);
});
