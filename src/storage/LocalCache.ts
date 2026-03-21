import * as fs from "fs";
import * as path from "path";
import { LoanRecord, CreditHistory } from "../types";
import { encryptMnemonic, decryptMnemonic, isEncrypted } from "../utils/encryption";

/**
 * LocalCache (Production Persistence)
 * -----------------------------------
 * Highly reliable JSON-based storage for protocol state synchronization.
 * Designed for self-custodial loan tracking and agent history.
 */
export class LocalCache {
  private filePath: string;
  private data: {
    loans: Record<string, LoanRecord>;
    creditHistory: Record<string, CreditHistory>;
    mnemonics: Record<string, { mnemonic: string; walletAddr: string }>;
  };

  constructor() {
    const dataDir = process.env.DATA_DIR || process.cwd();
    this.filePath = path.join(dataDir, "flowlend_data.json");
    this.data = this.loadData();
    console.log("[Cache] Production store initialized at " + this.filePath);
  }

  private loadData() {
    if (fs.existsSync(this.filePath)) {
      try {
        return JSON.parse(fs.readFileSync(this.filePath, "utf-8"));
      } catch {
        return { loans: {}, creditHistory: {}, mnemonics: {} };
      }
    }
    return { loans: {}, creditHistory: {}, mnemonics: {} };
  }

  private saveData() {
    fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2));
  }

  saveLoan(loan: LoanRecord): void {
    this.data.loans[loan.loanId] = loan;
    this.saveData();
  }

  getLoan(loanId: string): LoanRecord | null {
    return this.data.loans[loanId] || null;
  }

  getActiveLoans(): LoanRecord[] {
    return Object.values(this.data.loans).filter(l => l.status === "ACTIVE");
  }

  getAllLoans(): LoanRecord[] {
    return Object.values(this.data.loans);
  }

  getOverdueLoans(): LoanRecord[] {
    const now = Date.now();
    return Object.values(this.data.loans).filter(l => l.status === "ACTIVE" && l.dueBy < now);
  }

  updateLoanStatus(
    loanId: string,
    status: string,
    repayTxHash?: string,
    repaidAt?: number
  ): void {
    const loan = this.data.loans[loanId];
    if (loan) {
      loan.status = status as any;
      if (repayTxHash) loan.repayTxHash = repayTxHash;
      if (repaidAt) loan.repaidAt = repaidAt;
      this.saveData();
    }
  }

  getCreditHistory(agentDid: string): CreditHistory | null {
    return this.data.creditHistory[agentDid] || null;
  }

  upsertCreditHistory(history: CreditHistory): void {
    this.data.creditHistory[history.agentDid] = history;
    this.saveData();
  }

  saveBorrowerMnemonic(agentDid: string, mnemonic: string, walletAddr: string): void {
    // Always encrypt before storing — never persist plain-text mnemonics
    const stored = isEncrypted(mnemonic) ? mnemonic : encryptMnemonic(mnemonic);
    this.data.mnemonics[agentDid] = { mnemonic: stored, walletAddr };
    this.saveData();
  }

  getBorrowerMnemonic(agentDid: string): string | null {
    const entry = this.data.mnemonics[agentDid];
    if (!entry) return null;
    // Decrypt on read; if old plain-text data exists, re-encrypt it transparently
    if (!isEncrypted(entry.mnemonic)) {
      const encrypted = encryptMnemonic(entry.mnemonic);
      this.data.mnemonics[agentDid].mnemonic = encrypted;
      this.saveData();
    }
    return decryptMnemonic(this.data.mnemonics[agentDid].mnemonic);
  }

  /**
   * Remove credit history for a given agent.
   * Used in tests to ensure on-chain read path is exercised without local cache.
   */
  clearHistory(agentDid: string): void {
    delete this.data.creditHistory[agentDid];
    this.saveData();
  }
}
