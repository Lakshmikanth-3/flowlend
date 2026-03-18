/**
 * FlowLend — Real Default Path Runner
 * -------------------------------------
 * Issues a real loan with a real configurable deadline.
 * Does NOT fund the borrower — so the deadline expires naturally.
 * Watches the RevenueWatcher detect the missed deadline and
 * trigger the real on-chain DEFAULT event + blacklist.
 *
 * Set TEST_DEFAULT_DEADLINE_HOURS in .env to control how long to wait.
 * Minimum recommended: 0.1 (6 minutes) for testnet testing.
 *
 * Usage:
 *   TEST_DEFAULT_DEADLINE_HOURS=0.1 npm run run:default-path
 */

import dotenv from "dotenv";
dotenv.config();

import axios from "axios";

const BASE = `http://localhost:${process.env.PORT || 3000}`;

async function runDefaultPath(): Promise<void> {
  const deadlineHours = parseFloat(
    process.env.TEST_DEFAULT_DEADLINE_HOURS || "0.1"
  );

  console.log("\n══════════════════════════════════════════");
  console.log("  FlowLend — Default Path");
  console.log(`  BadBot-3: borrow → miss deadline (${deadlineHours}h) → blacklisted`);
  console.log("══════════════════════════════════════════\n");

  if (deadlineHours < 0.05) {
    throw new Error(
      "TEST_DEFAULT_DEADLINE_HOURS must be at least 0.05 (3 minutes). " +
      "Shorter deadlines risk blockchain confirmation timing issues."
    );
  }

  const agentDid = `did:key:BadBot3-${Date.now()}`;

  console.log(`Step 1: Submitting loan request with ${deadlineHours}h deadline...`);

  const { data: result } = await axios.post(`${BASE}/api/loan-request`, {
    agentDid,
    walletAddress: process.env.BORROWER_TEST_WALLET,
    amountUsdt: parseFloat(process.env.TEST_LOAN_AMOUNT || "30"),
    token: "USDT",
    expectedRevenue: parseFloat(process.env.TEST_EXPECTED_REVENUE || "80"),
    taskType: "translation",
    deadlineHours,
    clientWallet: process.env.TEST_CLIENT_WALLET,
    requestedAt: Date.now(),
  });

  if (!result.approved) {
    console.log(`\nLoan rejected: ${result.reason}`);
    process.exit(1);
  }

  console.log(`\nLoan ISSUED`);
  console.log(`  Loan ID:   ${result.loan.loanId}`);
  console.log(`  Deadline:  ${deadlineHours} hours from now`);
  console.log(`\nStep 2: NOT funding the borrower wallet.`);
  console.log(`        Deadline will expire in ~${Math.round(deadlineHours * 60)} minutes.`);
  console.log(`        RevenueWatcher will detect the miss and trigger DEFAULT.`);
  console.log(`\nWatch the dashboard: ${BASE}`);
  console.log(`Check agent ${agentDid} score after DEFAULT — it will be destroyed.`);
}

runDefaultPath().catch((err) => {
  console.error("Runner failed:", err.message);
  process.exit(1);
});
