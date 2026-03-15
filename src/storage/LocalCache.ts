import Database from "better-sqlite3";
import * as path from "path";
import { LoanRecord, CreditHistory } from "../types";

/**
 * LocalCache — SQLite-backed local cache for fast reads.
 * The on-chain ledger is the source of truth.
 */
export class LocalCache {
  private db: Database.Database;

  constructor() {
    const dbPath = path.join(process.cwd(), "flowlend.db");
    this.db = new Database(dbPath);
    this.initSchema();
    console.log("[Cache] SQLite database ready at:", dbPath);
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS loans (
        loan_id         TEXT PRIMARY KEY,
        agent_did       TEXT NOT NULL,
        borrower_wallet TEXT NOT NULL,
        principal       REAL NOT NULL,
        fee_amount      REAL NOT NULL,
        total_repayment REAL NOT NULL,
        token           TEXT NOT NULL,
        issued_at       INTEGER NOT NULL,
        due_by          INTEGER NOT NULL,
        status          TEXT NOT NULL DEFAULT 'ACTIVE',
        disburse_tx     TEXT,
        repay_tx        TEXT,
        repaid_at       INTEGER
      );

      CREATE TABLE IF NOT EXISTS credit_history (
        agent_did               TEXT PRIMARY KEY,
        loans_taken             INTEGER DEFAULT 0,
        loans_repaid            INTEGER DEFAULT 0,
        loans_late              INTEGER DEFAULT 0,
        loans_defaulted         INTEGER DEFAULT 0,
        task_success_rate       REAL    DEFAULT 0.0,
        wallet_age_days         INTEGER DEFAULT 1,
        avg_loan_size           REAL    DEFAULT 0.0,
        consecutive_repayments  INTEGER DEFAULT 0,
        last_updated            INTEGER
      );

      CREATE TABLE IF NOT EXISTS borrower_mnemonics (
        agent_did   TEXT PRIMARY KEY,
        mnemonic    TEXT NOT NULL,
        wallet_addr TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS blacklist (
        agent_did         TEXT PRIMARY KEY,
        blacklisted_until INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_loans_status ON loans(status);
      CREATE INDEX IF NOT EXISTS idx_loans_agent  ON loans(agent_did);
    `);
  }

  saveLoan(loan: LoanRecord): void {
    this.db.prepare(`
      INSERT OR REPLACE INTO loans
        (loan_id, agent_did, borrower_wallet, principal, fee_amount,
         total_repayment, token, issued_at, due_by, status, disburse_tx)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      loan.loanId, loan.agentDid, loan.borrowerWallet, loan.principal,
      loan.feeAmount, loan.totalRepayment, loan.token, loan.issuedAt,
      loan.dueBy, loan.status, loan.disburseTxHash ?? null
    );
  }

  getLoan(loanId: string): LoanRecord | null {
    const row = this.db.prepare("SELECT * FROM loans WHERE loan_id = ?").get(loanId) as any;
    return row ? this.rowToLoan(row) : null;
  }

  getActiveLoans(): LoanRecord[] {
    const rows = this.db.prepare("SELECT * FROM loans WHERE status = 'ACTIVE'").all() as any[];
    return rows.map(this.rowToLoan);
  }

  getAllLoans(): LoanRecord[] {
    const rows = this.db.prepare("SELECT * FROM loans ORDER BY issued_at DESC LIMIT 50").all() as any[];
    return rows.map(this.rowToLoan);
  }

  getOverdueLoans(): LoanRecord[] {
    const now = Date.now();
    const rows = this.db
      .prepare("SELECT * FROM loans WHERE status = 'ACTIVE' AND due_by < ?")
      .all(now) as any[];
    return rows.map(this.rowToLoan);
  }

  updateLoanStatus(loanId: string, status: string, repayTxHash?: string, repaidAt?: number): void {
    this.db.prepare(`
      UPDATE loans SET status = ?, repay_tx = ?, repaid_at = ? WHERE loan_id = ?
    `).run(status, repayTxHash ?? null, repaidAt ?? null, loanId);
  }

  private rowToLoan(row: any): LoanRecord {
    return {
      loanId: row.loan_id,
      agentDid: row.agent_did,
      borrowerWallet: row.borrower_wallet,
      principal: row.principal,
      feeAmount: row.fee_amount,
      totalRepayment: row.total_repayment,
      token: row.token,
      issuedAt: row.issued_at,
      dueBy: row.due_by,
      status: row.status,
      disburseTxHash: row.disburse_tx ?? undefined,
      repayTxHash: row.repay_tx ?? undefined,
      repaidAt: row.repaid_at ?? undefined,
    };
  }

  getCreditHistory(agentDid: string): CreditHistory | null {
    const row = this.db.prepare("SELECT * FROM credit_history WHERE agent_did = ?").get(agentDid) as any;
    if (!row) return null;
    return {
      agentDid: row.agent_did,
      loansTaken: row.loans_taken,
      loansRepaid: row.loans_repaid,
      loansLate: row.loans_late,
      loansDefaulted: row.loans_defaulted,
      taskSuccessRate: row.task_success_rate,
      walletAgeDays: row.wallet_age_days,
      avgLoanSize: row.avg_loan_size,
      consecutiveRepayments: row.consecutive_repayments,
    };
  }

  upsertCreditHistory(history: CreditHistory): void {
    this.db.prepare(`
      INSERT OR REPLACE INTO credit_history
        (agent_did, loans_taken, loans_repaid, loans_late, loans_defaulted,
         task_success_rate, wallet_age_days, avg_loan_size,
         consecutive_repayments, last_updated)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      history.agentDid, history.loansTaken, history.loansRepaid, history.loansLate,
      history.loansDefaulted, history.taskSuccessRate, history.walletAgeDays,
      history.avgLoanSize, history.consecutiveRepayments, Date.now()
    );
  }

  saveBorrowerMnemonic(agentDid: string, mnemonic: string, walletAddr: string): void {
    this.db.prepare(`
      INSERT OR REPLACE INTO borrower_mnemonics (agent_did, mnemonic, wallet_addr)
      VALUES (?, ?, ?)
    `).run(agentDid, mnemonic, walletAddr);
  }

  getBorrowerMnemonic(agentDid: string): string | null {
    const row = this.db
      .prepare("SELECT mnemonic FROM borrower_mnemonics WHERE agent_did = ?")
      .get(agentDid) as any;
    return row ? row.mnemonic : null;
  }

  setBlacklisted(agentDid: string, untilMs: number): void {
    this.db.prepare(`
      INSERT OR REPLACE INTO blacklist (agent_did, blacklisted_until) VALUES (?, ?)
    `).run(agentDid, untilMs);
  }

  isBlacklisted(agentDid: string): boolean {
    const row = this.db.prepare("SELECT blacklisted_until FROM blacklist WHERE agent_did = ?").get(agentDid) as any;
    if (!row) return false;
    return row.blacklisted_until > Date.now();
  }

  clearDatabase(): void {
    this.db.exec("DELETE FROM loans; DELETE FROM credit_history; DELETE FROM borrower_mnemonics; DELETE FROM blacklist;");
  }
}
