/**
 * OnChainLedger — Real Ethereum or Demo Simulator
 * ─────────────────────────────────────────────────
 * DEMO MODE: in-memory ledger, fake tx hashes, instant responses.
 * REAL MODE: calls deployed FlowLendLedger.sol on Ethereum.
 */

import { ethers } from "ethers";
import { CreditEvent } from "../types";
import { DEMO_MODE } from "../wdk/WDKManager";
import dotenv from "dotenv";
dotenv.config();

// Minimal ABI from FlowLendLedger.sol
const LEDGER_ABI = [
  "event CreditEventLogged(string indexed agentDid, string eventType, string loanId, uint256 amount, uint256 timestamp)",
  "function logCreditEvent(string agentDid, string eventType, string loanId, uint256 amount) external",
  "function getAgentScore(string agentDid) external view returns (uint256 issued, uint256 repaidOnTime, uint256 repaidLate, uint256 defaulted, bool blacklisted)",
  "function blacklistAgent(string agentDid, uint256 durationSeconds) external",
  "function isBlacklisted(string agentDid) external view returns (bool)",
  "function getLoanEventCount() external view returns (uint256)",
];

// ─── In-memory demo ledger ─────────────────────────────────────────────────────
interface DemoAgentRecord {
  issued: number;
  repaidOnTime: number;
  repaidLate: number;
  defaulted: number;
  blacklistedUntilSec: number;
}

const demoLedger: Map<string, DemoAgentRecord> = new Map();
const demoEvents: any[] = [];

function getDemoRecord(agentDid: string): DemoAgentRecord {
  if (!demoLedger.has(agentDid)) {
    demoLedger.set(agentDid, { issued: 0, repaidOnTime: 0, repaidLate: 0, defaulted: 0, blacklistedUntilSec: 0 });
  }
  return demoLedger.get(agentDid)!;
}

function fakeTxHash(): string {
  return "0x" + Array.from({ length: 64 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
}

// ──────────────────────────────────────────────────────────────────────────────

export class OnChainLedger {
  private provider: ethers.JsonRpcProvider | null = null;
  private signer: ethers.Wallet | null = null;
  private contract: ethers.Contract | null = null;
  private eventCallbacks: Array<(agentDid: string, eventType: string, loanId: string) => void> = [];

  constructor(poolPrivateKey: string) {
    if (DEMO_MODE) {
      console.log("[Ledger] 🎭 Demo mode — in-memory ledger (no real contract)");
      return;
    }

    const rpcUrl = process.env.ETH_RPC_URL;
    if (!rpcUrl) throw new Error("ETH_RPC_URL required in .env");

    const contractAddress = process.env.LEDGER_CONTRACT_ADDRESS;
    if (!contractAddress || contractAddress.startsWith("0xDemo")) {
      throw new Error(
        "LEDGER_CONTRACT_ADDRESS required in .env.\n" +
        "Deploy first: npm run deploy:ledger\nOr set DEMO_MODE=true"
      );
    }

    this.provider = new ethers.JsonRpcProvider(rpcUrl);
    this.signer = new ethers.Wallet(poolPrivateKey, this.provider);
    this.contract = new ethers.Contract(contractAddress, LEDGER_ABI, this.signer);
    console.log(`[Ledger] Contract ready at ${contractAddress}`);
  }

  async logEvent(event: CreditEvent): Promise<string> {
    if (DEMO_MODE) {
      const rec = getDemoRecord(event.agentDid);
      const evtType = event.eventType;
      if (evtType === "LOAN_ISSUED") rec.issued += 1;
      else if (evtType === "REPAID_ON_TIME") rec.repaidOnTime += 1;
      else if (evtType === "REPAID_LATE") rec.repaidLate += 1;
      else if (evtType === "DEFAULT") rec.defaulted += 1;

      const txHash = fakeTxHash();
      demoEvents.push({ ...event, txHash, timestamp: Date.now() });

      console.log(`[Ledger] 📝 Demo event: ${event.eventType} for ${event.agentDid.slice(0, 30)}... [TX: ${txHash.slice(0, 18)}...]`);

      // Notify subscribers
      this.eventCallbacks.forEach(cb => cb(event.agentDid, event.eventType, event.loanId));

      return txHash;
    }

    const amountUnits = ethers.parseUnits(event.amount.toFixed(6), 6);
    const tx = await this.contract!.logCreditEvent(event.agentDid, event.eventType, event.loanId, amountUnits);
    const receipt = await tx.wait();
    if (!receipt || receipt.status === 0) {
      throw new Error(`[Ledger] Event logging failed. Event: ${event.eventType}, TX: ${receipt?.hash}`);
    }
    console.log(`[Ledger] ${event.eventType} on-chain for ${event.agentDid}: ${receipt.hash}`);
    return receipt.hash;
  }

  async getAgentOnChainData(agentDid: string): Promise<{
    issued: number;
    repaidOnTime: number;
    repaidLate: number;
    defaulted: number;
    isBlacklisted: boolean;
  }> {
    if (DEMO_MODE) {
      const rec = getDemoRecord(agentDid);
      const nowSec = Math.floor(Date.now() / 1000);
      return {
        issued: rec.issued,
        repaidOnTime: rec.repaidOnTime,
        repaidLate: rec.repaidLate,
        defaulted: rec.defaulted,
        isBlacklisted: rec.blacklistedUntilSec > nowSec,
      };
    }

    const [issued, repaidOnTime, repaidLate, defaulted, blacklisted] =
      await this.contract!.getAgentScore(agentDid);
    return {
      issued: Number(issued),
      repaidOnTime: Number(repaidOnTime),
      repaidLate: Number(repaidLate),
      defaulted: Number(defaulted),
      isBlacklisted: blacklisted,
    };
  }

  async blacklistAgent(agentDid: string, durationDays: number = 30): Promise<void> {
    if (DEMO_MODE) {
      const rec = getDemoRecord(agentDid);
      rec.blacklistedUntilSec = Math.floor(Date.now() / 1000) + durationDays * 86400;
      console.log(`[Ledger] 🚫 Demo blacklist: ${agentDid.slice(0, 30)}... for ${durationDays} days`);
      return;
    }

    const durationSec = durationDays * 86400;
    const tx = await this.contract!.blacklistAgent(agentDid, durationSec);
    const receipt = await tx.wait();
    if (!receipt || receipt.status === 0) {
      throw new Error(`[Ledger] Blacklist tx failed for ${agentDid}`);
    }
    console.log(`[Ledger] Agent ${agentDid} blacklisted on-chain for ${durationDays} days`);
  }

  onCreditEvent(callback: (agentDid: string, eventType: string, loanId: string) => void): void {
    if (DEMO_MODE) {
      this.eventCallbacks.push(callback);
      return;
    }
    this.contract!.on("CreditEventLogged", (agentDid, eventType, loanId) => {
      callback(agentDid, eventType, loanId);
    });
    console.log("[Ledger] Subscribed to on-chain CreditEventLogged events");
  }

  getDemoEvents(): any[] {
    return [...demoEvents];
  }
}
