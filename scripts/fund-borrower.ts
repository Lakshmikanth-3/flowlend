import { ethers } from "ethers";
import dotenv from "dotenv";
dotenv.config();

/**
 * fund-borrower.ts
 * ----------------
 * Transfers test USDT from the pool wallet to a borrower test wallet.
 * Used to set up the demo / happy-path scenario:
 *   the borrower wallet must have USDT for the RevenueWatcher to detect
 *   incoming revenue and trigger automatic repayment.
 *
 * Usage:
 *   npm run fund:borrower
 *
 * Requires in .env:
 *   WDK_MNEMONIC         — pool wallet mnemonic
 *   BORROWER_TEST_WALLET — address to fund
 *   USDT_CONTRACT_ADDRESS
 *   ETH_RPC_URL
 *   TEST_FUND_AMOUNT     — optional, defaults to 100 USDT
 */

const ERC20_ABI = [
  "function transfer(address to, uint256 amount) returns (bool)",
  "function balanceOf(address) view returns (uint256)",
];

async function fundBorrower(): Promise<void> {
  const rpcUrl = process.env.ETH_RPC_URL;
  if (!rpcUrl) throw new Error("ETH_RPC_URL is required in .env");

  const mnemonic = process.env.WDK_MNEMONIC?.replace(/"/g, "").trim();
  if (!mnemonic) throw new Error("WDK_MNEMONIC is required in .env");

  const borrowerWallet = process.env.BORROWER_TEST_WALLET;
  if (!borrowerWallet) throw new Error("BORROWER_TEST_WALLET is required in .env");

  const usdtAddress = process.env.USDT_CONTRACT_ADDRESS;
  if (!usdtAddress) throw new Error("USDT_CONTRACT_ADDRESS is required in .env");

  const fundAmount = parseFloat(process.env.TEST_FUND_AMOUNT || "100");

  const provider = new ethers.JsonRpcProvider(rpcUrl);
  const poolWallet = ethers.Wallet.fromPhrase(mnemonic).connect(provider);
  const usdt = new ethers.Contract(usdtAddress, ERC20_ABI, poolWallet);

  console.log("─────────────────────────────────────────────");
  console.log("FlowLend — Fund Borrower Test Wallet");
  console.log("─────────────────────────────────────────────");
  console.log(`Pool wallet:     ${poolWallet.address}`);
  console.log(`Borrower wallet: ${borrowerWallet}`);
  console.log(`Amount:          ${fundAmount} USDT`);

  // Check pool balance first
  const poolBalance = await usdt.balanceOf(poolWallet.address);
  const poolBalanceFormatted = parseFloat(ethers.formatUnits(poolBalance, 6));
  console.log(`Pool USDT balance: ${poolBalanceFormatted}`);

  if (poolBalanceFormatted < fundAmount) {
    throw new Error(
      `Insufficient pool balance. Have: ${poolBalanceFormatted} USDT, Need: ${fundAmount} USDT\n` +
      `Fund the pool wallet (${poolWallet.address}) with Sepolia USDT first.`
    );
  }

  const amountUnits = ethers.parseUnits(fundAmount.toFixed(6), 6);
  console.log(`\nTransferring ${fundAmount} USDT to borrower...`);

  const tx = await usdt.transfer(borrowerWallet, amountUnits);
  const receipt = await tx.wait();

  if (!receipt || receipt.status === 0) {
    throw new Error(`Transfer failed. TX: ${receipt?.hash}`);
  }

  const newBalance = await usdt.balanceOf(borrowerWallet);
  console.log(`\n✅ Transfer confirmed: ${receipt.hash}`);
  console.log(`   Borrower USDT balance: ${ethers.formatUnits(newBalance, 6)}`);
  console.log(`\nThe borrower wallet is now funded.`);
  console.log(`Run: npm run run:happy-path`);
}

fundBorrower().catch((err) => {
  console.error("❌ Funding failed:", err.message);
  process.exit(1);
});
