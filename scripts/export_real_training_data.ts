import { ethers } from "ethers";
import * as fs from "fs";
import * as path from "path";
import dotenv from "dotenv";
dotenv.config();

/**
 * export_real_training_data.ts
 * ----------------------------
 * Reads all CreditEventLogged events from the deployed FlowLendLedger contract
 * and exports them as a CSV file suitable for re-training the ML credit model
 * on real on-chain data.
 *
 * Run after accumulating at least 20 real loan cycles on Sepolia:
 *   npm run export:training-data
 *
 * Output: data/real_agent_history.csv
 * Then re-train: npm run setup:ml
 */

const LEDGER_ABI = [
  "event CreditEventLogged(string indexed agentDid, string eventType, string loanId, uint256 amount, uint256 timestamp)",
  "function getLoanEventCount() external view returns (uint256)",
];

interface AgentSummary {
  agentDid: string;
  loansIssued: number;
  loansRepaidOnTime: number;
  loansRepaidLate: number;
  loansDefaulted: number;
  avgLoanAmount: number;
  totalVolume: number;
}

async function exportTrainingData(): Promise<void> {
  const rpcUrl = process.env.ETH_RPC_URL;
  if (!rpcUrl) throw new Error("ETH_RPC_URL is required in .env");

  const contractAddress = process.env.LEDGER_CONTRACT_ADDRESS;
  if (!contractAddress) throw new Error("LEDGER_CONTRACT_ADDRESS is required in .env");

  const provider = new ethers.JsonRpcProvider(rpcUrl);
  const contract = new ethers.Contract(contractAddress, LEDGER_ABI, provider);

  console.log("─────────────────────────────────────────────");
  console.log("FlowLend — Export Real Training Data");
  console.log(`Contract: ${contractAddress}`);
  console.log("─────────────────────────────────────────────");

  // Query all CreditEventLogged events from recent blocks (avoid 10k range limit)
  const filter = contract.filters.CreditEventLogged();
  console.log("Querying on-chain credit events...");

  const currentBlock = await provider.getBlockNumber();
  const fromBlock = Math.max(0, currentBlock - 5000); // Last 5000 blocks to stay under 10k limit
  
  const events = await contract.queryFilter(filter, fromBlock, "latest");
  console.log(`Found ${events.length} on-chain events (blocks ${fromBlock}-${currentBlock}).`);

  if (events.length < 10) {
    console.warn(
      `⚠️  Only ${events.length} events found. Run at least 20 loan cycles before retraining.`
    );
  }

  // Aggregate by agent DID
  const agentMap: Record<string, AgentSummary> = {};

  for (const event of events) {
    if (!("args" in event)) continue;
    const args = event.args as any;
    const did: string = args.agentDid;
    const eventType: string = args.eventType;
    const amount = parseFloat(ethers.formatUnits(args.amount ?? 0n, 6));

    if (!agentMap[did]) {
      agentMap[did] = {
        agentDid: did,
        loansIssued: 0,
        loansRepaidOnTime: 0,
        loansRepaidLate: 0,
        loansDefaulted: 0,
        avgLoanAmount: 0,
        totalVolume: 0,
      };
    }

    const a = agentMap[did];
    if (eventType === "LOAN_ISSUED") {
      a.loansIssued++;
      a.totalVolume += amount;
      a.avgLoanAmount = a.totalVolume / a.loansIssued;
    } else if (eventType === "REPAID_ON_TIME") {
      a.loansRepaidOnTime++;
    } else if (eventType === "REPAID_LATE") {
      a.loansRepaidLate++;
    } else if (eventType === "DEFAULT") {
      a.loansDefaulted++;
    }
  }

  const agents = Object.values(agentMap);
  console.log(`\nAggregated data for ${agents.length} unique agents.`);

  // Build CSV
  const headers = [
    "loans_taken",
    "repay_rate",
    "default_rate",
    "late_rate",
    "avg_loan_size",
    "consecutive_repayments",   // approximated from on-chain
    "did_default",              // label: 1 = defaulted, 0 = clean
  ];

  const rows = agents.map(a => {
    const total = a.loansIssued;
    const repayRate = total > 0 ? (a.loansRepaidOnTime + a.loansRepaidLate) / total : 0;
    const defaultRate = total > 0 ? a.loansDefaulted / total : 0;
    const lateRate = total > 0 ? a.loansRepaidLate / (a.loansRepaidOnTime + a.loansRepaidLate || 1) : 0;
    const didDefault = a.loansDefaulted > 0 ? 1 : 0;
    const consecutiveApprox = a.loansDefaulted === 0 ? a.loansRepaidOnTime : 0;

    return [
      total,
      repayRate.toFixed(4),
      defaultRate.toFixed(4),
      lateRate.toFixed(4),
      a.avgLoanAmount.toFixed(2),
      consecutiveApprox,
      didDefault,
    ].join(",");
  });

  const csvContent = [headers.join(","), ...rows].join("\n");

  // Write to data/ directory
  const dataDir = path.join(process.cwd(), "data");
  if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir);

  const outputPath = path.join(dataDir, "real_agent_history.csv");
  fs.writeFileSync(outputPath, csvContent);

  console.log(`\n✅ Training data exported to: ${outputPath}`);
  console.log(`   Rows: ${rows.length}`);
  console.log(`\nNow re-train the ML model:`);
  console.log(`   npm run setup:ml`);
}

exportTrainingData().catch((err) => {
  console.error("❌ Export failed:", err.message);
  process.exit(1);
});
