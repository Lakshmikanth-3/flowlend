/**
 * LLMNegotiator — Anthropic Claude OR Rule-Based Fallback
 * ────────────────────────────────────────────────────────
 * Real mode: uses Claude claude-sonnet-4-5 via Anthropic API
 * Fallback:  if ANTHROPIC_API_KEY is missing or DEMO_MODE=true,
 *            applies a deterministic, risk-adjusted formula that
 *            mirrors what Claude would output.
 */

import { LoanRequest, CreditResult, LoanTerms } from "../types";
import dotenv from "dotenv";
dotenv.config();

const DEMO_MODE    = process.env.DEMO_MODE !== "false";
const USE_LLM      = !!process.env.ANTHROPIC_API_KEY && !DEMO_MODE;

export class LLMNegotiator {
  private client: any = null;

  private readonly MAX_FEE_PERCENT = 15;
  private readonly MIN_FEE_PERCENT = 1;
  private readonly MAX_LOAN_AMOUNT = parseInt(process.env.MAX_LOAN_AMOUNT || "500");
  private readonly MIN_SCORE = parseInt(process.env.MIN_CREDIT_SCORE || "600");

  constructor() {
    if (USE_LLM) {
      try {
        // Lazy import so the app works without @anthropic-ai/sdk installed
        const Anthropic = require("@anthropic-ai/sdk").default;
        this.client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
        console.log("[LLMNegotiator] Claude API ready (claude-sonnet-4-5)");
      } catch {
        console.log("[LLMNegotiator] ⚠️  Anthropic SDK not available. Using rule-based fallback.");
      }
    } else {
      console.log("[LLMNegotiator] 🎭 Demo mode — using rule-based loan term engine");
    }
  }

  async proposeTerms(request: LoanRequest, credit: CreditResult): Promise<LoanTerms | null> {
    // Hard rejections (safety constraints — neither LLM nor rule can override)
    if (credit.score < this.MIN_SCORE)                              return null;
    if (request.amountUsdt > this.MAX_LOAN_AMOUNT)                 return null;
    if (request.amountUsdt > credit.maxLoanAmount)                 return null;
    if (request.expectedRevenue < request.amountUsdt * 1.1)        return null;

    if (USE_LLM && this.client) {
      return this.claudePropose(request, credit);
    }

    return this.ruleBasedPropose(request, credit);
  }

  async evaluateCounterOffer(
    originalTerms: LoanTerms,
    counterFeePercent: number,
    credit: CreditResult
  ): Promise<LoanTerms | null> {
    if (counterFeePercent < this.MIN_FEE_PERCENT) return null;

    if (USE_LLM && this.client) {
      return this.claudeCounterOffer(originalTerms, counterFeePercent, credit);
    }

    // Rule-based: accept if counter is within 1% of our offer
    const delta = counterFeePercent - originalTerms.feePercent;
    if (delta < -1.5) {
      // Counter is too low — reject
      return null;
    }

    const finalFee = Math.min(Math.max(counterFeePercent, this.MIN_FEE_PERCENT), originalTerms.feePercent);
    const feeAmount = parseFloat((originalTerms.principal * finalFee / 100).toFixed(6));
    return {
      ...originalTerms,
      feePercent: finalFee,
      feeAmount,
      totalRepayment: parseFloat((originalTerms.principal + feeAmount).toFixed(6)),
      reasoning: `Counter-offer of ${counterFeePercent}% accepted. Adjusted from ${originalTerms.feePercent}%.`,
    };
  }

  // ─── Rule-based engine ─────────────────────────────────────────────────────

  private ruleBasedPropose(request: LoanRequest, credit: CreditResult): LoanTerms | null {
    // Fee = interpolate within the risk band's range, weighted by default probability
    const feePercent = this.calculateFee(credit);

    // Repay window = job deadline + grace buffer
    const repayByHours = Math.min(request.deadlineHours * 1.5 + 2, 48);

    const revenueRatio = (request.expectedRevenue / request.amountUsdt).toFixed(2);
    const reasoning = [
      `Score ${credit.score}/850 (${credit.riskBand}).`,
      `Default prob: ${(credit.defaultProbability * 100).toFixed(1)}%.`,
      `Revenue ratio: ${revenueRatio}x — ${request.expectedRevenue >= request.amountUsdt * 2 ? "strong" : "adequate"}.`,
      `Fee set at ${feePercent}% flat. Repayment due in ${repayByHours.toFixed(1)}h.`,
    ].join(" ");

    const feeAmount = parseFloat((request.amountUsdt * feePercent / 100).toFixed(6));
    const totalRepayment = parseFloat((request.amountUsdt + feeAmount).toFixed(6));

    console.log(`[LLMNegotiator] Rule-based terms: ${feePercent}% fee, ${repayByHours.toFixed(1)}h window`);

    return {
      principal: request.amountUsdt,
      feePercent,
      feeAmount,
      totalRepayment,
      repayByHours,
      token: request.token,
      reasoning,
    };
  }

  private calculateFee(credit: CreditResult): number {
    const { riskBand, feeRangeMin, feeRangeMax, defaultProbability } = credit;
    // Interpolate between min and max based on default probability within band
    const t = Math.min(defaultProbability * 2, 1); // normalize 0–1
    const fee = feeRangeMin + (feeRangeMax - feeRangeMin) * t;
    return Math.round(fee * 10) / 10; // round to 1 decimal
  }

  // ─── Claude integration ────────────────────────────────────────────────────

  private async claudePropose(request: LoanRequest, credit: CreditResult): Promise<LoanTerms | null> {
    const response = await this.client.messages.create({
      model: "claude-sonnet-4-5",
      max_tokens: 500,
      system: this.systemPrompt(),
      messages: [{ role: "user", content: this.buildPrompt(request, credit) }],
    });

    const text = response.content[0].type === "text" ? response.content[0].text : "";
    const terms = this.parseTerms(text, request);

    if (!terms) {
      console.log(`[LLMNegotiator] Claude rejected loan for ${request.agentDid}`);
      return null;
    }

    console.log(`[LLMNegotiator] Claude approved: ${terms.feePercent}% fee, ${terms.repayByHours}h window`);
    return terms;
  }

  private async claudeCounterOffer(
    originalTerms: LoanTerms,
    counterFeePercent: number,
    credit: CreditResult
  ): Promise<LoanTerms | null> {
    const response = await this.client.messages.create({
      model: "claude-sonnet-4-5",
      max_tokens: 200,
      messages: [{
        role: "user",
        content: `Borrower counter-proposes ${counterFeePercent}% (offered: ${originalTerms.feePercent}%). Score: ${credit.score}/850. Default prob: ${(credit.defaultProbability * 100).toFixed(1)}%. Respond JSON only: {"accept": bool, "finalFeePercent": number, "reasoning": "brief"}`,
      }],
    });

    const text = response.content[0].type === "text" ? response.content[0].text : "";
    let parsed: { accept: boolean; finalFeePercent: number; reasoning: string };
    try {
      parsed = JSON.parse(text.replace(/```json|```/g, "").trim());
    } catch {
      return null;
    }

    if (!parsed.accept) return null;

    const finalFee = Math.min(Math.max(parsed.finalFeePercent, this.MIN_FEE_PERCENT), this.MAX_FEE_PERCENT);
    return {
      ...originalTerms,
      feePercent: finalFee,
      feeAmount: parseFloat((originalTerms.principal * finalFee / 100).toFixed(6)),
      totalRepayment: parseFloat((originalTerms.principal * (1 + finalFee / 100)).toFixed(6)),
      reasoning: parsed.reasoning,
    };
  }

  private systemPrompt(): string {
    return `You are the LLM Negotiator for FlowLend, an autonomous micro-lending protocol for AI agents built on Tether WDK.

Your job: receive a loan request and credit assessment, then propose fair loan terms.

HARD LIMITS — you cannot exceed these under any circumstances:
- Maximum fee: ${this.MAX_FEE_PERCENT}%
- Minimum fee: ${this.MIN_FEE_PERCENT}%
- Maximum loan: ${this.MAX_LOAN_AMOUNT} USD₮
- Minimum score for unsecured loan: ${this.MIN_SCORE}

Respond with valid JSON only. No explanation outside the JSON object.`;
  }

  private buildPrompt(r: LoanRequest, c: CreditResult): string {
    return `Loan request:
- Amount: ${r.amountUsdt} ${r.token}
- Expected revenue: ${r.expectedRevenue} USD₮ (ratio: ${(r.expectedRevenue / r.amountUsdt).toFixed(2)}x)
- Task type: ${r.taskType}
- Deadline: ${r.deadlineHours} hours
- Client wallet verified: ${r.clientWallet ? "YES" : "NO"}

Credit assessment:
- Score: ${c.score}/850
- Risk band: ${c.riskBand}
- Default probability: ${(c.defaultProbability * 100).toFixed(1)}%
- Max eligible loan: ${c.maxLoanAmount} USD₮

Respond with JSON only:
{
  "approve": true,
  "feePercent": <number between ${this.MIN_FEE_PERCENT} and ${this.MAX_FEE_PERCENT}>,
  "repayWindowHours": <number>,
  "reasoning": "<brief explanation>"
}`;
  }

  private parseTerms(text: string, request: LoanRequest): LoanTerms | null {
    let json: { approve: boolean; feePercent: number; repayWindowHours: number; reasoning: string };
    try {
      json = JSON.parse(text.replace(/```json|```/g, "").trim());
    } catch {
      throw new Error(`[LLMNegotiator] Failed to parse Claude response: ${text}`);
    }

    if (!json.approve) return null;

    const feePercent = Math.min(Math.max(json.feePercent, this.MIN_FEE_PERCENT), this.MAX_FEE_PERCENT);
    const feeAmount = parseFloat((request.amountUsdt * feePercent / 100).toFixed(6));
    const totalRepayment = parseFloat((request.amountUsdt + feeAmount).toFixed(6));

    return {
      principal: request.amountUsdt,
      feePercent,
      feeAmount,
      totalRepayment,
      repayByHours: json.repayWindowHours || request.deadlineHours + 2,
      token: request.token,
      reasoning: json.reasoning,
    };
  }
}
