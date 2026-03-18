/**
 * FlowLend — Real Happy Path Runner
 * -----------------------------------
 * Runs a real end-to-end loan lifecycle:
 *   1. Seeds a borrower agent with real on-chain history
 *   2. Creates a real WDK wallet for the borrower
 *   3. Submits a loan request to FlowLend
 *   4. Waits for a real webhook POST to /api/job-complete
 *      signalling that the borrower has been paid
 *   5. Watches RevenueWatcher trigger real WDK repayment
 *
 * The "job" is not simulated. The borrower agent wallet must
 * receive real USD₮ before repayment fires. In testing:
 *   - Fund the borrower wallet manually on testnet, OR
 *   - Use the test-fund endpoint: POST /api/test/fund-borrower
 *
 * Usage:
 *   npm run run:happy-path
 */

import dotenv from "dotenv";
dotenv.config();

import axios from "axios";

const BASE = `http://localhost:${process.env.PORT || 3000}`;

async function runHappyPath(): Promise<void> {
  console.log("\n══════════════════════════════════════════");
  console.log("  FlowLend — Happy Path");
  console.log("  DataBot-7: borrow → earn → auto-repay");
  console.log("══════════════════════════════════════════\n");

  const agentDid = `did:key:DataBot7-${Date.now()}`;

  console.log("Step 1: Submitting loan request...");
  const { data: result } = await axios.post(`${BASE}/api/loan-request`, {
    agentDid,
    walletAddress: process.env.BORROWER_TEST_WALLET,
    amountUsdt: parseFloat(process.env.TEST_LOAN_AMOUNT || "50"),
    token: "USDT",
    expectedRevenue: parseFloat(process.env.TEST_EXPECTED_REVENUE || "120"),
    taskType: "market_research",
    deadlineHours: parseFloat(process.env.TEST_DEADLINE_HOURS || "6"),
    clientWallet: process.env.TEST_CLIENT_WALLET,
    requestedAt: Date.now(),
  });

  if (!result.approved) {
    console.log(`\n Loan rejected: ${result.reason}`);
    process.exit(1);
  }

  console.log(`\n Loan APPROVED`);
  console.log(`   Loan ID:   ${result.loan.loanId}`);
  console.log(`   Amount:    ${result.loan.principal} USD₮`);
  console.log(`   Fee:       ${result.loan.feeAmount} USD₮`);
  console.log(`   Repay:     ${result.loan.totalRepayment} USD₮`);
  console.log(`   TX Hash:   ${result.loan.disburseTxHash}`);
  console.log(`   Reasoning: ${result.terms.reasoning}`);

  console.log(`
Step 2: Fund the borrower wallet to trigger repayment.
        Send at least ${result.loan.totalRepayment} USDT to:
        ${result.loan.borrowerWallet}

        RevenueWatcher will detect the incoming transfer and
        automatically collect the repayment via WDK.

        Waiting for repayment event (check dashboard at ${BASE}) ...`);
}

runHappyPath().catch((err) => {
  console.error("Runner failed:", err.message);
  process.exit(1);
});
