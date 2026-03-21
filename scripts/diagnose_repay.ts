import { ethers } from "ethers";
import dotenv from "dotenv";
dotenv.config();

const BORROWER = "0x0d8f383AE63511e71E005B049d511D46134Ae6fE";
const BORROWER_MNEMONIC = "drum pumpkin judge bitter lyrics oak peanut infant attract glance size cinnamon";

async function diagnose() {
  const provider = new ethers.JsonRpcProvider(process.env.ETH_RPC_URL);
  const USDT = process.env.USDT_CONTRACT_ADDRESS!;
  const abi = ["function balanceOf(address) view returns (uint256)"];
  const contract = new ethers.Contract(USDT, abi, provider);

  // Derive the address from mnemonic to verify match
  const derived = ethers.Wallet.fromPhrase(BORROWER_MNEMONIC);
  console.log("=== BORROWER WALLET DIAGNOSTICS ===");
  console.log("Expected wallet:", BORROWER);
  console.log("Derived wallet: ", derived.address);
  console.log("Mnemonic match:", derived.address.toLowerCase() === BORROWER.toLowerCase() ? "✅ YES" : "❌ NO — MISMATCH!");
  console.log("");

  const ethBal = await provider.getBalance(BORROWER);
  const usdtBal = await contract.balanceOf(BORROWER);
  console.log("=== BALANCES ===");
  console.log("ETH:  ", ethers.formatEther(ethBal), "ETH");
  console.log("USDT: ", ethers.formatUnits(usdtBal, 6), "USDT");
  console.log("");

  // Check if ETH is enough for gas
  const minGasNeeded = ethers.parseEther("0.00001");
  if (ethBal < minGasNeeded) {
    console.log("❌ PROBLEM: NOT ENOUGH ETH FOR GAS!");
    console.log("   Need at least 0.00001 ETH. Wallet has", ethers.formatEther(ethBal));
    console.log("   FIX: Fund the borrower wallet with ETH via faucet:");
    console.log("   https://faucet.quicknode.com/base/sepolia");
  } else {
    console.log("✅ ETH OK for gas");
  }

  // Check USDT for repayment (needs at least 0.000011 for the test loan)
  const needUsdt = 0.000012;
  const hasUsdt = parseFloat(ethers.formatUnits(usdtBal, 6));
  if (hasUsdt < needUsdt) {
    console.log(`❌ PROBLEM: NOT ENOUGH USDT FOR REPAYMENT!`);
    console.log(`   Need: ${needUsdt} USDT. Wallet has: ${hasUsdt} USDT`);
    console.log(`   FIX: Click "Simulate Revenue" button before the loan deadline, OR`);
    console.log(`   Run: npx ts-node scripts/fund-borrower.ts`);
  } else {
    console.log(`✅ USDT OK for repayment (${hasUsdt} USDT available)`);
  }
}

diagnose().catch(console.error);
