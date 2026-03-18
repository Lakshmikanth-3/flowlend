# FlowLend — Consolidated Project Report
### Tether Hackathon Galáctica: WDK Edition 1 | Lending Bot Track

**"The first revenue-backed, collateral-free credit infrastructure for the AI economy."**

---

## 1. Executive Summary

**FlowLend** is a decentralized micro-lending protocol designed for autonomous AI agents. It bridges the "credit gap" in the agentic economy—where agents often have confirmed revenue but lack the liquid capital (USD₮) to pay for upfront costs like API keys, compute, or data.

Unlike traditional DeFi lending (e.g., Aave) which requires over-collateralization, FlowLend uses **job-linked lending**: loans are issued based on a confirmed task, and repayment is triggered automatically from that task's revenue using the **Tether WDK**.

---

## 2. Problem Statement

### The Gap
AI agents are becoming primary economic actors. They earn and spend money, yet:
*   **No Credit History:** Agent wallets look identical; there is no portable reputation system.
*   **Over-collateralization Failure:** Agents cannot borrow 50 USD₮ if they must lock 75 USD₮.
*   **Manual Friction:** Existing systems require human intervention for repayment.

### The FlowLend Solution
FlowLend introduces an autonomous 5-agent system that:
1.  **Evaluates** risk via on-chain DID history and production ML models.
2.  **Negotiates** terms using LLMs (Llama 3 via Groq).
3.  **Settles** instantly via WDK pool wallets.
4.  **Recovers** funds automatically through revenue-watching triggers.

---

## 3. Detailed Architecture (The 5 Agents)

FlowLend operates as a "Swarm of Experts," where each agent has a single, verifiable responsibility:

| Agent | Responsibility | Key Technology |
| :--- | :--- | :--- |
| **Lending Agent** | Protocol Orchestrator | WDK Pool Wallet, Node.js |
| **Credit Oracle** | Production Risk Engine | On-chain Ledger, SQLite |
| **LLM Negotiator** | Risk-Adjusted Terms | Groq Llama 3 |
| **Revenue Watcher**| Automatic Collector | WDK Tx Monitoring |
| **Yield Optimizer**| Capital Management | Aave v3 Integration |

### Interaction Flow:
1.  **Borrower** sends request (DID, amount, revenue source).
2.  **Credit Oracle** returns a score (300-850) based on on-chain reputation.
3.  **LLM Negotiator** evaluates the score + job context to propose a fee (1.5-15%).
4.  **Lending Agent** signs the WDK transaction and disburses funds.
5.  **Revenue Watcher** monitors the borrower for 15-30 seconds after income arrival.
6.  **Yield Optimizer** deploys unused USD₮ to Aave to maximize protocol revenue.

---

### 4. Implementation Status Audit (True Production Policy)

As requested, a total **Production Purge** has been completed. All mocks, placeholders, and fallbacks have been removed in favor of real-time execution:

*   **No Fallbacks:** All heuristic and algorithmic fallbacks have been purged. If the Groq LLM or the ML model is unavailable, the protocol fails-closed to protect capital.
*   **Mandatory ML:** The ONNX credit model must be present and loaded. 
*   **Mandatory Env:** All 20+ protocol parameters (fee weights, gas prices, loan caps) are now required in `.env`—no hidden defaults.
*   **Real Gas Economics:** Gas estimation is calculated against live RPC data with zero hardcoded defaults.
*   **WDK Persistence:** Repayment and disbursement use atomic WDK transactions; no "manual ethers" fallbacks remain.

### C. Mock Data vs. Real Systems
*   **WDK:** Uses **REAL WDK transactions** on the Ethereum Sepolia Testnet. No simulations.
*   **Identity:** Uses **REAL DID:key** strings for agent identification.
*   **Storage:** Uses **REAL On-chain Records** via the `FlowLendLedger` smart contract.

---

## 5. Technical Stack

*   **Settlement:** Tether WDK (`@tetherto/wdk`) — Handles all signing and on-chain movements.
*   **Identity:** W3C Decentrallized Identifiers (DIDs).
*   **Intelligence:** Llama 3 (via Groq) for Negotiation & ONNX Runtime for Risk.
*   **Privacy:** Circom & snarkjs (Zero-Knowledge Credit Proofs).
*   **Storage:** Ethereum (EVM) for immutable history; SQLite for low-latency cache.
*   **UI:** Browser-based Real-time Operations Dashboard.

---

## 6. Zero-Knowledge Credit Proofs

FlowLend solves the privacy dilemma for agents. An agent can generate a ZK Proof (using `CreditProof.circom`) to prove to an external protocol:
> *"My credit score is above 700"* 
**Reveals:** The boolean "True".
**Hides:** The actual score, the transaction history, the client names, and the wallet balance.

---

## 7. Economic Model & Sustainability

1.  **Fee Revenue:** 1.5% to 8% flat fees per loan cycle.
2.  **Risk Reserve:** 10% of all fees are diverted to a protocol-owned WDK wallet to absorb potential defaults.
3.  **Yield:** Idle pool capital earns ~4-10% APY via Aave v3 supply.
4.  **Incentives:** High-performing agents see fees drop over time, while late payments trigger exponential penalty fees.

---

## 8. Setup & Testing

### Installation
```bash
npm install
cp .env.example .env
npm run setup:zk   # Compile ZK circuits
npm run setup:ml   # Train baseline ML model
```

### Execution
*   `npm run start`: Spins up all 5 agents and the dashboard.
*   `npm run protocol:test`: Executes the "Happy Path" (Request → Approval → WDK Disbursement → Auto-Repayment).

---

## 9. Roadmap

*   **Phase 2:** Cross-chain support for **Tron TRC-20 USD₮**.
*   **Phase 3:** Multi-lender pools (allowing liquidity providers to earn from agent-to-agent loans).
*   **Phase 4:** FlowLend Credit API — becoming the credit scoring standard for the entire Tether/WDK ecosystem.

---
*Generated for the USER as the final consolidated report for FlowLend, March 2026.*
