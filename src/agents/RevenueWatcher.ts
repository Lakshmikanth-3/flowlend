/**
 * RevenueWatcher — monitors borrower wallets for incoming payments.
 *
 * DEMO MODE: Uses a timer-based auto-repayment simulator.
 *   - After DEMO_REPAY_DELAY_SECONDS (default 30s), simulates revenue arriving
 *   - Calls wdk.simulateRevenueArrival() to fund the borrower wallet
 *   - Then triggers the normal repayment flow
 *
 * REAL MODE: Dual strategy:
 *   1. ethers.js ERC-20 Transfer event listener (real-time)
 *   2. Balance polling every N seconds (reliability backup)
 */

import { ethers } from "ethers";
import { LoanRecord } from "../types";
import { WDKManager, DEMO_MODE } from "../wdk/WDKManager";
import { LocalCache } from "../storage/LocalCache";
import { OnChainLedger } from "../storage/OnChainLedger";
import { CreditOracle } from "./CreditOracle";
import { EventEmitter } from "events";
import dotenv from "dotenv";
dotenv.config();

const ERC20_ABI = [
  "event Transfer(address indexed from, address indexed to, uint256 value)",
  "function balanceOf(address account) external view returns (uint256)",
];

const DEMO_REPAY_DELAY_MS = parseInt(process.env.DEMO_REPAY_DELAY_SECONDS || "30") * 1000;

export class RevenueWatcher extends EventEmitter {
  private wdk: WDKManager;
  private cache: LocalCache;
  private ledger: OnChainLedger;
  private oracle: CreditOracle;
  private provider: ethers.JsonRpcProvider | null = null;
  private pollIntervalMs: number;

  private activeWatchers: Map<string, { pollTimer: NodeJS.Timer; contract?: ethers.Contract }> = new Map();

  constructor(wdk: WDKManager, cache: LocalCache, ledger: OnChainLedger, oracle: CreditOracle) {
    super();
    this.wdk = wdk;
    this.cache = cache;
    this.ledger = ledger;
    this.oracle = oracle;
    this.pollIntervalMs = parseInt(process.env.WATCHER_POLL_INTERVAL_MS || "15000");

    if (!DEMO_MODE) {
      const rpcUrl = process.env.ETH_RPC_URL;
      if (!rpcUrl) throw new Error("ETH_RPC_URL required for RevenueWatcher");
      this.provider = new ethers.JsonRpcProvider(rpcUrl);
    }
  }

  startWatching(loan: LoanRecord, autoRepayInDemo = true): void {
    console.log(
      `[RevenueWatcher] 👁 Watching ${loan.borrowerWallet.slice(0, 10)}... ` +
      `for ${loan.totalRepayment} ${loan.token}`
    );

    if (DEMO_MODE) {
      this.startDemoWatcher(loan, autoRepayInDemo);
      return;
    }

    // Real mode: dual strategy
    const tokenAddress = this.wdk.getTokenAddress(loan.token);
    const tokenContract = new ethers.Contract(tokenAddress, ERC20_ABI, this.provider!);

    // Strategy 1: ERC-20 Transfer event listener
    const transferFilter = tokenContract.filters.Transfer(null, loan.borrowerWallet);
    tokenContract.on(transferFilter, async (from, to, value) => {
      const received = parseFloat(ethers.formatUnits(value, 6));
      console.log(`[RevenueWatcher] Transfer detected! ${received} ${loan.token} arrived from ${from}`);
      const balance = await this.wdk.pollBalance(loan.borrowerWallet, loan.token);
      if (balance >= loan.totalRepayment) {
        await this.triggerRepayment(loan);
      }
    });

    // Strategy 2: Polling fallback
    const pollTimer = setInterval(async () => {
      const currentLoan = this.cache.getLoan(loan.loanId);
      if (!currentLoan || currentLoan.status !== "ACTIVE") { this.stopWatching(loan.loanId); return; }

      const balance = await this.wdk.pollBalance(loan.borrowerWallet, loan.token);
      console.log(`[RevenueWatcher] Poll ${loan.loanId.slice(-8)}: balance=${balance.toFixed(2)} need=${loan.totalRepayment}`);
      if (balance >= loan.totalRepayment) {
        await this.triggerRepayment(loan);
      }
    }, this.pollIntervalMs);

    // Deadline enforcement
    const msUntilDeadline = loan.dueBy - Date.now();
    if (msUntilDeadline > 0) {
      setTimeout(async () => {
        const current = this.cache.getLoan(loan.loanId);
        if (current && current.status === "ACTIVE") await this.checkDeadline(loan);
      }, msUntilDeadline + 5000);
    }

    this.activeWatchers.set(loan.loanId, { pollTimer, contract: tokenContract });
  }

  private startDemoWatcher(loan: LoanRecord, autoRepay: boolean): void {
    console.log(
      `[RevenueWatcher] 🎭 Demo watcher — auto-repay in ${DEMO_REPAY_DELAY_MS / 1000}s ` +
      `(${autoRepay ? "enabled" : "disabled — will test default path"})`
    );

    // Fast poll to catch manual simulation triggers
    const pollTimer = setInterval(async () => {
      const currentLoan = this.cache.getLoan(loan.loanId);
      if (!currentLoan || currentLoan.status !== "ACTIVE") { this.stopWatching(loan.loanId); return; }
      const balance = await this.wdk.pollBalance(loan.borrowerWallet, loan.token);
      if (balance >= loan.totalRepayment) {
        console.log(`[RevenueWatcher] Balance sufficient (${balance.toFixed(2)}). Triggering repayment...`);
        await this.triggerRepayment(loan);
      }
    }, Math.min(this.pollIntervalMs, 5000));

    // Auto-repayment simulator: after delay, deposit revenue and repay
    if (autoRepay) {
      setTimeout(async () => {
        const currentLoan = this.cache.getLoan(loan.loanId);
        if (!currentLoan || currentLoan.status !== "ACTIVE") return;

        const revenueAmount = loan.totalRepayment + 10; // borrower earns more than they owe
        await this.wdk.simulateRevenueArrival(loan.borrowerWallet, revenueAmount, loan.token);
        this.emit("revenue_detected", { loanId: loan.loanId, amount: revenueAmount });
        console.log(`[RevenueWatcher] 🎭 Revenue arrived at borrower wallet — triggering repayment`);

        const balance = await this.wdk.pollBalance(loan.borrowerWallet, loan.token);
        if (balance >= loan.totalRepayment) {
          await this.triggerRepayment(loan);
        }
      }, DEMO_REPAY_DELAY_MS);
    }

    // Deadline enforcement
    const msUntilDeadline = loan.dueBy - Date.now();
    if (msUntilDeadline > 0) {
      setTimeout(async () => {
        const current = this.cache.getLoan(loan.loanId);
        if (current && current.status === "ACTIVE") await this.checkDeadline(loan);
      }, msUntilDeadline + 2000);
    }

    this.activeWatchers.set(loan.loanId, { pollTimer });
  }

  stopWatching(loanId: string): void {
    const watcher = this.activeWatchers.get(loanId);
    if (watcher) {
      clearInterval(watcher.pollTimer);
      watcher.contract?.removeAllListeners?.();
      this.activeWatchers.delete(loanId);
      console.log(`[RevenueWatcher] Stopped watching ${loanId.slice(-12)}`);
    }
  }

  private async triggerRepayment(loan: LoanRecord): Promise<void> {
    const currentLoan = this.cache.getLoan(loan.loanId);
    if (!currentLoan || currentLoan.status !== "ACTIVE") return;

    this.stopWatching(loan.loanId);
    this.cache.updateLoanStatus(loan.loanId, "PENDING");

    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const borrowerMnemonic = this.cache.getBorrowerMnemonic(loan.agentDid);
        if (!borrowerMnemonic) throw new Error(`No mnemonic stored for agent ${loan.agentDid}`);

        const txHash = await this.wdk.collectRepayment(borrowerMnemonic, loan.totalRepayment, loan.token);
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

        console.log(`[RevenueWatcher] ✅ Loan ${loan.loanId.slice(-12)} REPAID. TX: ${txHash.slice(0, 18)}... Late: ${isLate}`);
        this.emit("repaid", { loanId: loan.loanId, agentDid: loan.agentDid, txHash, isLate, repaidAt });
        return;

      } catch (err) {
        console.error(`[RevenueWatcher] Repayment attempt ${attempt}/3 failed:`, (err as Error).message);
        if (attempt < 3) {
          await new Promise(r => setTimeout(r, DEMO_MODE ? 2000 : 30000));
        } else {
          this.cache.updateLoanStatus(loan.loanId, "ACTIVE");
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

    // Partial recovery
    if (balance > 0) {
      const mnemonic = this.cache.getBorrowerMnemonic(loan.agentDid);
      if (mnemonic) {
        try {
          const txHash = await this.wdk.collectRepayment(mnemonic, balance, loan.token);
          console.log(`[RevenueWatcher] Partial recovery: ${balance.toFixed(2)} ${loan.token}. TX: ${txHash.slice(0, 18)}...`);
        } catch (err) {
          console.error("[RevenueWatcher] Partial recovery failed:", (err as Error).message);
        }
      }
    }

    await this.triggerDefault(loan);
  }

  private async triggerDefault(loan: LoanRecord): Promise<void> {
    this.stopWatching(loan.loanId);
    this.cache.updateLoanStatus(loan.loanId, "DEFAULTED");

    const txHash = await this.ledger.logEvent({
      agentDid: loan.agentDid,
      eventType: "DEFAULT",
      loanId: loan.loanId,
      amount: loan.principal,
      timestamp: Date.now(),
      txHash: "default",
    });

    await this.oracle.recordDefault(loan.agentDid);

    console.log(`[RevenueWatcher] ⚠️  Loan ${loan.loanId.slice(-12)} DEFAULTED. Agent blacklisted. TX: ${txHash.slice(0, 18)}...`);
    this.emit("default", { loanId: loan.loanId, agentDid: loan.agentDid, principalLost: loan.totalRepayment });
  }

  getActiveWatcherCount(): number { return this.activeWatchers.size; }
}
