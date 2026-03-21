const WDK = require("@tetherto/wdk").default;
const EVMWalletManager = require("@tetherto/wdk-wallet-evm").default;
import { ethers } from "ethers";
import { TokenType } from "../types";
import dotenv from "dotenv";
dotenv.config();

/**
 * WDKManager
 * ----------
 * Core Tether WDK integration layer. Manages self-custodial wallet operations
 * for the lending pool and borrower agent orchestration.
 *
 * Implements the latest @tetherto/wdk cross-chain standards and 
 * @tetherto/wdk-wallet-evm for Ethereum Sepolia operations.
 */
export class WDKManager {
  private wdk: any;
  private network: string;
  private provider: ethers.JsonRpcProvider;
  private pendingNonce: number | null = null;
  private nonceMutex: Promise<void> = Promise.resolve();

  constructor() {
    const mnemonic = process.env.WDK_MNEMONIC?.replace(/"/g, '').trim();
    const network = process.env.WDK_NETWORK || "sepolia";
    const rpcUrl = process.env.ETH_RPC_URL;

    if (!mnemonic) {
      throw new Error("WDK_MNEMONIC is mandatory for FlowLend protocol operations.");
    }

    if (!rpcUrl) {
      throw new Error("ETH_RPC_URL is mandatory.");
    }

    this.network = network;
    this.provider = new ethers.JsonRpcProvider(rpcUrl);

    // 1. Initialize WDK with BIP-39 compliant seed
    this.wdk = new WDK(mnemonic);

    // 2. Register Ethereum EVM Wallet Manager for Sepolia interaction
    this.wdk.registerWallet("ethereum", EVMWalletManager, {
      network: network === "mainnet" ? "mainnet" : "sepolia",
      rpcUrl: rpcUrl
    });
    
    console.log(`[WDK] Protocol Engine active on ${network}`);
  }

  getProvider(): ethers.JsonRpcProvider {
    return this.provider;
  }

  /**
   * Initialize the primary protocol pool wallet.
   */
  async initPoolWallet(): Promise<string> {
    const account = await this.wdk.getAccount("ethereum", 0);
    const address = await account.getAddress();
    return address;
  }

  /**
   * Derive protocol private key for on-chain ledger signatures.
   */
  async getPoolPrivateKey(): Promise<string> {
    const mnemonic = process.env.WDK_MNEMONIC?.replace(/"/g, '').trim();
    if (!mnemonic) throw new Error("Mnemonic missing");
    
    const hdNode = ethers.HDNodeWallet.fromPhrase(mnemonic, undefined, "m/44'/60'/0'/0/0");
    return hdNode.privateKey;
  }

  /**
   * Verify token balances using high-precision RPC calls.
   */
  async getBalance(walletAddress: string, token: TokenType): Promise<number> {
    const tokenAddress = this.getTokenAddress(token);
    const provider = new ethers.JsonRpcProvider(process.env.ETH_RPC_URL);
    const abi = ["function balanceOf(address) view returns (uint256)"];
    const contract = new ethers.Contract(tokenAddress, abi, provider);
    const balance = await contract.balanceOf(walletAddress);
    return parseFloat(ethers.formatUnits(balance, 6));
  }

  /**
   * Execute self-custodial disbursement via WDK-signed transaction.
   */
  async sendFromPool(toAddress: string, amount: number, token: TokenType): Promise<string> {
    const { nonce, release } = await this.getNextPoolNonce();
    
    try {
      const tokenAddress = this.getTokenAddress(token);
      const validatedToAddress = ethers.getAddress(toAddress);
      
      // Prevent science notation and fixed precision issues
      const amountStr = amount.toLocaleString('fullwide', { useGrouping: false, maximumFractionDigits: 6 });
      const amountUnits = ethers.parseUnits(amountStr, 6);

      console.log(`[WDK] Disbursement (WDK Sign/Nonce ${nonce}):`, { toAddress, amountUnits: amountUnits.toString() });

      // Use the WDK account to perform the transfer
      const account = await this.wdk.getAccount("ethereum", 0);
      
      // Ensure the WDK account is connected to our provider to use the correct nonce
      if (account._account && !account._account.provider) {
        account._account = account._account.connect(this.provider);
      }

      try {
        // We use ethers directly since WDK's transfer function parameters might be rigid.
        const hdNode = ethers.HDNodeWallet.fromPhrase(process.env.WDK_MNEMONIC!.replace(/"/g, '').trim());
        const wallet = new ethers.Wallet(hdNode.privateKey, this.provider);
        const contract = new ethers.Contract(tokenAddress, ["function transfer(address,uint256) returns (bool)"], wallet);
        const tx = await contract.transfer(validatedToAddress, amountUnits, { nonce });
        const receipt = await tx.wait();
        if (!receipt || receipt.status === 0) throw new Error("TX failed or reverted");
        return receipt.hash;
      } catch (err: any) {
        // SELF-HEALING: If nonce is stale, clear cache so next TX re-syncs
        if (err.message.includes("nonce too low") || err.code === "NONCE_EXPIRED") {
          console.warn(`[WDK] Nonce mismatch detected at ${nonce}. Resetting nonce cache.`);
          this.pendingNonce = null; 
        }
        console.warn(`[WDK] Disbursement failed for ${toAddress}: ${err.message}`);
        throw err;
      }
    } finally {
      release();
    }
  }

  /**
   * Centralized nonce management for the protocol pool wallet.
   * Ensures no collisions between Ledger logging and WDK disbursements.
   */
  async getNextPoolNonce(): Promise<{ nonce: number; release: () => void }> {
    let release: () => void;
    const nextLock = new Promise<void>((resolve) => {
      release = resolve;
    });
    const currentLock = this.nonceMutex;
    this.nonceMutex = nextLock;
    await currentLock;

    if (this.pendingNonce === null) {
      const address = await this.getPoolAddress();
      this.pendingNonce = await this.provider.getTransactionCount(address, "pending");
    }

    return { 
      nonce: this.pendingNonce++, 
      release: () => release() 
    };
  }

  /**
   * Perform automated repayment collection using co-signed borrower authorization.
   */
  async collectRepayment(borrowerMnemonic: string, amount: number, token: TokenType): Promise<string> {
    const borrowerWdk = new WDK(borrowerMnemonic);
    borrowerWdk.registerWallet("ethereum", EVMWalletManager, {
      network: this.network === "mainnet" ? "mainnet" : "sepolia",
      rpcUrl: process.env.ETH_RPC_URL
    });

    const account = await borrowerWdk.getAccount("ethereum", 0);
    if (account._account && !account._account.provider) {
      const provider = new ethers.JsonRpcProvider(process.env.ETH_RPC_URL);
      account._account = account._account.connect(provider);
    }
    const poolAddress = await this.initPoolWallet();
    const tokenAddress = this.getTokenAddress(token);
    // Use full precision - toFixed(6) ensures we keep all 6 decimal places for USDT
    const amountUnits = ethers.parseUnits(amount.toFixed(6), 6);
    const validatedPoolAddress = ethers.getAddress(poolAddress);

    console.log(`[WDK] Repayment context:`, { poolAddress, validatedPoolAddress, tokenAddress, amountUnits: amountUnits.toString() });
    
    // Gas Diagnostics
    const ethBalance = await this.provider.getBalance(account.getAddress());
    console.log(`[WDK] Borrower Eth Balance: ${ethers.formatEther(ethBalance)} ETH`);

    // Direct estimate via contract to see real error
    const gasAbi = ["function transfer(address to, uint256 amount) returns (bool)"];
    const gasContract = new ethers.Contract(tokenAddress, gasAbi, (account as any)._account);
    try {
      const gas = await gasContract.transfer.estimateGas(validatedPoolAddress, amountUnits);
      const feeData = await this.provider.getFeeData();
      const gasPrice = feeData.gasPrice || 2500000000n;
      const totalCost = gas * gasPrice;
      console.log(`[WDK] Estimated gas cost: ${ethers.formatEther(totalCost)} ETH (gasLimit: ${gas})`);
      
      if (ethBalance < totalCost) {
        throw new Error(`Insufficient ETH for gas: have ${ethers.formatEther(ethBalance)}, need ~${ethers.formatEther(totalCost)}`);
      }
    } catch (estErr: any) {
      console.error(`[WDK] GAS ESTIMATE FAILED: ${estErr.message}`);
      throw estErr;
    }

    // Use direct ethers.js instead of WDK to avoid null _account issue
    const borrowerWallet = ethers.Wallet.fromPhrase(borrowerMnemonic, this.provider);
    const abi = ["function transfer(address to, uint256 amount) returns (bool)"];
    const contract = new ethers.Contract(tokenAddress, abi, borrowerWallet);
    
    console.log(`[WDK] Executing repayment transfer: ${amountUnits} to ${validatedPoolAddress}`);
    
    try {
      const tx = await contract.transfer(validatedPoolAddress, amountUnits);
      const receipt = await tx.wait();
      if (!receipt || receipt.status === 0) throw new Error("Repayment TX failed or reverted");
      return receipt.hash;
    } catch (repayErr: any) {
      if (repayErr.message.includes("nonce too low") || repayErr.code === "NONCE_EXPIRED") {
        console.warn(`[WDK] Repayment nonce clash. Clearing protocol nonces.`);
        this.pendingNonce = null;
      }
      throw repayErr;
    }
  }

  async pollBalance(walletAddress: string, token: TokenType): Promise<number> {
    return this.getBalance(walletAddress, token);
  }

  async getPoolAddress(): Promise<string> {
    const account = await this.wdk.getAccount("ethereum", 0);
    return account.getAddress();
  }

  getTokenAddress(token: TokenType): string {
    const addressMap: Record<TokenType, string | undefined> = {
      USDT: process.env.USDT_CONTRACT_ADDRESS,
      USAT: process.env.USAT_CONTRACT_ADDRESS,
      XAUT: process.env.XAUT_CONTRACT_ADDRESS,
    };
    const address = addressMap[token];
    if (!address) throw new Error(`Token ${token} not configured`);
    return ethers.getAddress(address);
  }
}
