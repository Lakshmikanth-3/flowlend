import { ethers } from "ethers";
import { LoanRecord } from "../types";
import { WDKManager } from "../wdk/WDKManager";
import { LocalCache } from "../storage/LocalCache";
import { OnChainLedger } from "../storage/OnChainLedger";
import { CreditOracle } from "./CreditOracle";
import { EventEmitter } from "events";
import dotenv from "dotenv";
dotenv.config();

/**
 * RevenueWatcher
 * --------------
 * Monitors borrower WDK wallets for incoming revenue.
 * Uses TWO complementary strategies:
 *   1. Event-driven: ethers.js ERC-20 Transfer event listener (real-time)
 *   2. Consensus polling: balance check every N seconds (data integrity assurance)
 *
 * The moment a Transfer event arrives or balance exceeds repayment amount,
 * the WDK repayment transaction is triggered automatically.
 */

const ERC20_ABI = [
  "event Transfer(address indexed from, address indexed to, uint256 value)",
  "function balanceOf(address account) external view returns (uint256)",
];

export class RevenueWatcher extends EventEmitter {
  private wdk: WDKManager;
  private cache: LocalCache;
  private ledger: OnChainLedger;
  private oracle: CreditOracle;
  private provider: ethers.JsonRpcProvider;
  private pollIntervalMs: number;

  // Track active watchers: loanId → { pollTimer, eventFilter }
  private activeWatchers: Map<string, {
    pollTimer: NodeJS.Timeout;
    contract: ethers.Contract;
  }> = new Map();

  constructor(
    wdk: WDKManager,
    cache: LocalCache,
    ledger: OnChainLedger,
    oracle: CreditOracle
  ) {
    super();
    this.wdk = wdk;
    this.cache = cache;
    this.ledger = ledger;
    this.oracle = oracle;
    this.pollIntervalMs = parseInt(
      process.env.WATCHER_POLL_INTERVAL_MS || "15000"
    );

    const rpcUrl = process.env.ETH_RPC_URL;
    if (!rpcUrl) {
      throw new Error("ETH_RPC_URL required for RevenueWatcher");
    }
    this.provider = new ethers.JsonRpcProvider(rpcUrl);
  }

  startWatching(loan: LoanRecord): void {
    console.log(
      `[RevenueWatcher] Watching ${loan.borrowerWallet} for ` +
      `${loan.totalRepayment} ${loan.token}`
    );

    const tokenAddress = this.wdk.getTokenAddress(loan.token);
    const tokenContract = new ethers.Contract(
      tokenAddress,
      ERC20_ABI,
      this.provider
    );

    // Strategy 1: Real-time event listener on ERC-20 Transfer events
    const transferFilter = tokenContract.filters.Transfer(
      null,               // from: any sender
      loan.borrowerWallet // to: the borrower wallet
    );

    tokenContract.on(transferFilter, async (from, to, value) => {
      const received = parseFloat(ethers.formatUnits(value, 6));
      console.log(
        `[RevenueWatcher] Transfer detected! ${received} ${loan.token} ` +
        `arrived at ${loan.borrowerWallet} from ${from}`
      );

      const currentBalance = await this.wdk.pollBalance(
        loan.borrowerWallet,
        loan.token
      );

      if (currentBalance >= loan.totalRepayment) {
        await this.triggerRepayment(loan);
      }
    });

    // Strategy 2: Consensus polling reinforcement
    const pollTimer = setInterval(async () => {
      try {
        const currentLoan = this.cache.getLoan(loan.loanId);
        if (!currentLoan || currentLoan.status !== "ACTIVE") {
          this.stopWatching(loan.loanId);
          return;
        }

        const balance = await this.wdk.pollBalance(
          loan.borrowerWallet,
          loan.token
        );

        if (balance >= loan.totalRepayment) {
          console.log(`[RevenueWatcher] Repayment detected for ${loan.loanId} (balance: ${balance})`);
          await this.triggerRepayment(loan);
        }
      } catch (err: any) {
        console.error(`[RevenueWatcher] Error in poll loop for ${loan.loanId}:`, err.message);
      }
    }, this.pollIntervalMs);

    // Deadline enforcement
    const msUntilDeadline = loan.dueBy - Date.now();
    if (msUntilDeadline > 0) {
      setTimeout(async () => {
        const currentLoan = this.cache.getLoan(loan.loanId);
        if (currentLoan && currentLoan.status === "ACTIVE") {
          await this.checkDeadline(loan);
        }
      }, msUntilDeadline + 5000);
    }

    this.activeWatchers.set(loan.loanId, { pollTimer, contract: tokenContract });
  }

  stopWatching(loanId: string): void {
    const watcher = this.activeWatchers.get(loanId);
    if (watcher) {
      clearInterval(watcher.pollTimer);
      watcher.contract.removeAllListeners();
      this.activeWatchers.delete(loanId);
      console.log(`[RevenueWatcher] Stopped watching ${loanId}`);
    }
  }

  /**
   * Public crash-recovery entry point.
   * Called on startup for any loan whose deadline passed while the process was down.
   * Immediately checks balance and either collects repayment or triggers default.
   */
  public async checkDeadlineNow(loan: LoanRecord): Promise<void> {
    return this.checkDeadline(loan);
  }

  private async triggerRepayment(loan: LoanRecord): Promise<void> {
    // Guard: ensure we only repay once
    const currentLoan = this.cache.getLoan(loan.loanId);
    if (!currentLoan || currentLoan.status !== "ACTIVE") return;

    this.stopWatching(loan.loanId);

    // Mark as PENDING to prevent double-execution
    this.cache.updateLoanStatus(loan.loanId, "PENDING");

    // Retry up to 3 times with 30-second gaps
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const borrowerMnemonic = this.cache.getBorrowerMnemonic(loan.agentDid);
        if (!borrowerMnemonic) {
          throw new Error(`No mnemonic for agent ${loan.agentDid}`);
        }

        const txHash = await this.wdk.collectRepayment(
          borrowerMnemonic,
          loan.totalRepayment,
          loan.token
        );

        const isLate = Date.now() > loan.dueBy;
        const repaidAt = Date.now();

        this.cache.updateLoanStatus(loan.loanId, "REPAID", txHash, repaidAt);

        await this.ledger.logEvent({
          agentDid: loan.agentDid,
          eventType: isLate ? "REPAID_LATE" : "REPAID_ON_TIME",
          loanId: loan.loanId,
          amount: loan.totalRepayment,
          timestamp: repaidAt,
          txHash,
        });

        await this.oracle.recordRepayment(loan.agentDid, isLate, loan.principal);

        console.log(
          `[RevenueWatcher] Loan ${loan.loanId} REPAID. ` +
          `TX: ${txHash} Late: ${isLate}`
        );

        this.emit("repaid", { loanId: loan.loanId, agentDid: loan.agentDid, txHash, isLate, repaidAt });
        return;

      } catch (err: any) {
        console.error(
          `[RevenueWatcher] Repayment attempt ${attempt}/3 failed for ${loan.loanId}:`,
          err.stack || err.message
        );
        if (attempt < 3) {
          console.log(`[RevenueWatcher] Retrying in 10s...`);
          await new Promise((r) => setTimeout(r, 10000));
        } else {
          // All 3 attempts exhausted — restore ACTIVE so poll loop or deadline handler can retry
          console.error(`[RevenueWatcher] ALL ATTEMPTS FAILED for ${loan.loanId}. Resetting to ACTIVE.`);
          this.cache.updateLoanStatus(loan.loanId, "ACTIVE");
          throw err;
        }
      }
    }
  }

  private async checkDeadline(loan: LoanRecord): Promise<void> {
    const balance = await this.wdk.pollBalance(loan.borrowerWallet, loan.token);

    if (balance >= loan.totalRepayment) {
      await this.triggerRepayment(loan);
      return;
    }

    // Partial recovery: seize whatever is in the wallet
    if (balance > 0) {
      const borrowerMnemonic = this.cache.getBorrowerMnemonic(loan.agentDid);
      if (borrowerMnemonic) {
        try {
          const txHash = await this.wdk.collectRepayment(
            borrowerMnemonic,
            balance,
            loan.token
          );
          console.log(
            `[RevenueWatcher] Partial recovery: ${balance} ${loan.token}. TX: ${txHash}`
          );
        } catch (err) {
          console.error("[RevenueWatcher] Partial recovery failed:", err);
        }
      }
    }

    await this.triggerDefault(loan);
  }

  private async triggerDefault(loan: LoanRecord): Promise<void> {
    this.stopWatching(loan.loanId);
    this.cache.updateLoanStatus(loan.loanId, "DEFAULTED");

    const defaultTxHash = await this.ledger.logEvent({
      agentDid: loan.agentDid,
      eventType: "DEFAULT",
      loanId: loan.loanId,
      amount: loan.principal,
      timestamp: Date.now(),
      txHash: "default",
    });

    await this.oracle.recordDefault(loan.agentDid);

    console.log(
      `[RevenueWatcher] Loan ${loan.loanId} DEFAULTED. ` +
      `Agent ${loan.agentDid} blacklisted. On-chain TX: ${defaultTxHash}`
    );

    this.emit("default", {
      loanId: loan.loanId,
      agentDid: loan.agentDid,
      principalLost: loan.totalRepayment,
    });
  }
}
