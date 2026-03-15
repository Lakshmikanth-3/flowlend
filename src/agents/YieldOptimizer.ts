/**
 * YieldOptimizer — Real Aave v3 OR Demo Simulator
 * ─────────────────────────────────────────────────
 * Real mode: calls Aave v3 Pool contract (approve → supply / withdraw)
 * Demo mode: simulates deployment/withdrawal with fake tx hashes
 */

import { ethers } from "ethers";
import { WDKManager, DEMO_MODE } from "../wdk/WDKManager";
import { EventEmitter } from "events";
import dotenv from "dotenv";
dotenv.config();

const AAVE_POOL_ABI = [
  "function supply(address asset, uint256 amount, address onBehalfOf, uint16 referralCode) external",
  "function withdraw(address asset, uint256 amount, address to) external returns (uint256)",
];

const ERC20_ABI = [
  "function approve(address spender, uint256 amount) external returns (bool)",
  "function allowance(address owner, address spender) external view returns (uint256)",
];

function fakeTxHash(): string {
  return "0x" + Array.from({ length: 64 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
}

export class YieldOptimizer extends EventEmitter {
  private wdk: WDKManager;
  private provider: ethers.JsonRpcProvider | null = null;
  private poolSigner: ethers.Wallet | null = null;
  private aavePool: ethers.Contract | null = null;
  private usdtToken: ethers.Contract | null = null;
  private deployedAmount: number = 0;
  private checkTimer: NodeJS.Timer | null = null;

  private readonly DEPLOY_THRESHOLD: number;
  private readonly DEPLOY_PERCENT = 0.8;

  constructor(wdk: WDKManager, poolPrivateKey: string) {
    super();
    this.wdk = wdk;
    this.DEPLOY_THRESHOLD = parseFloat(process.env.YIELD_DEPLOY_THRESHOLD || "200");

    if (!DEMO_MODE) {
      const rpcUrl = process.env.ETH_RPC_URL;
      if (!rpcUrl) throw new Error("ETH_RPC_URL required for YieldOptimizer");

      const aavePoolAddress = process.env.AAVE_V3_POOL;
      if (!aavePoolAddress) throw new Error("AAVE_V3_POOL required in .env");

      const usdtAddress = process.env.USDT_CONTRACT_ADDRESS;
      if (!usdtAddress) throw new Error("USDT_CONTRACT_ADDRESS required in .env");

      this.provider = new ethers.JsonRpcProvider(rpcUrl);
      this.poolSigner = new ethers.Wallet(poolPrivateKey, this.provider);
      this.aavePool = new ethers.Contract(aavePoolAddress, AAVE_POOL_ABI, this.poolSigner);
      this.usdtToken = new ethers.Contract(usdtAddress, ERC20_ABI, this.poolSigner);
      console.log("[YieldOptimizer] Real Aave v3 integration enabled");
    } else {
      console.log("[YieldOptimizer] 🎭 Demo mode — simulating Aave v3 yield");
    }
  }

  start(): void {
    console.log("[YieldOptimizer] ▶ Started — checking every 5 minutes");
    this.checkTimer = setInterval(async () => {
      await this.evaluate().catch(err => console.error("[YieldOptimizer] Eval error:", err.message));
    }, 5 * 60 * 1000);
  }

  stop(): void {
    if (this.checkTimer) {
      clearInterval(this.checkTimer);
      this.checkTimer = null;
    }
  }

  async evaluate(activeLoanCount: number = 0, pendingRequests: number = 0): Promise<void> {
    const poolAddress = await this.wdk.getPoolAddress();
    const poolBalance = await this.wdk.getBalance(poolAddress, "USDT");
    const estimatedReserved = activeLoanCount * 50;
    const idleCapital = Math.max(poolBalance - estimatedReserved, 0);

    console.log(
      `[YieldOptimizer] Balance: ${poolBalance.toFixed(2)} USDT | ` +
      `Deployed: ${this.deployedAmount.toFixed(2)} | Pending: ${pendingRequests}`
    );

    if (this.deployedAmount === 0 && idleCapital > this.DEPLOY_THRESHOLD && pendingRequests === 0) {
      const deployAmount = parseFloat((idleCapital * this.DEPLOY_PERCENT).toFixed(6));
      await this.deployToAave(deployAmount);
    } else if (this.deployedAmount > 0 && pendingRequests > 0) {
      await this.withdrawFromAave(this.deployedAmount);
    }
  }

  async deployToAave(amount: number): Promise<void> {
    if (DEMO_MODE) {
      await new Promise(r => setTimeout(r, 500)); // simulate tx time
      const txHash = fakeTxHash();
      this.deployedAmount = amount;
      console.log(`[YieldOptimizer] 🎭 Demo: ${amount.toFixed(2)} USDT deployed to Aave v3 [TX: ${txHash.slice(0, 18)}...]`);
      this.emit("deployed", { amount, protocol: "Aave v3 (demo)", txHash });
      return;
    }

    const usdtAddress = process.env.USDT_CONTRACT_ADDRESS!;
    const poolAddress = this.poolSigner!.address;
    const amountUnits = ethers.parseUnits(amount.toFixed(6), 6);

    const currentAllowance = await this.usdtToken!.allowance(poolAddress, await this.aavePool!.getAddress());
    if (currentAllowance < amountUnits) {
      console.log(`[YieldOptimizer] Approving Aave to spend ${amount} USDT...`);
      const approveTx = await this.usdtToken!.approve(await this.aavePool!.getAddress(), amountUnits);
      const approveReceipt = await approveTx.wait();
      if (!approveReceipt || approveReceipt.status === 0) throw new Error("[YieldOptimizer] Approval failed");
    }

    console.log(`[YieldOptimizer] Supplying ${amount} USDT to Aave v3...`);
    const supplyTx = await this.aavePool!.supply(usdtAddress, amountUnits, poolAddress, 0);
    const receipt = await supplyTx.wait();
    if (!receipt || receipt.status === 0) throw new Error("[YieldOptimizer] Supply failed");

    this.deployedAmount = amount;
    console.log(`[YieldOptimizer] ${amount} USDT supplied to Aave. TX: ${receipt.hash}`);
    this.emit("deployed", { amount, protocol: "Aave v3", txHash: receipt.hash });
  }

  async withdrawFromAave(amount?: number): Promise<void> {
    if (this.deployedAmount === 0) return;

    const withdrawAmount = amount ?? this.deployedAmount;

    if (DEMO_MODE) {
      await new Promise(r => setTimeout(r, 300));
      const txHash = fakeTxHash();
      const withdrawn = this.deployedAmount;
      this.deployedAmount = 0;
      console.log(`[YieldOptimizer] 🎭 Demo: ${withdrawn.toFixed(2)} USDT withdrawn from Aave [TX: ${txHash.slice(0, 18)}...]`);
      this.emit("withdrawn", { amount: withdrawn, protocol: "Aave v3 (demo)", txHash });
      return;
    }

    const usdtAddress = process.env.USDT_CONTRACT_ADDRESS!;
    const poolAddress = this.poolSigner!.address;
    const withdrawUnits = ethers.parseUnits(withdrawAmount.toFixed(6), 6);

    console.log(`[YieldOptimizer] Withdrawing ${withdrawAmount} USDT from Aave v3...`);
    const withdrawTx = await this.aavePool!.withdraw(usdtAddress, withdrawUnits, poolAddress);
    const receipt = await withdrawTx.wait();
    if (!receipt || receipt.status === 0) throw new Error("[YieldOptimizer] Withdrawal failed");

    const withdrawn = this.deployedAmount;
    this.deployedAmount = 0;
    console.log(`[YieldOptimizer] ${withdrawn} USDT withdrawn from Aave. TX: ${receipt.hash}`);
    this.emit("withdrawn", { amount: withdrawn, protocol: "Aave v3", txHash: receipt.hash });
  }

  getDeployedAmount(): number { return this.deployedAmount; }
}
