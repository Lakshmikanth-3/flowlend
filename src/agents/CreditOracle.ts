import { CreditHistory, CreditResult } from "../types";
import { LocalCache } from "../storage/LocalCache";
import { OnChainLedger } from "../storage/OnChainLedger";
import { CreditModel } from "../ml/CreditModel";

/**
 * CreditOracle — reads on-chain history, runs ML model, calculates score.
 */
export class CreditOracle {
  private cache: LocalCache;
  private ledger: OnChainLedger;
  private model: CreditModel;

  constructor(cache: LocalCache, ledger: OnChainLedger) {
    this.cache = cache;
    this.ledger = ledger;
    this.model = new CreditModel();
  }

  async init(): Promise<void> {
    await this.model.load();
    console.log("[CreditOracle] Ready" + (this.model.isUsingFallback() ? " (rule-based fallback)" : " (ONNX model)"));
  }

  async scoreAgent(agentDid: string): Promise<CreditResult> {
    console.log(`[CreditOracle] Scoring: ${agentDid}`);

    // 1. Read live on-chain data
    const onChain = await this.ledger.getAgentOnChainData(agentDid);

    // 2. Hard stop for blacklisted agents
    if (onChain.isBlacklisted || this.cache.isBlacklisted(agentDid)) {
      return { score: 0, defaultProbability: 1.0, riskBand: "BLACKLISTED", maxLoanAmount: 0, feeRangeMin: 0, feeRangeMax: 0 };
    }

    // 3. Merge on-chain data into local cache
    let history = this.cache.getCreditHistory(agentDid);
    if (!history) {
      history = this.initNewAgentHistory(agentDid);
    }

    // Sync authoritative on-chain counts
    history.loansRepaid   = Math.max(history.loansRepaid,   onChain.repaidOnTime + onChain.repaidLate);
    history.loansLate     = Math.max(history.loansLate,     onChain.repaidLate);
    history.loansDefaulted= Math.max(history.loansDefaulted,onChain.defaulted);
    history.loansTaken    = Math.max(history.loansTaken,    onChain.issued);
    this.cache.upsertCreditHistory(history);

    // 4. Run ML model (or fallback)
    const defaultProbability = await this.model.predictDefault(history);

    // 5. Calculate score
    const result = this.model.calculateScore(history, defaultProbability);

    console.log(
      `[CreditOracle] ${agentDid.slice(-20)}: score=${result.score}/850 ` +
      `risk=${result.riskBand} defaultProb=${(defaultProbability * 100).toFixed(1)}%`
    );

    return result;
  }

  async recordLoanTaken(agentDid: string, amount: number): Promise<void> {
    let history = this.cache.getCreditHistory(agentDid) || this.initNewAgentHistory(agentDid);
    history.loansTaken += 1;
    const prevTotal = history.loansTaken - 1;
    history.avgLoanSize = prevTotal === 0 ? amount : (history.avgLoanSize * prevTotal + amount) / history.loansTaken;
    this.cache.upsertCreditHistory(history);
  }

  async recordRepayment(agentDid: string, wasLate: boolean, loanAmount: number): Promise<void> {
    let history = this.cache.getCreditHistory(agentDid) || this.initNewAgentHistory(agentDid);
    history.loansRepaid += 1;
    if (wasLate) {
      history.loansLate += 1;
      history.consecutiveRepayments = 0;
    } else {
      history.consecutiveRepayments += 1;
    }
    this.cache.upsertCreditHistory(history);
    console.log(`[CreditOracle] Repayment recorded for ${agentDid.slice(-20)}. Consecutive: ${history.consecutiveRepayments}. Late: ${wasLate}`);
  }

  async recordDefault(agentDid: string): Promise<void> {
    let history = this.cache.getCreditHistory(agentDid) || this.initNewAgentHistory(agentDid);
    history.loansDefaulted += 1;
    history.consecutiveRepayments = 0;
    this.cache.upsertCreditHistory(history);

    // Blacklist in cache and on-chain
    this.cache.setBlacklisted(agentDid, Date.now() + 30 * 86400 * 1000);
    await this.ledger.blacklistAgent(agentDid, 30);

    console.log(`[CreditOracle] ⚠️  DEFAULT recorded for ${agentDid}. Score destroyed. Blacklisted 30 days.`);
  }

  private initNewAgentHistory(agentDid: string): CreditHistory {
    const h: CreditHistory = {
      agentDid, loansTaken: 0, loansRepaid: 0, loansLate: 0, loansDefaulted: 0,
      taskSuccessRate: 0.0, walletAgeDays: 1, avgLoanSize: 0, consecutiveRepayments: 0,
    };
    this.cache.upsertCreditHistory(h);
    return h;
  }
}
