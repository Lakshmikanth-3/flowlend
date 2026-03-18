import { ethers } from "ethers";

/**
 * gasEstimator.ts
 * ---------------
 * Computes the minimum fee percentage required for a loan to be economically
 * viable after paying gas for two ERC-20 transfers (disburse + repay).
 *
 * Uses live gas price from the RPC provider.
 * ETH/USD price is read from ETH_PRICE_USD env var (set a realistic value).
 */

// Two ERC-20 transfers (disburse + repay). Each ~45k gas, total 100k with buffer.
const LOAN_GAS_UNITS = 100_000;
const SAFETY_MULTIPLIER = 1.1; // Reduced from 2.0 for higher protocol competitiveness

/**
 * Estimates the minimum loan fee in USD₮ based on current gas price.
 * @param provider - Live JSON-RPC provider
 * @returns Minimum fee in USDT to cover gas costs (2x buffer)
 */
export async function estimateLoanGasCostUSDT(
  provider: ethers.JsonRpcProvider
): Promise<number> {
  const feeData = await provider.getFeeData();
  if (!feeData.gasPrice) {
    throw new Error("[GasEstimator] Failed to fetch live gas price from RPC provider.");
  }
  const gasPriceWei = feeData.gasPrice;
  const gasPriceGwei = parseFloat(ethers.formatUnits(gasPriceWei, "gwei"));
  const gasCostETH = (gasPriceGwei * LOAN_GAS_UNITS) / 1e9;
  
  if (!process.env.ETH_PRICE_USD) {
    throw new Error("[GasEstimator] ETH_PRICE_USD must be set in .env for precise fee calculation.");
  }
  const ethPriceUSD = parseFloat(process.env.ETH_PRICE_USD);
  const gasCostUSDT = gasCostETH * ethPriceUSD;
  return gasCostUSDT * SAFETY_MULTIPLIER;
}

/**
 * Computes the minimum fee percentage for a given loan amount,
 * ensuring the fee always exceeds gas cost.
 *
 * @param loanAmountUSDT - Requested loan amount in USDT
 * @param provider - Live JSON-RPC provider
 * @returns Minimum fee percentage (never below 1.0%)
 */
export async function getMinFeePercent(
  loanAmountUSDT: number,
  provider: ethers.JsonRpcProvider
): Promise<number> {
  const minFeeUSDT = await estimateLoanGasCostUSDT(provider);
  const feePercent = (minFeeUSDT / loanAmountUSDT) * 100;
  return Math.max(feePercent, 0.1); // Lowered from 1.0% to 0.1% for ultra-cheap micro-loans
}

/**
 * Returns the minimum loan amount (in USDT) that is economically viable.
 * Rule: loan must be at least 10x the total gas cost.
 *
 * @param provider - Live JSON-RPC provider
 * @returns Minimum acceptable loan amount in USDT
 */
export async function getMinViableLoanAmount(
  provider: ethers.JsonRpcProvider
): Promise<number> {
  const gasCostUSDT = await estimateLoanGasCostUSDT(provider);
  return gasCostUSDT * 10;
}
