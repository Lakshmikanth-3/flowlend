import { ethers } from "ethers";
import * as fs from "fs";
import * as path from "path";
import dotenv from "dotenv";
dotenv.config();

/**
 * Deploy FlowLendLedger contract to Ethereum.
 * Run once before starting FlowLend:
 *   npm run deploy:ledger
 * Then copy the printed address into .env as LEDGER_CONTRACT_ADDRESS
 */
async function deploy(): Promise<void> {
  const rpcUrl = process.env.ETH_RPC_URL;
  if (!rpcUrl) throw new Error("ETH_RPC_URL is required in .env");

  const mnemonic = process.env.WDK_MNEMONIC;
  if (!mnemonic) throw new Error("WDK_MNEMONIC is required in .env");

  const provider = new ethers.JsonRpcProvider(rpcUrl);
  const wallet = ethers.Wallet.fromPhrase(mnemonic).connect(provider);

  console.log(`Deploying from: ${wallet.address}`);
  const balance = await provider.getBalance(wallet.address);
  console.log(`Balance: ${ethers.formatEther(balance)} ETH`);

  if (balance === 0n) {
    throw new Error("Deployer wallet has no ETH for gas. Fund it first.");
  }

  // Read compiled ABI and bytecode from Hardhat artifacts
  const artifactPath = path.join(
    process.cwd(),
    "artifacts",
    "contracts",
    "FlowLendLedger.sol",
    "FlowLendLedger.json"
  );

  if (!fs.existsSync(artifactPath)) {
    throw new Error(
      "Contract not compiled. Run: npx hardhat compile"
    );
  }

  const artifact = JSON.parse(fs.readFileSync(artifactPath, "utf-8"));
  const factory = new ethers.ContractFactory(
    artifact.abi,
    artifact.bytecode,
    wallet
  );

  console.log("Deploying FlowLendLedger...");
  const contract = await factory.deploy();
  await contract.waitForDeployment();

  const address = await contract.getAddress();
  const receipt = await provider.getTransactionReceipt(
    contract.deploymentTransaction()!.hash
  );

  console.log(`\n✅ FlowLendLedger deployed successfully`);
  console.log(`   Contract address: ${address}`);
  console.log(`   TX hash:          ${receipt?.hash}`);
  console.log(`   Block:            ${receipt?.blockNumber}`);
  console.log(`\nAdd to .env:`);
  console.log(`   LEDGER_CONTRACT_ADDRESS=${address}`);
}

deploy().catch((err) => {
  console.error("Deployment failed:", err.message);
  process.exit(1);
});
