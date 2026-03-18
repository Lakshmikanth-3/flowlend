/**
 * FlowLend — Multi-Borrower Test Runner
 * -------------------------------------
 * Creates 3 distinct borrower wallets with different credit histories
 * to demonstrate real lending protocol diversity.
 * 
 * Borrower Profiles:
 *   1. GoodBorrower-1: 8/10 loans repaid, 700 credit score
 *   2. AverageBorrower-2: 5/10 loans repaid, 500 credit score  
 *   3. NewBorrower-3: Fresh wallet, no history, 400 credit score (borderline)
 * 
 * Usage:
 *   npm run run:multi-borrower
 */

import dotenv from "dotenv";
dotenv.config();

import axios from "axios";
import { ethers } from "ethers";

const BASE = `http://localhost:${process.env.PORT || 3000}`;

interface BorrowerProfile {
  name: string;
  agentDid: string;
  wallet: ethers.HDNodeWallet;
  mnemonic: string;
  history: {
    loansTaken: number;
    loansRepaid: number;
    loansLate: number;
    loansDefaulted: number;
    taskSuccessRate: number;
    walletAgeDays: number;
    avgLoanSize: number;
    consecutiveRepayments: number;
  };
  loanAmount: number;
  expectedRevenue: number;
}

async function createBorrowerProfile(
  name: string,
  historyConfig: BorrowerProfile['history'],
  loanAmount: number
): Promise<BorrowerProfile> {
  // Generate fresh wallet
  const wallet = ethers.Wallet.createRandom();
  const mnemonic = wallet.mnemonic?.phrase || '';
  
  return {
    name,
    agentDid: `did:key:${name}-${Date.now()}`,
    wallet,
    mnemonic,
    history: historyConfig,
    loanAmount,
    expectedRevenue: loanAmount * 2.5, // 250% revenue expectation
  };
}

async function seedCreditHistory(agentDid: string, history: BorrowerProfile['history']) {
  await axios.post(`${BASE}/api/seed-history`, {
    agentDid,
    ...history,
  });
  console.log(`   Seeded: ${history.loansRepaid}/${history.loansTaken} repaid, score ~${300 + history.loansRepaid * 50 - history.loansDefaulted * 200}`);
}

async function submitLoan(borrower: BorrowerProfile): Promise<{ approved: boolean; loan?: any; reason?: string }> {
  const { data: result } = await axios.post(`${BASE}/api/loan-request`, {
    agentDid: borrower.agentDid,
    walletAddress: borrower.wallet.address,
    amountUsdt: borrower.loanAmount,
    token: "USDT",
    expectedRevenue: borrower.expectedRevenue,
    taskType: "data_processing",
    deadlineHours: 6,
    clientWallet: process.env.TEST_CLIENT_WALLET,
    requestedAt: Date.now(),
    borrowerMnemonic: borrower.mnemonic, // For auto-repayment
  });
  return result;
}

async function runMultiBorrowerTest(): Promise<void> {
  console.log("\n═══════════════════════════════════════════════════════════════");
  console.log("  FlowLend — Multi-Borrower Diversity Test");
  console.log("  3 distinct borrowers with different credit profiles");
  console.log("═══════════════════════════════════════════════════════════════\n");

  // Create 3 borrower profiles with different histories
  const borrowers: BorrowerProfile[] = [
    await createBorrowerProfile("GoodBorrower", {
      loansTaken: 10,
      loansRepaid: 10,
      loansLate: 0,
      loansDefaulted: 0,
      taskSuccessRate: 0.95,
      walletAgeDays: 90,
      avgLoanSize: 0.05,
      consecutiveRepayments: 10,
    }, 0.01),
    await createBorrowerProfile("AverageBorrower", {
      loansTaken: 8,
      loansRepaid: 6,
      loansLate: 2,
      loansDefaulted: 0,
      taskSuccessRate: 0.75,
      walletAgeDays: 60,
      avgLoanSize: 0.03,
      consecutiveRepayments: 3,
    }, 0.008),
    await createBorrowerProfile("NewBorrower", {
      loansTaken: 0,
      loansRepaid: 0,
      loansLate: 0,
      loansDefaulted: 0,
      taskSuccessRate: 0.5,
      walletAgeDays: 7,
      avgLoanSize: 0,
      consecutiveRepayments: 0,
    }, 0.005),
  ];

  console.log("Created 3 borrower wallets:");
  for (const b of borrowers) {
    console.log(`  ${b.name}: ${b.wallet.address}`);
  }
  console.log();

  // Step 1: Seed credit histories
  console.log("Step 1: Seeding credit histories...\n");
  for (const borrower of borrowers) {
    console.log(`${borrower.name}:`);
    await seedCreditHistory(borrower.agentDid, borrower.history);
  }
  console.log();

  // Step 2: Submit loan requests
  console.log("Step 2: Submitting loan requests...\n");
  const results: Array<{ borrower: BorrowerProfile; result: any }> = [];
  
  for (const borrower of borrowers) {
    console.log(`${borrower.name} requesting ${borrower.loanAmount} USDT...`);
    const result = await submitLoan(borrower);
    results.push({ borrower, result });
    
    if (result.approved) {
      console.log(`   ✅ APPROVED — Loan ID: ${result.loan.loanId}`);
      console.log(`      Amount: ${result.loan.principal} USDT`);
      console.log(`      Fee: ${result.loan.feeAmount} USDT`);
      console.log(`      TX: ${result.loan.disburseTxHash}`);
    } else {
      console.log(`   ❌ REJECTED — ${result.reason}`);
    }
    console.log();
  }

  // Step 3: Summary
  console.log("═══════════════════════════════════════════════════════════════");
  console.log("  Test Summary");
  console.log("═══════════════════════════════════════════════════════════════");
  
  const approved = results.filter(r => r.result.approved).length;
  const totalVolume = results
    .filter(r => r.result.approved)
    .reduce((sum, r) => sum + r.result.loan.principal, 0);
  
  console.log(`  Borrowers tested:     ${borrowers.length}`);
  console.log(`  Loans approved:       ${approved}/${borrowers.length}`);
  console.log(`  Total volume:         ${totalVolume.toFixed(6)} USDT`);
  console.log(`  Unique wallets:       ${new Set(borrowers.map(b => b.wallet.address)).size}`);
  
  console.log("\n  Borrower results:");
  for (const { borrower, result } of results) {
    const status = result.approved ? "✅ APPROVED" : "❌ REJECTED";
    console.log(`    ${borrower.name.padEnd(18)} ${status}`);
  }
  
  console.log("\n  Next steps:");
  console.log("  1. Fund borrower wallets to trigger auto-repayment");
  console.log("  2. Monitor repayment at http://localhost:3000/api/loans");
  console.log("  3. Verify on Base Sepolia explorer");
  console.log();
}

runMultiBorrowerTest().catch((err) => {
  console.error("Multi-borrower test failed:", err.message);
  process.exit(1);
});
