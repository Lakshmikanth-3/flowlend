export type TokenType = "USDT" | "USAT" | "XAUT";
export type LoanStatus = "PENDING" | "ACTIVE" | "REPAID" | "DEFAULTED" | "REJECTED";

export interface AgentDID {
  did: string;
  walletAddress: string;
  createdAt: number;
}

export interface LoanRequest {
  agentDid: string;
  walletAddress: string;
  amountUsdt: number;
  token: TokenType;
  expectedRevenue: number;
  taskType: string;
  deadlineHours: number;
  clientWallet: string;
  requestedAt: number;
  borrowerMnemonic?: string; // Optional: for autonomous collection enrollment
}

export interface CreditHistory {
  agentDid: string;
  loansTaken: number;
  loansRepaid: number;
  loansLate: number;
  loansDefaulted: number;
  taskSuccessRate: number;
  walletAgeDays: number;
  avgLoanSize: number;
  consecutiveRepayments: number;
}

export interface CreditResult {
  score: number;
  defaultProbability: number;
  riskBand: "VERY_LOW" | "LOW" | "MEDIUM" | "HIGH" | "BLACKLISTED";
  maxLoanAmount: number;
  feeRangeMin: number;
  feeRangeMax: number;
}

export interface LoanTerms {
  principal: number;
  feePercent: number;
  feeAmount: number;
  totalRepayment: number;
  repayByHours: number;
  token: TokenType;
  reasoning: string;
}

export interface LoanRecord {
  loanId: string;
  agentDid: string;
  borrowerWallet: string;
  principal: number;
  feeAmount: number;
  totalRepayment: number;
  token: TokenType;
  issuedAt: number;
  dueBy: number;
  status: LoanStatus;
  disburseTxHash?: string;
  repayTxHash?: string;
  repaidAt?: number;
}

export interface CreditEvent {
  agentDid: string;
  eventType: "LOAN_ISSUED" | "REPAID_ON_TIME" | "REPAID_LATE" | "DEFAULT";
  loanId: string;
  amount: number;
  timestamp: number;
  txHash: string;
}

export interface ZKCreditProof {
  proof: object;
  publicSignals: string[];
  threshold: number;
  isValid: boolean;
  generatedAt: number;
}

export interface DashboardEvent {
  type:
    | "LOAN_REQUEST"
    | "SCORE_CALCULATED"
    | "TERMS_PROPOSED"
    | "LOAN_DISBURSED"
    | "REPAYMENT_DETECTED"
    | "LOAN_REPAID"
    | "DEFAULT_TRIGGERED"
    | "YIELD_DEPLOYED"
    | "YIELD_WITHDRAWN"
    | "CLIENT_PAYMENT"
    | "LOAN_REJECTED";
  timestamp: number;
  data: Record<string, unknown>;
}
