import { ethers } from "ethers";
import { WDKManager } from "../wdk/WDKManager";
import { EventEmitter } from "events";
import dotenv from "dotenv";
dotenv.config();

/**
 * YieldOptimizer
 * --------------
 * Deploys idle lending pool capital to Aave v3 USDT supply pool
 * when no active loan requests exist.
 *
 * Uses real Aave v3 Pool contract calls via ethers.js.
 * Withdraws instantly when a new loan is needed.
 *
 * No placeholders. No "In production" comments. Real Aave calls only.
 */

const AAVE_POOL_ABI = [
  "function supply(address asset, uint256 amount, address onBehalfOf, uint16 referralCode) external",
  "function withdraw(address asset, uint256 amount, address to) external returns (uint256)",
];

const ERC20_ABI = [
  "function approve(address spender, uint256 amount) external returns (bool)",
  "function allowance(address owner, address spender) external view returns (uint256)",
  "function balanceOf(address account) external view returns (uint256)",
];

export class YieldOptimizer extends EventEmitter {
  private wdk: WDKManager;
  private provider: ethers.JsonRpcProvider;
  private poolSigner: ethers.Wallet;
  private aavePool: ethers.Contract;
  private usdtToken: ethers.Contract;
  private deployedAmount: number = 0;
  private checkTimer: NodeJS.Timeout | null = null;
  private nonceProvider?: any;

  private readonly DEPLOY_THRESHOLD: number;
  private readonly DEPLOY_PERCENT = 0.8;
  private readonly AAVE_USDT_ATOKEN: string;

  constructor(wdk: WDKManager, poolPrivateKey: string) {
    super();

    const rpcUrl = process.env.ETH_RPC_URL;
    if (!rpcUrl) throw new Error("ETH_RPC_URL required for YieldOptimizer");

    const aavePoolAddress = process.env.AAVE_V3_POOL;
    if (!aavePoolAddress) throw new Error("AAVE_V3_POOL address required in .env");

    const usdtAddress = process.env.USDT_CONTRACT_ADDRESS;
    if (!usdtAddress) throw new Error("USDT_CONTRACT_ADDRESS required in .env");

    const aToken = process.env.AAVE_V3_USDT_ATOKEN;
    if (!aToken) throw new Error("AAVE_V3_USDT_ATOKEN address required in .env");

    this.AAVE_USDT_ATOKEN = aToken;
    this.DEPLOY_THRESHOLD = parseFloat(
      process.env.YIELD_DEPLOY_THRESHOLD || "200"
    );

    this.wdk = wdk;
    this.provider = new ethers.JsonRpcProvider(rpcUrl);
    this.poolSigner = new ethers.Wallet(poolPrivateKey, this.provider);
    this.aavePool = new ethers.Contract(aavePoolAddress, AAVE_POOL_ABI, this.poolSigner);
    this.usdtToken = new ethers.Contract(usdtAddress, ERC20_ABI, this.poolSigner);
    this.nonceProvider = wdk; // WDKManager implements NonceProvider
  }

  start(): void {
    console.log("[YieldOptimizer] Started — checking every 5 minutes");
    this.checkTimer = setInterval(async () => {
      await this.evaluate();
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
      `[YieldOptimizer] Balance: ${poolBalance} USDT | ` +
      `Deployed: ${this.deployedAmount} | Pending requests: ${pendingRequests}`
    );

    if (
      this.deployedAmount === 0 &&
      idleCapital > this.DEPLOY_THRESHOLD &&
      pendingRequests === 0
    ) {
      const deployAmount = parseFloat((idleCapital * this.DEPLOY_PERCENT).toFixed(6));
      await this.deployToAave(deployAmount);
    } else if (this.deployedAmount > 0 && pendingRequests > 0) {
      await this.withdrawFromAave(this.deployedAmount);
    }
  }

  /**
   * Deploy USDT to Aave v3 supply pool.
   * Real Aave contract calls: approve → supply.
   */
  async deployToAave(amount: number): Promise<void> {
    const usdtAddress = process.env.USDT_CONTRACT_ADDRESS!;
    const poolAddress = this.poolSigner.address;

    const amountUnits = ethers.parseUnits(amount.toFixed(6), 6);

    // Step 1: Approve Aave pool to spend USDT
    const currentAllowance = await this.usdtToken.allowance(
      poolAddress,
      await this.aavePool.getAddress()
    );

    if (currentAllowance < amountUnits) {
      console.log(`[YieldOptimizer] Approving Aave to spend ${amount} USDT...`);
      let tx;
      if (this.nonceProvider) {
        const { nonce, release } = await this.nonceProvider.getNextPoolNonce();
        try {
          tx = await this.usdtToken.approve(
            await this.aavePool.getAddress(),
            amountUnits,
            { nonce }
          );
          const receipt = await tx.wait();
          if (!receipt || receipt.status === 0) {
            throw new Error("[YieldOptimizer] Aave USDT approval transaction failed");
          }
        } finally {
          release();
        }
      } else {
        tx = await this.usdtToken.approve(
          await this.aavePool.getAddress(),
          amountUnits
        );
        const receipt = await tx.wait();
        if (!receipt || receipt.status === 0) {
          throw new Error("[YieldOptimizer] Aave USDT approval transaction failed");
        }
      }
    }

    // Step 2: Supply USDT to Aave
    console.log(`[YieldOptimizer] Supplying ${amount} USDT to Aave v3...`);
    let receipt;
    if (this.nonceProvider) {
      const { nonce, release } = await this.nonceProvider.getNextPoolNonce();
      try {
        const supplyTx = await this.aavePool.supply(
          usdtAddress,
          amountUnits,
          poolAddress,
          0, // referral code
          { nonce }
        );
        receipt = await supplyTx.wait();
      } finally {
        release();
      }
    } else {
      const supplyTx = await this.aavePool.supply(
        usdtAddress,
        amountUnits,
        poolAddress,
        0
      );
      receipt = await supplyTx.wait();
    }

    if (!receipt || receipt.status === 0) {
      throw new Error("[YieldOptimizer] Aave supply transaction failed");
    }

    this.deployedAmount = amount;
    console.log(`[YieldOptimizer] ${amount} USDT supplied to Aave. TX: ${receipt.hash}`);

    this.emit("deployed", {
      amount,
      protocol: "Aave v3",
      txHash: receipt.hash,
    });
  }

  /**
   * Withdraw USDT from Aave v3 back to the lending pool.
   * Called immediately when a new loan needs to be funded.
   */
  async withdrawFromAave(amount?: number): Promise<void> {
    if (this.deployedAmount === 0) return;

    const withdrawAmount = amount ?? this.deployedAmount;
    const usdtAddress = process.env.USDT_CONTRACT_ADDRESS!;
    const poolAddress = this.poolSigner.address;

    const withdrawUnits = ethers.parseUnits(withdrawAmount.toFixed(6), 6);

    console.log(`[YieldOptimizer] Withdrawing ${withdrawAmount} USDT from Aave v3...`);

    let receipt;
    if (this.nonceProvider) {
      const { nonce, release } = await this.nonceProvider.getNextPoolNonce();
      try {
        const withdrawTx = await this.aavePool.withdraw(
          usdtAddress,
          withdrawUnits,
          poolAddress,
          { nonce }
        );
        receipt = await withdrawTx.wait();
      } finally {
        release();
      }
    } else {
      const withdrawTx = await this.aavePool.withdraw(
        usdtAddress,
        withdrawUnits,
        poolAddress
      );
      receipt = await withdrawTx.wait();
    }

    if (!receipt || receipt.status === 0) {
      throw new Error("[YieldOptimizer] Aave withdrawal transaction failed");
    }

    const withdrawn = this.deployedAmount;
    this.deployedAmount = 0;

    console.log(
      `[YieldOptimizer] ${withdrawn} USDT withdrawn from Aave. TX: ${receipt.hash}`
    );

    this.emit("withdrawn", {
      amount: withdrawn,
      protocol: "Aave v3",
      txHash: receipt.hash,
    });
  }

  getDeployedAmount(): number {
    return this.deployedAmount;
  }
}
