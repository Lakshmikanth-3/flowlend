import { v4 as uuidv4 } from "uuid";
import { LoanRequest, LoanRecord, LoanTerms, CreditResult, DashboardEvent } from "../types";
import { WDKManager } from "../wdk/WDKManager";
import { CreditOracle } from "./CreditOracle";
import { LLMNegotiator } from "./LLMNegotiator";
import { RevenueWatcher } from "./RevenueWatcher";
import { YieldOptimizer } from "./YieldOptimizer";
import { LocalCache } from "../storage/LocalCache";
import { OnChainLedger } from "../storage/OnChainLedger";
import { EventEmitter } from "events";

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
  private totalFeeEarned: number = 0;
  private loansIssued: number = 0;
  private loansRepaid: number = 0;
  private loansDefaulted: number = 0;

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
      this.loansRepaid += 1;
      this.emit("event", { type: "LOAN_REPAID", timestamp: Date.now(), data } as DashboardEvent);
      this.optimizer.evaluate(this.cache.getActiveLoans().length, 0).catch(() => {});
    });

    this.watcher.on("default", (data) => {
      this.loansDefaulted += 1;
      this.handleDefaultLoss(data.principalLost);
      this.emit("event", { type: "DEFAULT_TRIGGERED", timestamp: Date.now(), data } as DashboardEvent);
    });

    this.watcher.on("revenue_detected", (data) => {
      this.emit("event", { type: "REPAYMENT_DETECTED", timestamp: Date.now(), data } as DashboardEvent);
    });

    this.optimizer.on("deployed", (data) => {
      this.emit("event", { type: "YIELD_DEPLOYED", timestamp: Date.now(), data } as DashboardEvent);
    });

    this.optimizer.on("withdrawn", (data) => {
      this.emit("event", { type: "YIELD_WITHDRAWN", timestamp: Date.now(), data } as DashboardEvent);
    });
  }

  async init(): Promise<void> {
    this.poolAddress = await this.wdk.initPoolWallet();
    await this.oracle.init();
    this.optimizer.start();
    console.log("\n[LendingAgent] ✅ FlowLend live. Pool:", this.poolAddress);
    console.log("[LendingAgent] All 5 agents running. Ready for loan requests.\n");
  }

  async processLoanRequest(
    request: LoanRequest,
    autoRepayInDemo = true
  ): Promise<{ approved: boolean; loan?: LoanRecord; terms?: LoanTerms; reason?: string; credit?: CreditResult }> {
    console.log(`\n[LendingAgent] ─── Loan request from ${request.agentDid.slice(-20)} ───`);

    this.emit("event", { type: "LOAN_REQUEST", timestamp: Date.now(), data: request } as DashboardEvent);

    // Basic validation
    if (request.amountUsdt <= 0) return { approved: false, reason: "Invalid amount" };
    if (request.expectedRevenue < request.amountUsdt * 1.1) {
      return { approved: false, reason: "Expected revenue must be ≥ 110% of loan amount" };
    }

    // Credit check
    const credit: CreditResult = await this.oracle.scoreAgent(request.agentDid);

    this.emit("event", {
      type: "SCORE_CALCULATED",
      timestamp: Date.now(),
      data: { agentDid: request.agentDid, score: credit.score, riskBand: credit.riskBand, defaultProbability: credit.defaultProbability },
    } as DashboardEvent);

    if (credit.riskBand === "BLACKLISTED") {
      return { approved: false, reason: "Agent blacklisted due to prior default", credit };
    }

    // Withdraw from Aave if needed
    await this.optimizer.withdrawFromAave().catch(() => {});

    // LLM term negotiation
    const terms = await this.negotiator.proposeTerms(request, credit);
    if (!terms) return { approved: false, reason: "Loan rejected by negotiator (score or amount limits)", credit };

    this.emit("event", {
      type: "TERMS_PROPOSED",
      timestamp: Date.now(),
      data: { terms, reasoning: terms.reasoning, credit },
    } as DashboardEvent);

    // WDK disbursement
    const txHash = await this.wdk.sendFromPool(request.walletAddress, terms.principal, terms.token);

    this.emit("event", {
      type: "LOAN_DISBURSED",
      timestamp: Date.now(),
      data: { txHash, amount: terms.principal, to: request.walletAddress, token: terms.token },
    } as DashboardEvent);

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

    // Start revenue watcher
    this.watcher.startWatching(loan, autoRepayInDemo);

    // Risk reserve
    const reservePercent = parseInt(process.env.RISK_RESERVE_PERCENT || "10") / 100;
    this.riskReserveBalance += terms.feeAmount * reservePercent;
    this.totalFeeEarned += terms.feeAmount;
    this.loansIssued += 1;

    console.log(
      `[LendingAgent] ✅ Loan ${loan.loanId.slice(-12)} ACTIVE. ` +
      `${terms.principal} ${terms.token} @ ${terms.feePercent}% fee. ` +
      `Reserve: $${this.riskReserveBalance.toFixed(2)}`
    );

    return { approved: true, loan, terms, credit };
  }

  private handleDefaultLoss(principalLost: number): void {
    const absorbed = Math.min(principalLost, this.riskReserveBalance);
    this.riskReserveBalance -= absorbed;
    console.log(`[LendingAgent] Default loss: $${principalLost}. Absorbed: $${absorbed}. Reserve: $${this.riskReserveBalance.toFixed(2)}`);
  }

  getActiveLoans(): LoanRecord[] { return this.cache.getActiveLoans(); }
  getAllLoans(): LoanRecord[] { return this.cache.getAllLoans(); }
  getPoolAddress(): string { return this.poolAddress; }
  getRiskReserveBalance(): number { return this.riskReserveBalance; }
  getTotalFeeEarned(): number { return this.totalFeeEarned; }
  getStats() {
    return {
      loansIssued: this.loansIssued,
      loansRepaid: this.loansRepaid,
      loansDefaulted: this.loansDefaulted,
      totalFeeEarned: this.totalFeeEarned,
      riskReserveBalance: this.riskReserveBalance,
      activeLoans: this.cache.getActiveLoans().length,
      deployedToAave: this.optimizer.getDeployedAmount(),
    };
  }
}
