/**
 * CreditOracle Integration Tests
 * --------------------------------
 * Uses real instances pointed at Ethereum Sepolia testnet.
 * Requires .env with real credentials.
 *
 * Run: npm run test
 */

import { CreditOracle } from "../src/agents/CreditOracle";
import { LocalCache } from "../src/storage/LocalCache";
import { OnChainLedger } from "../src/storage/OnChainLedger";
import { WDKManager } from "../src/wdk/WDKManager";
import dotenv from "dotenv";
dotenv.config();

describe("CreditOracle — integration", () => {
  let oracle: CreditOracle;
  let cache: LocalCache;
  let ledger: OnChainLedger;

  beforeAll(async () => {
    cache = new LocalCache();

    const wdk = new WDKManager();
    const poolPrivateKey = await wdk.getPoolPrivateKey();
    ledger = new OnChainLedger(poolPrivateKey);

    oracle = new CreditOracle(cache, ledger);
    await oracle.init();
  }, 30000);

  test("new agent with no history gets a low-medium score", async () => {
    const did = `did:key:TestNew-${Date.now()}`;
    const result = await oracle.scoreAgent(did);

    expect(result.score).toBeGreaterThanOrEqual(300);
    expect(result.score).toBeLessThan(650);
    expect(result.defaultProbability).toBeGreaterThan(0);
    expect(result.defaultProbability).toBeLessThanOrEqual(1);
  }, 30000);

  test("agent with perfect repayment history gets high score", async () => {
    const did = `did:key:TestPerfect-${Date.now()}`;
    cache.upsertCreditHistory({
      agentDid: did,
      loansTaken: 20,
      loansRepaid: 20,
      loansLate: 0,
      loansDefaulted: 0,
      taskSuccessRate: 0.97,
      walletAgeDays: 120,
      avgLoanSize: 50,
      consecutiveRepayments: 20,
    });

    const result = await oracle.scoreAgent(did);

    expect(result.score).toBeGreaterThan(730);
    expect(["VERY_LOW", "LOW"]).toContain(result.riskBand);
    expect(result.maxLoanAmount).toBeGreaterThan(0);
  }, 30000);

  test("blacklisted agent returns BLACKLISTED risk band", async () => {
    const did = `did:key:TestBlacklisted-${Date.now()}`;

    // Seed local cache with defaulted history
    cache.upsertCreditHistory({
      agentDid: did,
      loansTaken: 3,
      loansRepaid: 2,
      loansLate: 0,
      loansDefaulted: 1,
      taskSuccessRate: 0.5,
      walletAgeDays: 5,
      avgLoanSize: 30,
      consecutiveRepayments: 0,
    });

    // Blacklist on-chain (real call to Sepolia testnet)
    await ledger.blacklistAgent(did, 30);

    const result = await oracle.scoreAgent(did);

    expect(result.riskBand).toBe("BLACKLISTED");
    expect(result.maxLoanAmount).toBe(0);
    expect(result.score).toBe(0);
  }, 60000);

  test("repayment recording increments consecutive count", async () => {
    const did = `did:key:TestRepay-${Date.now()}`;
    cache.upsertCreditHistory({
      agentDid: did,
      loansTaken: 5,
      loansRepaid: 5,
      loansLate: 0,
      loansDefaulted: 0,
      taskSuccessRate: 0.85,
      walletAgeDays: 30,
      avgLoanSize: 40,
      consecutiveRepayments: 5,
    });

    await oracle.recordRepayment(did, false, 50);

    const history = cache.getCreditHistory(did)!;
    expect(history.consecutiveRepayments).toBe(6);
    expect(history.loansRepaid).toBe(6);
  }, 30000);
});
