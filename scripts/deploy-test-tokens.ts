import { ethers } from "ethers";
import * as fs from "fs";
import * as path from "path";
import dotenv from "dotenv";
dotenv.config();

/**
 * deploy-test-tokens.ts
 * ----------------------
 * Deploys two distinct ERC-20 test tokens on Sepolia for USA₮ and XAU₮ testing.
 * This makes USAT_CONTRACT_ADDRESS and XAUT_CONTRACT_ADDRESS genuinely different
 * from USDT_CONTRACT_ADDRESS.
 *
 * Run: npm run deploy:test-tokens
 * Then copy the printed addresses into .env
 */

async function deploy(): Promise<void> {
  const rpcUrl = process.env.ETH_RPC_URL;
  if (!rpcUrl) throw new Error("ETH_RPC_URL is required in .env");

  const mnemonic = process.env.WDK_MNEMONIC?.replace(/"/g, "").trim();
  if (!mnemonic) throw new Error("WDK_MNEMONIC is required in .env");

  const provider = new ethers.JsonRpcProvider(rpcUrl);
  const wallet = ethers.Wallet.fromPhrase(mnemonic).connect(provider);

  console.log(`Deployer: ${wallet.address}`);
  const balance = await provider.getBalance(wallet.address);
  console.log(`ETH balance: ${ethers.formatEther(balance)} ETH`);

  if (balance < ethers.parseEther("0.01")) {
    throw new Error("Insufficient ETH for gas. Fund the deployer wallet with at least 0.01 Sepolia ETH.");
  }

  // Read compiled artifact
  const artifactPath = path.join(
    process.cwd(),
    "artifacts",
    "contracts",
    "TestERC20.sol",
    "TestERC20.json"
  );

  if (!fs.existsSync(artifactPath)) {
    throw new Error(
      "TestERC20 not compiled. Run: npx hardhat compile\n" +
      "Then re-run: npm run deploy:test-tokens"
    );
  }

  const artifact = JSON.parse(fs.readFileSync(artifactPath, "utf-8"));
  const factory = new ethers.ContractFactory(artifact.abi, artifact.bytecode, wallet);

  // Deploy USA₮ (1,000,000 initial supply)
  console.log("\nDeploying USA₮ test token...");
  const usatContract = await factory.deploy("US Tether Test", "USAT", 1_000_000);
  await usatContract.waitForDeployment();
  const usatAddress = await usatContract.getAddress();
  console.log(`✅ USAT deployed: ${usatAddress}`);

  // Wait for nonce to sync before second deployment
  console.log("Waiting for nonce sync...");
  await new Promise(r => setTimeout(r, 3000));

  // Deploy XAU₮ (100,000 initial supply — gold-backed, smaller supply)
  console.log("\nDeploying XAU₮ test token...");
  const xautContract = await factory.deploy("Gold Tether Test", "XAUT", 100_000);
  await xautContract.waitForDeployment();
  const xautAddress = await xautContract.getAddress();
  console.log(`✅ XAUT deployed: ${xautAddress}`);

  console.log("\n─────────────────────────────────────────────");
  console.log("Add these to your .env:");
  console.log(`USAT_CONTRACT_ADDRESS=${usatAddress}`);
  console.log(`XAUT_CONTRACT_ADDRESS=${xautAddress}`);
  console.log("─────────────────────────────────────────────");
}

deploy().catch((err) => {
  console.error("❌ Deployment failed:", err.message);
  process.exit(1);
});
