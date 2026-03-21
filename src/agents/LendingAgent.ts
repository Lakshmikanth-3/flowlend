import { v4 as uuidv4 } from "uuid";
import {
  LoanRequest, LoanRecord, LoanTerms, CreditResult, DashboardEvent,
} from "../types";
import { WDKManager } from "../wdk/WDKManager";
import { CreditOracle } from "./CreditOracle";
import { LLMNegotiator } from "./LLMNegotiator";
import { RevenueWatcher } from "./RevenueWatcher";
import { YieldOptimizer } from "./YieldOptimizer";
import { LocalCache } from "../storage/LocalCache";
import { OnChainLedger } from "../storage/OnChainLedger";
import { EventEmitter } from "events";

// Helper to create human-readable event messages
function createEvent(type: DashboardEvent['type'], data: any): DashboardEvent {
  const messages: Record<string, string> = {
    LOAN_REQUEST: `🤖 Robot ${data.agentDid?.slice(-8)} asked to borrow ${data.amountUsdt} USDT`,
    SCORE_CALCULATED: `📊 Trust score: ${data.score}/850 — ${data.riskBand} risk. ${data.score >= (parseInt(process.env.MIN_CREDIT_SCORE || "300")) ? "✅ Eligible for loan." : "❌ Rejected — score too low."}`,
    TERMS_PROPOSED: `📋 Interest rate set: ${data.terms?.feePercent}% fee by AI negotiator`,
    LOAN_DISBURSED: `💸 Sent ${data.amount} USDT to robot. TX on blockchain ✓`,
    LOAN_REPAID: `✅ Repayment collected automatically. Loan closed!`,
    DEFAULT_TRIGGERED: `⚠️ Robot missed deadline. Blacklisted on-chain.`,
    YIELD_DEPLOYED: `🏦 ${data.amount} USDT earning interest in Aave`,
    CLIENT_PAYMENT: `💰 Client paid robot ${data.amount} USDT. Auto-repayment will fire in ~15s`,
    LOAN_REJECTED: `❌ Loan rejected by AI: ${data.reason || "Risk too high for current credit profile"}`,
  };
  return {
    type,
    timestamp: Date.now(),
    data: { ...data, message: messages[type] || type },
  };
}

export class LendingAgent extends EventEmitter {
  private wdk: WDKManager;
  private oracle: CreditOracle;
  private negotiator: LLMNegotiator;
  private watcher: RevenueWatcher;
  private optimizer: YieldOptimizer;
  private cache: LocalCache;
  private ledger: OnChainLedger;
  private poolAddress: string = "";
  private riskReserveBalance: number = 0;

  constructor(
    wdk: WDKManager,
    oracle: CreditOracle,
    negotiator: LLMNegotiator,
    watcher: RevenueWatcher,
    optimizer: YieldOptimizer,
    cache: LocalCache,
    ledger: OnChainLedger
  ) {
    super();
    this.wdk = wdk;
    this.oracle = oracle;
    this.negotiator = negotiator;
    this.watcher = watcher;
    this.optimizer = optimizer;
    this.cache = cache;
    this.ledger = ledger;

    this.watcher.on("repaid", (data) => {
      this.emit("event", createEvent("LOAN_REPAID", data));
      this.optimizer?.evaluate(this.cache.getActiveLoans().length, 0);
    });

    this.watcher.on("default", (data) => {
      this.handleDefaultLoss(data.principalLost);
      this.emit("event", createEvent("DEFAULT_TRIGGERED", data));
    });
  }

  async init(): Promise<void> {
    this.poolAddress = await this.wdk.initPoolWallet();
    await this.oracle.init();
    this.optimizer?.start();
    console.log("[LendingAgent] FlowLend live. Pool:", this.poolAddress);
  }

  async processLoanRequest(
    request: LoanRequest
  ): Promise<{ approved: boolean; loan?: LoanRecord; terms?: LoanTerms; reason?: string }> {
    console.log(`\n[LendingAgent] ─── Loan request: ${request.agentDid} ───`);

    // Validate DID format
    if (!request.agentDid.startsWith("did:key:")) {
      return { approved: false, reason: "Invalid agent DID format. Must start with did:key:" };
    }

    this.emit("event", createEvent("LOAN_REQUEST", request));
    
    // Enroll for autonomous collection if mnemonic provided
    if (request.borrowerMnemonic) {
      this.cache.saveBorrowerMnemonic(request.agentDid, request.borrowerMnemonic, request.walletAddress);
    }

    // Validation
    if (request.amountUsdt <= 0) return { approved: false, reason: "Invalid amount" };
    if (request.expectedRevenue < request.amountUsdt * 1.1) {
      return { approved: false, reason: "Expected revenue must be at least 110% of loan" };
    }

    // Credit check
    const credit: CreditResult = await this.oracle.scoreAgent(request.agentDid);

    this.emit("event", createEvent("SCORE_CALCULATED", { agentDid: request.agentDid, score: credit.score, riskBand: credit.riskBand }));

    if (credit.riskBand === "BLACKLISTED") {
      const isDefault = (await this.cache.getCreditHistory(request.agentDid))?.loansDefaulted || 0;
      return { 
        approved: false, 
        reason: isDefault > 0 ? "Agent blacklisted due to prior default" : "Insufficient credit history for initial loan" 
      };
    }

    // Bug 3 Fix: Explicit score gate
    const minScore = parseInt(process.env.MIN_CREDIT_SCORE || "600");
    if (credit.score < minScore) {
      console.log(`[LendingAgent] Request REJECTED: Score ${credit.score} < ${minScore}`);
      return { approved: false, reason: `Score ${credit.score} below minimum required ${minScore}` };
    }

    // LLM term negotiation
    await this.optimizer?.withdrawFromAave();

    const terms = await this.negotiator.proposeTerms(request, credit);
    if (!terms) {
      this.emit("event", createEvent("LOAN_REJECTED", { agentDid: request.agentDid, reason: "LLM Negotiator rejected due to high risk or invalid terms", score: credit.score, riskBand: credit.riskBand }));
      return { approved: false, reason: "Loan rejected by LLM Negotiator" };
    }

    this.emit("event", createEvent("TERMS_PROPOSED", { terms, reasoning: terms.reasoning }));

    // WDK disbursement
    const txHash = await this.wdk.sendFromPool(
      request.walletAddress,
      terms.principal,
      terms.token
    );

    this.emit("event", createEvent("LOAN_DISBURSED", { txHash, amount: terms.principal, to: request.walletAddress }));

    // Create loan record
    const now = Date.now();
    const loan: LoanRecord = {
      loanId: `LOAN-${now}-${uuidv4().slice(0, 6).toUpperCase()}`,
      agentDid: request.agentDid,
      borrowerWallet: request.walletAddress,
      principal: terms.principal,
      feeAmount: terms.feeAmount,
      totalRepayment: terms.totalRepayment,
      token: terms.token,
      issuedAt: now,
      dueBy: now + terms.repayByHours * 3600 * 1000,
      status: "ACTIVE",
      disburseTxHash: txHash,
    };

    this.cache.saveLoan(loan);
    await this.oracle.recordLoanTaken(request.agentDid, loan.principal);

    await this.ledger.logEvent({
      agentDid: request.agentDid,
      eventType: "LOAN_ISSUED",
      loanId: loan.loanId,
      amount: loan.principal,
      timestamp: now,
      txHash,
    });

    this.watcher.startWatching(loan);

    // 10% of fee → risk reserve
    this.riskReserveBalance +=
      terms.feeAmount * (parseInt(process.env.RISK_RESERVE_PERCENT || "10") / 100);

    console.log(
      `[LendingAgent] Loan ${loan.loanId} ACTIVE. ` +
      `Risk reserve: ${this.riskReserveBalance.toFixed(6)} USD₮`
    );

    return { approved: true, loan, terms };
  }

  private handleDefaultLoss(principalLost: number): void {
    const absorbed = Math.min(principalLost, this.riskReserveBalance);
    this.riskReserveBalance -= absorbed;
    console.log(
      `[LendingAgent] Default loss: ${principalLost}. ` +
      `Absorbed: ${absorbed}. Reserve: ${this.riskReserveBalance.toFixed(6)}`
    );
  }

  getActiveLoans(): LoanRecord[] { return this.cache.getActiveLoans(); }
  getAllLoans(): LoanRecord[] { return this.cache.getAllLoans(); }
  getCache(): LocalCache { return this.cache; }
  getLoanCount(): number { 
    // Get total loan count from cache (all loans, not just active)
    const allLoans = (this.cache as any).data?.loans || {};
    return Object.keys(allLoans).length;
  }
  getPoolAddress(): string { return this.poolAddress; }
  getRiskReserveBalance(): number { return this.riskReserveBalance; }
  getAaveBalance(): number { return this.optimizer?.getDeployedAmount() || 0; }

  /**
   * Simulate a client payment to a robot for demo/testing.
   * Emits CLIENT_PAYMENT event for dashboard visibility.
   */
  simulateClientPayment(agentDid: string, amount: number): void {
    this.emit("event", createEvent("CLIENT_PAYMENT", { 
      agentDid, 
      amount,
      message: `💰 Client paid robot ${amount} USDT. Auto-repayment will fire in ~15s`
    }));
    console.log(`[LendingAgent] Simulated client payment: ${amount} USDT to ${agentDid}`);
  }
}
