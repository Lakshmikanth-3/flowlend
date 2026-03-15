/**
 * WDKManager — Tether WDK Wrapper with Demo Simulator
 * ────────────────────────────────────────────────────
 * DEMO MODE (DEMO_MODE=true, default):
 *   - Fully simulated WDK environment — no real blockchain needed
 *   - Generates deterministic fake wallet addresses / mnemonics
 *   - Tracks balances in-memory
 *   - Emits realistic tx hashes
 *
 * REAL MODE (DEMO_MODE=false):
 *   - Requires WDK_MNEMONIC, ETH_RPC_URL, token contract addresses
 *   - Uses ethers.js to interact with real Ethereum networks
 */

import { ethers } from "ethers";
import { TokenType } from "../types";
import dotenv from "dotenv";
dotenv.config();

const DEMO_MODE = process.env.DEMO_MODE !== "false";

// ─── In-memory ledger for demo mode ───────────────────────────────────────────
const demoBalances: Map<string, Map<string, number>> = new Map();
const demoWallets: Map<string, { address: string; mnemonic: string; privateKey: string }> = new Map();
let demoTxCount = 1000;

function fakeTxHash(): string {
  return "0x" + Array.from({ length: 64 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
}

function fakeAddress(): string {
  return "0x" + Array.from({ length: 40 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
}

function getOrCreateDemoBalance(address: string, token: string): number {
  if (!demoBalances.has(address)) demoBalances.set(address, new Map());
  return demoBalances.get(address)!.get(token) ?? 0;
}

function setDemoBalance(address: string, token: string, amount: number) {
  if (!demoBalances.has(address)) demoBalances.set(address, new Map());
  demoBalances.get(address)!.set(token, amount);
}

// ─── Real wallet from mnemonic via ethers.js ──────────────────────────────────
function deriveRealAddress(mnemonic: string): string {
  try {
    const wallet = ethers.Wallet.fromPhrase(mnemonic);
    return wallet.address;
  } catch {
    return fakeAddress();
  }
}

// ─── Pool wallet state ─────────────────────────────────────────────────────────
let poolAddress: string = "";
let poolMnemonic: string = "";

export class WDKManager {
  private realProvider: ethers.JsonRpcProvider | null = null;
  private realPoolWallet: ethers.Wallet | null = null;

  constructor() {
    if (!DEMO_MODE) {
      const rpcUrl = process.env.ETH_RPC_URL;
      if (!rpcUrl) throw new Error("ETH_RPC_URL required when DEMO_MODE=false");
      this.realProvider = new ethers.JsonRpcProvider(rpcUrl);
      console.log("[WDK] Real mode — connected to Ethereum RPC");
    } else {
      console.log("[WDK] 🎭 Demo simulator active — no real blockchain needed");
    }
  }

  async initPoolWallet(): Promise<string> {
    const mnemonic = process.env.WDK_MNEMONIC;
    if (!mnemonic) throw new Error("WDK_MNEMONIC required in .env");
    poolMnemonic = mnemonic;

    if (DEMO_MODE) {
      // Derive a deterministic address from the mnemonic for consistency
      try {
        const wallet = ethers.Wallet.fromPhrase(mnemonic);
        poolAddress = wallet.address;
      } catch {
        poolAddress = "0xFlowLendPool" + "0".repeat(27);
      }
      const initBal = parseFloat(process.env.DEMO_POOL_BALANCE || "10000");
      setDemoBalance(poolAddress, "USDT", initBal);
      setDemoBalance(poolAddress, "USAT", initBal);
      setDemoBalance(poolAddress, "XAUT", 100); // less gold
      console.log(`[WDK] Demo pool wallet: ${poolAddress} (Balance: ${initBal} USDT)`);
    } else {
      const wallet = ethers.Wallet.fromPhrase(mnemonic).connect(this.realProvider!);
      this.realPoolWallet = wallet;
      poolAddress = wallet.address;
      console.log(`[WDK] Pool wallet: ${poolAddress}`);
    }
    return poolAddress;
  }

  async getPoolPrivateKey(): Promise<string> {
    const mnemonic = process.env.WDK_MNEMONIC || "test test test test test test test test test test test junk";
    try {
      const wallet = ethers.HDNodeWallet.fromPhrase(mnemonic, undefined, "m/44'/60'/0'/0/0");
      return wallet.privateKey;
    } catch {
      // Return a dummy private key for demo mode
      return "0x" + "a".repeat(64);
    }
  }

  async createBorrowerWallet(): Promise<{ address: string; mnemonic: string }> {
    if (DEMO_MODE) {
      const idx = demoWallets.size;
      const address = fakeAddress();
      // Use a real mnemonic derivation so it's consistent
      const wallet = ethers.Wallet.createRandom();
      const mnemonic = wallet.mnemonic?.phrase || `demo word${idx} word2 word3 word4 word5 word6 word7 word8 word9 word10 word11 word12`;
      const realAddr = wallet.address;
      demoWallets.set(realAddr, { address: realAddr, mnemonic, privateKey: wallet.privateKey });
      setDemoBalance(realAddr, "USDT", 0);
      console.log(`[WDK] Demo borrower wallet created: ${realAddr}`);
      return { address: realAddr, mnemonic };
    }
    // Real mode
    const wallet = ethers.Wallet.createRandom();
    return { address: wallet.address, mnemonic: wallet.mnemonic!.phrase };
  }

  async loadWallet(mnemonic: string): Promise<any> {
    if (DEMO_MODE) {
      return { mnemonic, address: deriveRealAddress(mnemonic) };
    }
    const wallet = ethers.Wallet.fromPhrase(mnemonic).connect(this.realProvider!);
    return wallet;
  }

  async getBalance(walletAddress: string, token: TokenType): Promise<number> {
    if (DEMO_MODE) {
      return getOrCreateDemoBalance(walletAddress, token);
    }
    // Real mode — would call ERC-20 balanceOf
    const tokenAddress = this.getTokenAddress(token);
    const erc20 = new ethers.Contract(
      tokenAddress,
      ["function balanceOf(address) view returns (uint256)"],
      this.realProvider!
    );
    const raw = await erc20.balanceOf(walletAddress);
    return parseFloat(ethers.formatUnits(raw, 6));
  }

  async sendFromPool(toAddress: string, amount: number, token: TokenType): Promise<string> {
    if (DEMO_MODE) {
      const poolBal = getOrCreateDemoBalance(poolAddress, token);
      if (poolBal < amount) {
        throw new Error(`[WDK] Insufficient pool balance. Have: ${poolBal} ${token}, Need: ${amount} ${token}`);
      }
      setDemoBalance(poolAddress, token, poolBal - amount);
      setDemoBalance(toAddress, token, getOrCreateDemoBalance(toAddress, token) + amount);
      const txHash = fakeTxHash();
      console.log(`[WDK] 💸 Demo transfer: ${amount} ${token} → ${toAddress} [TX: ${txHash.slice(0, 18)}...]`);
      return txHash;
    }
    // Real mode
    if (!this.realPoolWallet) throw new Error("[WDK] Pool wallet not initialized");
    const tokenAddress = this.getTokenAddress(token);
    const erc20 = new ethers.Contract(
      tokenAddress,
      ["function transfer(address to, uint256 amount) returns (bool)"],
      this.realPoolWallet
    );
    const amountUnits = ethers.parseUnits(amount.toFixed(6), 6);
    const tx = await erc20.transfer(toAddress, amountUnits);
    const receipt = await tx.wait();
    if (!receipt || receipt.status === 0) throw new Error(`[WDK] Transfer failed: ${receipt?.hash}`);
    return receipt.hash;
  }

  async collectRepayment(borrowerMnemonic: string, repaymentAmount: number, token: TokenType): Promise<string> {
    if (DEMO_MODE) {
      const borrowerWallet = ethers.Wallet.fromPhrase(borrowerMnemonic);
      const borrowerAddr = borrowerWallet.address;
      const borrowerBal = getOrCreateDemoBalance(borrowerAddr, token);
      if (borrowerBal < repaymentAmount) {
        throw new Error(`[WDK] Borrower has insufficient funds. Have: ${borrowerBal}, Need: ${repaymentAmount}`);
      }
      setDemoBalance(borrowerAddr, token, borrowerBal - repaymentAmount);
      setDemoBalance(poolAddress, token, getOrCreateDemoBalance(poolAddress, token) + repaymentAmount);
      const txHash = fakeTxHash();
      console.log(`[WDK] ✅ Demo repayment: ${repaymentAmount} ${token} ← ${borrowerAddr.slice(0, 10)}... [TX: ${txHash.slice(0, 18)}...]`);
      return txHash;
    }
    // Real mode
    const borrowerWallet = ethers.Wallet.fromPhrase(borrowerMnemonic).connect(this.realProvider!);
    const tokenAddress = this.getTokenAddress(token);
    const erc20 = new ethers.Contract(
      tokenAddress,
      ["function transfer(address to, uint256 amount) returns (bool)"],
      borrowerWallet
    );
    const amountUnits = ethers.parseUnits(repaymentAmount.toFixed(6), 6);
    const tx = await erc20.transfer(poolAddress, amountUnits);
    const receipt = await tx.wait();
    if (!receipt || receipt.status === 0) throw new Error(`[WDK] Repayment tx failed: ${receipt?.hash}`);
    return receipt.hash;
  }

  async pollBalance(walletAddress: string, token: TokenType): Promise<number> {
    return this.getBalance(walletAddress, token);
  }

  /** Simulate revenue arriving at the borrower wallet (demo only) */
  async simulateRevenueArrival(borrowerAddress: string, amount: number, token: TokenType): Promise<void> {
    if (!DEMO_MODE) {
      console.warn("[WDK] simulateRevenueArrival called in real mode — ignored");
      return;
    }
    const current = getOrCreateDemoBalance(borrowerAddress, token);
    setDemoBalance(borrowerAddress, token, current + amount);
    console.log(`[WDK] 🎭 Simulated ${amount} ${token} revenue → ${borrowerAddress.slice(0, 10)}...`);
  }

  async getPoolAddress(): Promise<string> {
    if (!poolAddress) throw new Error("[WDK] Pool wallet not initialized. Call initPoolWallet() first.");
    return poolAddress;
  }

  getTokenAddress(token: TokenType): string {
    const map: Record<TokenType, string | undefined> = {
      USDT: process.env.USDT_CONTRACT_ADDRESS,
      USAT: process.env.USAT_CONTRACT_ADDRESS,
      XAUT: process.env.XAUT_CONTRACT_ADDRESS,
    };
    const addr = map[token];
    if (!addr) throw new Error(`Token address for ${token} not set in .env`);
    return addr;
  }

  isDemoMode(): boolean {
    return DEMO_MODE;
  }

  getPoolMnemonic(): string {
    return poolMnemonic;
  }
}

export { DEMO_MODE };
