import { ethers } from "ethers";
import { CreditEvent } from "../types";
import dotenv from "dotenv";
dotenv.config();

/**
 * OnChainLedger
 * -------------
 * Writes and reads credit events from the deployed FlowLendLedger
 * smart contract on Ethereum.
 *
 * The contract address must be set in .env as LEDGER_CONTRACT_ADDRESS.
 * Deploy first: npm run deploy:ledger
 *
 * No fallbacks. No demo modes. Real on-chain calls only.
 */

// Full ABI from FlowLendLedger.sol
const LEDGER_ABI = [
  "event CreditEventLogged(string indexed agentDid, string eventType, string loanId, uint256 amount, uint256 timestamp)",
  "function logCreditEvent(string agentDid, string eventType, string loanId, uint256 amount) external",
  "function getAgentScore(string agentDid) external view returns (uint256 issued, uint256 repaidOnTime, uint256 repaidLate, uint256 defaulted, bool blacklisted)",
  "function blacklistAgent(string agentDid, uint256 durationSeconds) external",
  "function isBlacklisted(string agentDid) external view returns (bool)",
  "function getLoanEventCount() external view returns (uint256)",
];

export interface NonceProvider {
  getNextPoolNonce(): Promise<{ nonce: number; release: () => void }>;
}

export class OnChainLedger {
  private provider: ethers.JsonRpcProvider;
  private signer: ethers.Wallet;
  private contract: ethers.Contract;
  private nonceProvider?: NonceProvider;

  constructor(poolPrivateKey: string, provider: ethers.JsonRpcProvider, nonceProvider?: NonceProvider) {
    const contractAddress = process.env.LEDGER_CONTRACT_ADDRESS;
    if (!contractAddress || contractAddress === "0x0000000000000000000000000000000000000000") {
      throw new Error(
        "LEDGER_CONTRACT_ADDRESS is required in .env\n" +
        "Deploy the contract first: npm run deploy:ledger\n" +
        "Then add the printed address to .env as LEDGER_CONTRACT_ADDRESS"
      );
    }

    this.provider = provider;
    this.nonceProvider = nonceProvider;
    this.signer = new ethers.Wallet(poolPrivateKey, this.provider);
    this.contract = new ethers.Contract(contractAddress, LEDGER_ABI, this.signer);

    console.log(`[Ledger] Contract ready at ${contractAddress}`);
  }

  /**
   * Log a credit event on-chain — immutable, permanent, visible to all.
   * Throws on failure. No fallback, no local logging.
   */
  async logEvent(event: CreditEvent): Promise<string> {
    const amountUnits = ethers.parseUnits(
      event.amount.toFixed(6),
      6 // USDT has 6 decimals
    );

    let txHash = "";

    if (this.nonceProvider) {
      const { nonce, release } = await this.nonceProvider.getNextPoolNonce();
      try {
        const tx = await this.contract.logCreditEvent(
          event.agentDid,
          event.eventType,
          event.loanId,
          amountUnits,
          { nonce }
        );
        txHash = tx.hash;
        const receipt = await tx.wait();
        if (!receipt || receipt.status === 0) {
          throw new Error(`[Ledger] Logging failed. Agent: ${event.agentDid}, TX: ${receipt?.hash}`);
        }
      } finally {
        release();
      }
    } else {
      const tx = await this.contract.logCreditEvent(
        event.agentDid,
        event.eventType,
        event.loanId,
        amountUnits
      );
      txHash = tx.hash;
      await tx.wait();
    }

    console.log(`[Ledger] ${event.eventType} logged on-chain for ${event.agentDid}: ${txHash}`);
    return txHash;
  }

  /**
   * Read an agent's on-chain credit data.
   * Returns real contract state. Throws on network error.
   */
  async getAgentOnChainData(agentDid: string): Promise<{
    issued: number;
    repaidOnTime: number;
    repaidLate: number;
    defaulted: number;
    isBlacklisted: boolean;
  }> {
    const [issued, repaidOnTime, repaidLate, defaulted, blacklisted] =
      await this.contract.getAgentScore(agentDid);

    return {
      issued: Number(issued),
      repaidOnTime: Number(repaidOnTime),
      repaidLate: Number(repaidLate),
      defaulted: Number(defaulted),
      isBlacklisted: blacklisted,
    };
  }

  /**
   * Blacklist a defaulted agent on-chain.
   * Throws on failure — blacklisting must succeed or the error must surface.
   */
  async blacklistAgent(agentDid: string, durationDays: number = 30): Promise<void> {
    const durationSeconds = durationDays * 24 * 60 * 60;

    const tx = await this.contract.blacklistAgent(agentDid, durationSeconds);
    const receipt = await tx.wait();

    if (!receipt || receipt.status === 0) {
      throw new Error(
        `[Ledger] Blacklist transaction failed for agent ${agentDid}. TX: ${receipt?.hash}`
      );
    }

    console.log(
      `[Ledger] Agent ${agentDid} blacklisted on-chain for ${durationDays} days. TX: ${receipt.hash}`
    );
  }

  /**
   * Subscribe to on-chain credit events — real-time via ethers.js event listener.
   */
  onCreditEvent(
    callback: (agentDid: string, eventType: string, loanId: string) => void
  ): void {
    this.contract.on(
      "CreditEventLogged",
      (agentDid, eventType, loanId, amount, timestamp) => {
        callback(agentDid, eventType, loanId);
      }
    );
    console.log("[Ledger] Subscribed to on-chain CreditEventLogged events");
  }
}
