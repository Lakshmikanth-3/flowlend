import { ethers } from "ethers";
import dotenv from "dotenv";
dotenv.config();

const ERC20_ABI = [
  "function transfer(address to, uint256 amount) returns (bool)",
  "function balanceOf(address) view returns (uint256)",
];

async function fundAnyWallet(toAddress: string, amount: string): Promise<void> {
  const rpcUrl = process.env.ETH_RPC_URL;
  if (!rpcUrl) throw new Error("ETH_RPC_URL is required in .env");

  const mnemonic = process.env.WDK_MNEMONIC?.replace(/"/g, "").trim();
  if (!mnemonic) throw new Error("WDK_MNEMONIC is required in .env");

  const usdtAddress = process.env.USDT_CONTRACT_ADDRESS;
  if (!usdtAddress) throw new Error("USDT_CONTRACT_ADDRESS is required in .env");

  const fundAmount = parseFloat(amount);

  const provider = new ethers.JsonRpcProvider(rpcUrl);
  const poolWallet = ethers.Wallet.fromPhrase(mnemonic).connect(provider);
  const usdt = new ethers.Contract(usdtAddress, ERC20_ABI, poolWallet);

  console.log("─────────────────────────────────────────────");
  console.log("FlowLend — Fund Any Borrower Wallet");
  console.log("─────────────────────────────────────────────");
  console.log(`Pool wallet:     ${poolWallet.address}`);
  console.log(`Borrower wallet: ${toAddress}`);
  console.log(`Amount:          ${fundAmount} USDT`);

  const poolBalance = await usdt.balanceOf(poolWallet.address);
  const poolBalanceFormatted = parseFloat(ethers.formatUnits(poolBalance, 6));
  console.log(`Pool USDT balance: ${poolBalanceFormatted}`);

  if (poolBalanceFormatted < fundAmount) {
    throw new Error(
      `Insufficient pool balance. Have: ${poolBalanceFormatted} USDT, Need: ${fundAmount} USDT`
    );
  }

  const amountUnits = ethers.parseUnits(fundAmount.toFixed(6), 6);
  console.log(`\nTransferring ${fundAmount} USDT to borrower...`);

  const tx = await usdt.transfer(toAddress, amountUnits);
  const receipt = await tx.wait();

  if (!receipt || receipt.status === 0) {
    throw new Error(`Transfer failed. TX: ${receipt?.hash}`);
  }

  const newBalance = await usdt.balanceOf(toAddress);
  console.log(`\n✅ Transfer confirmed: ${receipt.hash}`);
  console.log(`   Borrower USDT balance: ${ethers.formatUnits(newBalance, 6)}`);
  console.log(`\nThe borrower wallet is now funded.`);
  console.log(`RevenueWatcher should auto-collect repayment shortly...`);
}

const toAddress = process.argv[2];
const amount = process.argv[3] || "0.00002";

if (!toAddress) {
  console.error("Usage: npx ts-node scripts/fund-any-wallet.ts <address> [amount]");
  console.error("Example: npx ts-node scripts/fund-any-wallet.ts 0x0d8f383... 0.00002");
  process.exit(1);
}

fundAnyWallet(toAddress, amount).catch((err) => {
  console.error("❌ Funding failed:", err.message);
  process.exit(1);
});
