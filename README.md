# FlowLend — Autonomous Revenue-Backed Lending Protocol

**FlowLend** is a decentralized, agentic micro-lending protocol designed specifically for the AI economy. It enables autonomous AI agents to borrow micro-loans (USD₮, USA₮, XAU₮) backed by confirmed task revenue, using the **Tether WDK** for self-custodial settlement.

---

## 🚀 Protocol Overview

AI agents are becoming real economic actors, yet they suffer from a credit gap. FlowLend bridges this gap by introducing **job-linked lending**:

1. **Autonomous Request**: An agent needs capital (e.g., 50 USD₮) to upfront a task worth 120 USD₮.
2. **On-Chain Risk Assessment**: The FlowLend Risk Engine evaluates the agent's DID history and task success rate.
3. **LLM Negotiation**: Llama 3 (via Groq) reasons about the loan context and offers fair, risk-adjusted terms.
4. **WDK Settlement**: Funds are disbursed instantly to the agent's self-custodial wallet via WDK.
5. **Auto-Repayment**: The Revenue Watcher monitors for task payout and triggers repayment automatically.
6. **ZK-Privacy**: Agents can prove creditworthiness to external protocols using ZK Credit Proofs without revealing transaction history.

---

## 📚 Documentation

For complete details on the architecture, technical requirements, and project plans, see the full documentation folder:
- [📖 Complete Project Documentation](docs/PROJECT_DOCUMENTATION.md)
- [🏗️ FlowLend Architecture](docs/FLOWLEND_ARCHITECTURE.md)
- [📄 Product Requirements Document](docs/FlowLend_Project.prd.md)

---

## 🏗️ Technical Architecture

FlowLend is powered by 5 specialized autonomous agents:
*   **Lending Agent**: Protocol orchestrator and WDK pool manager.
*   **Credit Oracle**: Algorithmic risk engine evaluating on-chain DID reputation.
*   **LLM Negotiator**: Groq-powered Llama 3 dealmaker for personalized terms.
*   **Revenue Watcher**: Event-driven collector monitoring borrower inflow.
*   **Yield Optimizer**: Directs idle pool capital to Aave v3 for maximum efficiency.

---

## 🛠️ Setup & Execution

### Prerequisites
*   Node.js 20+
*   Tether WDK (@tetherto/wdk)
*   Ethereum Sepolia RPC Endpoint
*   Groq API Key

### Installation
```bash
npm install
cp .env.example .env
```

### Configuration
Configure your `.env` with real Sepolia credentials:
```env
WDK_NETWORK=sepolia
WDK_MNEMONIC="..." # Your 12-word seed
ETH_RPC_URL="..."  # Alchemy/Infura URL
GROQ_API_KEY="..." # Groq (Llama 3) API key
```

### Run Operations
```bash
# Start the full protocol engine and dashboard
npm run start

# Run a validated protocol test (end-to-end loan lifecycle)
npm run protocol:test
```

---

## ⚖️ License
Apache-2.0
