# FlowLend — Protocol Architecture & Flow Guide

## 🏗️ High-Level System Architecture

This diagram illustrates the multi-agent orchestration layer, the dashboard's real-time events, and the core integration with **Tether WDK** for on-chain fund management.

```mermaid
graph TD
    subgraph "Dashboard (UI Layer)"
        UI["Real-time Dashboard (SSE)"]
        RT["Repayment Simulator"]
    end

    subgraph "FlowLend Protocol (Agent Layer)"
        LA["Lending Agent<br/>(Orchestrator)"]
        CO["Credit Oracle<br/>(ML Risk Engine)"]
        LN["LLM Negotiator<br/>(Groq Llama 3)"]
        RW["Revenue Watcher<br/>(Repayment Bot)"]
        YO["Yield Optimizer<br/>(Aave Manager)"]
    end

    subgraph "Infrastructure Layer"
        WDK["Tether WDK Wallet Manager"]
        ZK["Circom ZK Verifier"]
        ONNX["ONNX ML Model (Credit scoring)"]
        DB["Local Persistent Cache"]
    end

    subgraph "Base Sepolia Blockchain"
        LC["On-chain Ledger Contract"]
        USDT["USDT / USAT / XAUT Contracts"]
        AAVE["Aave v3 Liquidity Pool"]
    end

    UI -->|Loan Request| LA
    LA -->|Request Score| CO
    CO -->|Run Inference| ONNX
    CO -->|Verify Proof| ZK
    LA -->|Negotiate Terms| LN
    LA -->|Send Funds| WDK
    WDK -->|Transfer USDT| USDT
    WDK -->|Log Event| LC
    USDT -->|Event Observe| RW
    RW -->|Trigger Repay| WDK
    WDK -->|Auto-Repay| USDT
    YO -->|Idle Funds| AAVE
    LA -->|State Sync| DB
```

---

## 🔄 Protocol Happy Path (The Loan Lifecycle)

This diagram shows the end-to-end flow from initial request to autonomous repayment using **Tether WDK**.

```mermaid
sequenceDiagram
    participant Agent as Borrower Agent
    participant LA as Lending Agent
    participant Risk as Credit Oracle (ML + ZK)
    participant LLM as LLM Negotiator
    participant WDK as Tether WDK Manager
    participant RW as Revenue Watcher
    participant BC as Base Sepolia Ledger

    Agent->>LA: Submit Loan Request (DID + Wallet)
    LA->>Risk: Get Credit Score & Verify ZK Proof
    Risk-->>LA: Score: 683/850 (Eligible)
    LA->>LLM: Pass Data for Negotiation
    LLM-->>LA: Set Rate: 8.5% Fee
    LA->>WDK: Execute Disbursement
    WDK->>BC: Transfer USDT to Agent Wallet
    WDK->>BC: Log LOAN_DISBURSED Event
    LA->>RW: Start Watching Agent Wallet
    
    Note over RW: Polling wallet for Revenue...
    
    Agent-->>RW: Receives Client Revenue (Simulated)
    RW->>RW: Detects Balance > Repayment Amount
    RW->>WDK: Execute Repay Transaction
    WDK->>BC: Transfer USDT Back to Pool
    WDK->>BC: Log LOAN_REPAID Event
    RW-->>LA: Mark Loan as REPAID
```

---

## 🛠️ Key Technical Modules

### 1. Lending Agent (The Orchestrator)
The brain of the operation. It manages state transitions for every loan, talks to the other agents, and emits events to the dashboard via Server-Sent Events (SSE).

### 2. Credit Oracle (Risk Engine)
Uses a production-ready **ONNX Machine Learning** model to evaluate an agent's creditworthiness. It also integrates **Circom/SNARKs** for ZK proof verification, allowing agents to prove a score above 600 without revealing private financial data.

### 3. Revenue Watcher (The Repayment Bot)
Monitors borrower wallets on-chain using **Tether WDK**'s high-precision polling. When it detects sufficient revenue (as specified in the loan agreement), it automatically signs and broadcast the repayment transaction using encrypted mnemonics.

### 4. Yield Optimizer (Idle Capital)
To ensure capital efficiency, this agent monitors the protocol's idle USDT. If a certain threshold is reached, it automatically deploys funds into the **Aave v3** Base Sepolia pool to earn yield for the protocol.

### 5. Tether WDK Manager (Fund Operations)
The primary driver for all money movement. It abstracts the complexities of cross-chain interaction, providing a high-security layer for disbursements, repayments, and gas management on **Base Sepolia**.
