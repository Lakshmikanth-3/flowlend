import Groq from "groq-sdk";
import { LoanRequest, CreditResult, LoanTerms } from "../types";
import dotenv from "dotenv";
dotenv.config();

/**
 * LLMNegotiator
 * -------------
 * Uses Groq Llama3 to reason about risk and generate loan terms.
 * Safety limits are absolute and cannot be overridden.
 * Fail-closed architecture: if API is offline, loan is rejected.
 */
export class LLMNegotiator {
  private client: Groq;

  private readonly MAX_FEE_PERCENT = 15;
  private readonly MIN_FEE_PERCENT = 1;
  private readonly MAX_LOAN_AMOUNT = parseInt(process.env.MAX_LOAN_AMOUNT || "500");
  private readonly MIN_SCORE = parseInt(process.env.MIN_CREDIT_SCORE || "600");

  constructor() {
    const apiKey = process.env.GROQ_API_KEY;
    if (!apiKey) {
      throw new Error(
        "GROQ_API_KEY is required in .env for the LLM Negotiator."
      );
    }
    this.client = new Groq({ apiKey });
    console.log("[LLMNegotiator] Ready");
  }

  async proposeTerms(
    request: LoanRequest,
    credit: CreditResult
  ): Promise<LoanTerms | null> {
    // Hard rejections before LLM — safety constraints
    if (credit.score < this.MIN_SCORE) {
      console.log(`[LLMNegotiator] Rejected: Score ${credit.score} < MIN_SCORE ${this.MIN_SCORE}`);
      return null;
    }
    if (request.amountUsdt > this.MAX_LOAN_AMOUNT) {
      console.log(`[LLMNegotiator] Rejected: Amount ${request.amountUsdt} > MAX_LOAN ${this.MAX_LOAN_AMOUNT}`);
      return null;
    }
    if (request.amountUsdt > credit.maxLoanAmount) {
      console.log(`[LLMNegotiator] Rejected: Amount ${request.amountUsdt} > Credit limit ${credit.maxLoanAmount}`);
      return null;
    }
    if (request.expectedRevenue < request.amountUsdt * 1.1) {
      console.log(`[LLMNegotiator] Rejected: Insufficient revenue coverage (${request.expectedRevenue} vs ${request.amountUsdt * 1.1})`);
      return null;
    }

    try {
      const response = await this.client.chat.completions.create({
        model: "llama-3.3-70b-versatile",
        max_tokens: 500,
        messages: [
          { role: "system", content: this.systemPrompt() },
          { role: "user", content: this.buildPrompt(request, credit) }
        ],
      });

      const text = response.choices[0].message.content ?? "";

      const terms = this.parseTerms(text, request);

      if (!terms) {
        console.log(
          `[LLMNegotiator] Loan rejected by LLM for agent ${request.agentDid}`
        );
        return null;
      }

      console.log(
        `[LLMNegotiator] Terms approved: ${terms.feePercent}% fee, ` +
        `repay ${terms.totalRepayment} ${terms.token} in ${terms.repayByHours}h`
      );

      return terms;
    } catch (error: any) {
      console.error(`[LLMNegotiator] API Error: ${error.message}`);
      return null; // Safety: fail if intelligence layer is offline
    }
  }

  async evaluateCounterOffer(
    originalTerms: LoanTerms,
    counterFeePercent: number,
    credit: CreditResult
  ): Promise<LoanTerms | null> {
    if (counterFeePercent < this.MIN_FEE_PERCENT) return null;

    try {
      const response = await this.client.chat.completions.create({
        model: "llama-3.3-70b-versatile",
        max_tokens: 200,
        messages: [{
          role: "user",
          content:
            `Borrower counter-proposes ${counterFeePercent}% fee (offered: ${originalTerms.feePercent}%). ` +
            `Score: ${credit.score}/850. Default prob: ${(credit.defaultProbability * 100).toFixed(1)}%. ` +
            `Respond with JSON only: {"accept": bool, "finalFeePercent": number, "reasoning": "brief"}`,
        }],
      });

      const text = response.choices[0].message.content ?? "";

      let parsed: { accept: boolean; finalFeePercent: number; reasoning: string };
      try {
        parsed = JSON.parse(text.replace(/```json|```/g, "").trim());
      } catch {
        return null;
      }

      if (!parsed.accept) return null;

      const finalFee = Math.min(
        Math.max(parsed.finalFeePercent, this.MIN_FEE_PERCENT),
        this.MAX_FEE_PERCENT
      );

      return {
        ...originalTerms,
        feePercent: finalFee,
        feeAmount: parseFloat((originalTerms.principal * finalFee / 100).toFixed(6)),
        totalRepayment: parseFloat(
          (originalTerms.principal * (1 + finalFee / 100)).toFixed(6)
        ),
        reasoning: parsed.reasoning,
      };
    } catch (error: any) {
      console.error(`[LLMNegotiator] API Error in Counter-Offer: ${error.message}`);
      return null;
    }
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
- Expected revenue: ${r.expectedRevenue} USD₮  (ratio: ${(r.expectedRevenue / r.amountUsdt).toFixed(2)}x)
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
      throw new Error(`[LLMNegotiator] Failed to parse Groq response: ${text}`);
    }

    if (!json.approve) return null;

    const feePercent = Math.min(
      Math.max(json.feePercent, this.MIN_FEE_PERCENT),
      this.MAX_FEE_PERCENT
    );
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