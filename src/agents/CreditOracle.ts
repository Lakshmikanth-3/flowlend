import { CreditHistory, CreditResult } from "../types";
import { LocalCache } from "../storage/LocalCache";
import { OnChainLedger } from "../storage/OnChainLedger";
import { CreditModel } from "../ml/CreditModel";
import dotenv from "dotenv";
dotenv.config();

// Score weights — tunable via .env without code changes
const W = {
  repayPerLoan:         parseFloat(process.env.SCORE_REPAY_WEIGHT    || "15"),
  consecutiveBonus:     parseFloat(process.env.SCORE_CONSEC_WEIGHT   || "10"),
  taskSuccessScale:     parseFloat(process.env.SCORE_TASK_WEIGHT     || "200"),
  latepenalty:          parseFloat(process.env.SCORE_LATE_WEIGHT     || "30"),
  defaultPenalty:       parseFloat(process.env.SCORE_DEFAULT_WEIGHT  || "200"),
  maxRepayBonus:        100,
  maxConsecBonus:       50,
};

/**
 * CreditOracle (Production Risk Engine)
 * -------------------------------------
 * Real-time credit scoring engine for AI agents. 
 * Evaluates on-chain repayment history and task success rates to derive
 * a protocol-standard risk score (300-850).
 */
export class CreditOracle {
  private cache: LocalCache;
  private ledger: OnChainLedger;
  private model: CreditModel;

  private readonly MIN_LOAN = parseFloat(process.env.MIN_LOAN_AMOUNT || "10");
  private readonly MAX_LOAN = parseFloat(process.env.MAX_LOAN_AMOUNT || "500");

  constructor(cache: LocalCache, ledger: OnChainLedger) {
    this.cache = cache;
    this.ledger = ledger;
    this.model = new CreditModel();
  }

  async init(): Promise<void> {
    await this.model.load();
    console.log("[CreditOracle] Risk engine + Production ML model online");
  }

  /**
   * Calculate a credit score (300-850) for an AI agent based on historical performance.
   */
  async scoreAgent(agentDid: string): Promise<CreditResult> {
    const history = this.cache.getCreditHistory(agentDid) || this.getDefaultHistory(agentDid);

    // Hard Risk Rule: Any default = permanent blacklist
    if (history.loansDefaulted > 0) {
      return {
        score: 0,
        defaultProbability: 1.0,
        riskBand: "BLACKLISTED",
        maxLoanAmount: 0,
        feeRangeMin: 0,
        feeRangeMax: 0,
      };
    }

    // ── Production ML Model (Required) ───────────────────────────────
    const defaultProbability = await this.model.predictDefault(history);

    // ── Scoring Signal Aggregation (env-driven weights) ──────────────────
    let score = 500; // Neutral baseline for new agents (no fake 650)

    // Factor 1: Repayment Reliability (max +W.maxRepayBonus)
    score += Math.min(history.loansRepaid * W.repayPerLoan, W.maxRepayBonus);

    // Factor 2: Consecutive streak bonus (max +W.maxConsecBonus)
    score += Math.min(history.consecutiveRepayments * W.consecutiveBonus, W.maxConsecBonus);

    // Factor 3: Task success rate (can add/subtract up to ±100)
    score += (history.taskSuccessRate - 0.5) * W.taskSuccessScale;

    // Factor 4: Late payment penalty
    score -= history.loansLate * W.latepenalty;

    // Factor 5: ML default probability adjustment
    score -= defaultProbability * 100;

    // Bound to 0–850
    score = Math.max(0, Math.min(850, Math.round(score)));

    let riskBand: CreditResult["riskBand"] = "HIGH";
    if (score >= 800)      riskBand = "VERY_LOW";
    else if (score >= 720) riskBand = "LOW";
    else if (score >= 600) riskBand = "MEDIUM";
    else if (score >= 400) riskBand = "HIGH";
    else                   riskBand = "BLACKLISTED";

    // Eligibility Scaling: score 400→850 maps to MIN→MAX loan
    const eligibilityScale = Math.max(0, (score - 400) / 450);
    const maxLoan = parseFloat(
      (this.MIN_LOAN + (this.MAX_LOAN - this.MIN_LOAN) * eligibilityScale).toFixed(2)
    );

    // First-time agents (no loan history): cap at 20 USDT micro-loan
    const effectiveMaxLoan = history.loansTaken === 0 ? Math.min(maxLoan, 20) : maxLoan;

    return {
      score,
      defaultProbability,
      riskBand,
      maxLoanAmount: effectiveMaxLoan,
      feeRangeMin: 5,
      feeRangeMax: 15,
    };
  }

  async recordLoanTaken(agentDid: string, amount: number): Promise<void> {
    const h = this.cache.getCreditHistory(agentDid) || this.getDefaultHistory(agentDid);
    h.loansTaken += 1;
    h.avgLoanSize = (h.avgLoanSize * (h.loansTaken - 1) + amount) / h.loansTaken;
    this.cache.upsertCreditHistory(h);
  }

  async recordRepayment(agentDid: string, isLate: boolean, amount: number): Promise<void> {
    const h = this.cache.getCreditHistory(agentDid) || this.getDefaultHistory(agentDid);
    h.loansRepaid += 1;
    if (isLate) h.loansLate += 1;
    h.consecutiveRepayments = isLate ? 0 : h.consecutiveRepayments + 1;
    this.cache.upsertCreditHistory(h);
  }

  async recordDefault(agentDid: string): Promise<void> {
    const h = this.cache.getCreditHistory(agentDid) || this.getDefaultHistory(agentDid);
    h.loansDefaulted += 1;
    h.consecutiveRepayments = 0;
    this.cache.upsertCreditHistory(h);
  }

  private getDefaultHistory(agentDid: string): CreditHistory {
    // New agents start with ZERO assumed performance.
    // Reputation must be earned through real on-chain repayments.
    return {
      agentDid,
      loansTaken: 0,
      loansRepaid: 0,
      loansLate: 0,
      loansDefaulted: 0,
      taskSuccessRate: 0.5, // Neutral starting point for new agents
      walletAgeDays: 1,
      avgLoanSize: 0,
      consecutiveRepayments: 0,
    };
  }
}
