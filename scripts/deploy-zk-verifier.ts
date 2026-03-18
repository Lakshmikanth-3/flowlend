import { ethers } from "ethers";
import * as fs from "fs";
import * as path from "path";
import dotenv from "dotenv";
dotenv.config();

/**
 * deploy-zk-verifier.ts
 * ---------------------
 * Deploys the auto-generated Groth16 Solidity verifier contract to Sepolia.
 * The verifier contract must first be exported from the compiled .zkey:
 *   npm run setup:zk   (this compiles the circuit and exports Verifier.sol)
 *
 * Then run this script:
 *   npm run deploy:zk-verifier
 *
 * Copy the printed address into .env as:
 *   ZK_VERIFIER_CONTRACT_ADDRESS=0x...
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
    throw new Error("Insufficient ETH for gas. Need at least 0.01 Sepolia ETH.");
  }

  // Look for the generated Verifier artifact from snarkjs
  const possiblePaths = [
    path.join(process.cwd(), "artifacts", "contracts", "CreditProofVerifier.sol", "Groth16Verifier.json"),
    path.join(process.cwd(), "artifacts", "contracts", "Verifier.sol", "Groth16Verifier.json"),
  ];

  let artifactPath = possiblePaths.find(p => fs.existsSync(p));

  if (!artifactPath) {
    throw new Error(
      "ZK Verifier contract not compiled.\n" +
      "Step 1: Run 'npm run setup:zk' to compile the circuit and export Verifier.sol\n" +
      "Step 2: Run 'npx hardhat compile' to compile the exported Solidity verifier\n" +
      "Step 3: Re-run 'npm run deploy:zk-verifier'"
    );
  }

  const artifact = JSON.parse(fs.readFileSync(artifactPath, "utf-8"));
  const factory = new ethers.ContractFactory(artifact.abi, artifact.bytecode, wallet);

  console.log("\nDeploying ZK Credit Proof Verifier...");
  const contract = await factory.deploy();
  await contract.waitForDeployment();

  const address = await contract.getAddress();
  const receipt = await provider.getTransactionReceipt(
    contract.deploymentTransaction()!.hash
  );

  console.log(`\n✅ ZK Verifier deployed successfully`);
  console.log(`   Contract address: ${address}`);
  console.log(`   TX hash:          ${receipt?.hash}`);
  console.log(`   Block:            ${receipt?.blockNumber}`);
  console.log(`\nAdd to .env:`);
  console.log(`   ZK_VERIFIER_CONTRACT_ADDRESS=${address}`);
}

deploy().catch((err) => {
  console.error("❌ ZK Verifier deployment failed:", err.message);
  process.exit(1);
});
