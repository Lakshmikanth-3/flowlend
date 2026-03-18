# FlowLend — Testing Guide & Bug Fix Manual
### Based on live dashboard screenshot analysis + full codebase audit

---

## Part 1 — What Your Screenshot Is Telling You Right Now

Before any testing, you have 4 live bugs visible in the current UI.
Fix these first or every test will give wrong results.

---

### Bug 1 — Nonce Too Low (Transactions Failing)

What you see in the screenshot:
```
Protocol Rejected: Validation failed: nonce has already been used
info={"error": {"code": -32000, "message": "nonce too low:
next nonce 209, tx nonce 208"}, code=NONCE_EXPIRED, version=6.16.0}
```

What this means in plain English:
Ethereum requires every transaction from a wallet to have a unique incrementing number called a "nonce". Your protocol sent transaction #208, then immediately tried to send another one also numbered #208 before #208 was confirmed on-chain. The blockchain rejected the second one.

Why it happens:
When multiple agents (disburse + repay + ledger log) all fire transactions from the same pool wallet at the same moment, they all read the same nonce from the blockchain and use it. Only the first one succeeds.

The Fix — Add a Nonce Manager.
Create this file: `src/utils/NonceManager.ts`

```typescript
import { ethers } from "ethers";

/**
 * NonceManager
 * Prevents nonce collision when multiple agents send
 * transactions from the same wallet simultaneously.
 * Keeps a local counter that increments immediately
 * without waiting for on-chain confirmation.
 */
export class NonceManager {
  private provider: ethers.JsonRpcProvider;
  private address: string;
  private currentNonce: number = -1;
  private lock: Promise<void> = Promise.resolve();

  constructor(provider: ethers.JsonRpcProvider, address: string) {
    this.provider = provider;
    this.address = address;
  }

  async getNextNonce(): Promise<number> {
    let resolve!: () => void;
    const previous = this.lock;
    this.lock = new Promise((r) => { resolve = r; });
    await previous;
    try {
      if (this.currentNonce === -1) {
        this.currentNonce = await this.provider.getTransactionCount(
          this.address, "pending"
        );
      }
      const nonce = this.currentNonce;
      this.currentNonce++;
      return nonce;
    } finally {
      resolve();
    }
  }

  async reset(): Promise<void> {
    this.currentNonce = -1;
  }
}
```

Wire it into `src/index.ts` after `lendingAgent.init()`:
```typescript
const poolAddress = await wdk.getPoolAddress();
const provider = new ethers.JsonRpcProvider(process.env.ETH_RPC_URL);
const nonceManager = new NonceManager(provider, poolAddress);
// Inject nonceManager into WDKManager and OnChainLedger
```

Pass `{ nonce: await nonceManager.getNextNonce() }` to every ethers contract call.

---

### Bug 2 — Principal Showing as 0.000001 USDT (Decimal Error)

What you see:
```
LOAN ID: 1-32739E
PRINCIPAL: 0.000001 USDT
```

What this means:
USDT uses 6 decimal places on-chain. When you send 50 USDT, the raw on-chain value is `50_000_000` (50 million smallest units). If the display code reads the raw number without converting it, it shows 0.000001 instead of 50.

The Fix — Check every place that reads or displays amounts:

In the dashboard display code:
```typescript
// WRONG — shows raw on-chain units:
const principal = loan.principal;  // displays as 0.000001

// CORRECT — convert from 6-decimal USDT units:
const principal = parseFloat(ethers.formatUnits(loan.principal.toString(), 6));
// displays as 50.0
```

In `src/storage/LocalCache.ts`: confirm loans are stored as human-readable numbers (50, not 50000000).

In `src/storage/OnChainLedger.ts`: always call `ethers.formatUnits(value, 6)` when reading amounts from contract events before storing them.

---

### Bug 3 — Score 400 (HIGH Risk) Getting Approved

What you see in the event feed:
```
Risk Score Calculated
score: 400, riskBand: HIGH
```
But the loan shows STATUS: ACTIVE — it was approved despite being HIGH risk.

What this means:
Your `MIN_CREDIT_SCORE=600` in `.env` but the protocol approved a score-400 loan. The credit gate is being bypassed.

Find the bug in `src/agents/LendingAgent.ts`:
```typescript
// This check must exist and must NOT be commented out:
if (credit.score < parseInt(process.env.MIN_CREDIT_SCORE || "600")) {
  return { approved: false, reason: `Score ${credit.score} below minimum 600` };
}
```

Also check `src/agents/LLMNegotiator.ts`:
```typescript
private readonly MIN_SCORE = parseInt(process.env.MIN_CREDIT_SCORE || "600");

// This guard must fire BEFORE calling Claude:
if (credit.score < this.MIN_SCORE) return null;
```

Add explicit debug logging temporarily:
```typescript
console.log(`[LendingAgent] Score check: ${credit.score} vs minimum ${parseInt(process.env.MIN_CREDIT_SCORE || "600")}`);
```

---

### Bug 4 — Agent DID Format Is Wrong

What you see in the ledger:
```
AGENT DID: 773744303515
```

What this means:
A valid DID must look like `did:key:DataBot7-1773744303515`. The `did:key:` prefix is missing. The Credit Oracle queries the blockchain using this string as the key — if it's malformed, it may not match any on-chain record.

The Fix:
Check the dashboard table rendering in `src/dashboard/public/index.html`.
The column should display `loan.agentDid` as-is without truncation.

Also verify the run scripts generate DIDs with the correct prefix:
```typescript
const agentDid = `did:key:DataBot7-${Date.now()}`;  // CORRECT
// NOT:
const agentDid = `${Date.now()}`;  // WRONG
```

---

## Part 2 — Complete Testing Instructions

Do these in order. Each step verifies one real component.

---

### STEP 1 — Verify the Pool Wallet Has Funds

```bash
node -e "
const { ethers } = require('ethers');
require('dotenv').config();
async function check() {
  const provider = new ethers.JsonRpcProvider(process.env.ETH_RPC_URL);
  const wallet = ethers.Wallet.fromPhrase(process.env.WDK_MNEMONIC);
  const usdt = new ethers.Contract(
    process.env.USDT_CONTRACT_ADDRESS,
    ['function balanceOf(address) view returns (uint256)'],
    provider
  );
  const balance = await usdt.balanceOf(wallet.address);
  console.log('Pool wallet:', wallet.address);
  console.log('USDT balance:', ethers.formatUnits(balance, 6), 'USDT');
  const eth = await provider.getBalance(wallet.address);
  console.log('ETH balance:', ethers.formatEther(eth), 'ETH (for gas)');
}
check().catch(console.error);
"
```

Expected output:
```
Pool wallet: 0xYourPoolAddress
USDT balance: 100.0 USDT
ETH balance: 0.05 ETH (for gas)
```

If USDT is 0: Get Sepolia USDT from a faucet or transfer from another wallet.
If ETH is 0: Get Sepolia ETH from https://sepoliafaucet.com

---

### STEP 2 — Verify the Smart Contract Is Deployed

```bash
node -e "
const { ethers } = require('ethers');
require('dotenv').config();
async function check() {
  const provider = new ethers.JsonRpcProvider(process.env.ETH_RPC_URL);
  const ABI = [
    'function getLoanEventCount() view returns (uint256)',
    'function getAgentScore(string) view returns (uint256, uint256, uint256, uint256, bool)'
  ];
  const contract = new ethers.Contract(
    process.env.LEDGER_CONTRACT_ADDRESS, ABI, provider
  );
  const count = await contract.getLoanEventCount();
  console.log('Contract OK. Total events logged:', count.toString());
}
check().catch(e => {
  console.error('CONTRACT UNREACHABLE:', e.message);
  console.error('Run: npm run deploy:ledger');
});
"
```

Expected output:
```
Contract OK. Total events logged: 14
```

---

### STEP 3 — Verify the Anthropic API Key Works

```bash
node -e "
const Anthropic = require('@anthropic-ai/sdk');
require('dotenv').config();
async function check() {
  const client = new Anthropic.default({ apiKey: process.env.ANTHROPIC_API_KEY });
  const msg = await client.messages.create({
    model: 'claude-sonnet-4-5',
    max_tokens: 20,
    messages: [{ role: 'user', content: 'Reply: API_OK' }]
  });
  console.log('Claude API:', msg.content[0].text);
}
check().catch(e => console.error('Claude API FAILED:', e.message));
"
```

Expected output: `Claude API: API_OK`

---

### STEP 4 — Verify ML Model and ZK Circuit Exist

```bash
node -e "
const fs = require('fs'), path = require('path');
const files = [
  ['models/credit_model.onnx', 'ML model — run: python3 scripts/train_credit_model.py'],
  ['models/credit_model_meta.json', 'ML metadata — run: python3 scripts/train_credit_model.py'],
  ['src/zk/build/CreditProof.wasm', 'ZK wasm — run: npm run setup:zk'],
  ['src/zk/build/CreditProof_final.zkey', 'ZK key — run: npm run setup:zk'],
  ['src/zk/build/verification_key.json', 'ZK verify key — run: npm run setup:zk'],
];
files.forEach(([f, fix]) => {
  if (fs.existsSync(path.join(process.cwd(), f))) {
    console.log('OK  ', f);
  } else {
    console.log('MISSING', f, '|', fix);
  }
});
"
```

Expected output (all lines start with OK):
```
OK   models/credit_model.onnx
OK   models/credit_model_meta.json
OK   src/zk/build/CreditProof.wasm
OK   src/zk/build/CreditProof_final.zkey
OK   src/zk/build/verification_key.json
```

---

### STEP 5 — Run the Full Happy Path Test

Add these to your `.env` before running:
```env
BORROWER_TEST_WALLET=<a Sepolia address you control, NOT the pool wallet>
TEST_CLIENT_WALLET=<another Sepolia address you control>
TEST_LOAN_AMOUNT=1
TEST_EXPECTED_REVENUE=5
TEST_DEADLINE_HOURS=0.5
```

Start the protocol in terminal 1:
```bash
npm run start
```

Wait until console shows all 5 agents ONLINE, then run in terminal 2:
```bash
npm run run:happy-path
```

Watch the dashboard at http://localhost:3000 — you should see these events in order:

```
1. Loan Request       → agentDid must start with "did:key:"
2. Risk Score         → score must be 600+ for approval
3. Terms Negotiated   → feePercent between 1 and 15
4. Loan Disbursed     → txHash is a real 0x... hash
5. (loan appears in ledger table with STATUS: ACTIVE and PRINCIPAL: 1.0 USDT)
```

To trigger repayment, send the repayment amount to BORROWER_TEST_WALLET:
```bash
node -e "
const { ethers } = require('ethers');
require('dotenv').config();
async function fund() {
  const provider = new ethers.JsonRpcProvider(process.env.ETH_RPC_URL);
  const clientWallet = new ethers.Wallet(process.env.CLIENT_PRIVATE_KEY, provider);
  const usdt = new ethers.Contract(
    process.env.USDT_CONTRACT_ADDRESS,
    ['function transfer(address to, uint256 amount) returns (bool)'],
    clientWallet
  );
  const amount = ethers.parseUnits('1.10', 6); // loan + fee buffer
  const tx = await usdt.transfer(process.env.BORROWER_TEST_WALLET, amount);
  const receipt = await tx.wait();
  console.log('Funded. TX:', receipt.hash);
  console.log('RevenueWatcher detects this within 15 seconds. Loan auto-repays.');
}
fund().catch(console.error);
"
```

After funding, watch the dashboard for:
```
6. Loan Repaid        → STATUS changes to REPAID, repayTxHash appears
```

Verify on Sepolia Etherscan:
- Paste the disburseTxHash at https://sepolia.etherscan.io
- Paste the repayTxHash — confirm USDT moved back to pool wallet

---

### STEP 6 — Verify On-Chain Credit Record Was Written

```bash
node -e "
const { ethers } = require('ethers');
require('dotenv').config();
async function check() {
  const provider = new ethers.JsonRpcProvider(process.env.ETH_RPC_URL);
  const ABI = ['function getAgentScore(string) view returns (uint256, uint256, uint256, uint256, bool)'];
  const contract = new ethers.Contract(
    process.env.LEDGER_CONTRACT_ADDRESS, ABI, provider
  );
  // Replace with the actual DID from your test
  const did = 'did:key:DataBot7-YOUR_TIMESTAMP_HERE';
  const [issued, onTime, late, defaults, blacklisted] = await contract.getAgentScore(did);
  console.log('On-chain record:');
  console.log('  Loans issued:    ', issued.toString());
  console.log('  Repaid on time:  ', onTime.toString());
  console.log('  Defaults:        ', defaults.toString());
  console.log('  Blacklisted:     ', blacklisted);
}
check().catch(console.error);
"
```

Expected after one successful happy path:
```
On-chain record:
  Loans issued:     1
  Repaid on time:   1
  Defaults:         0
  Blacklisted:      false
```

---

### STEP 7 — Test Default Path

```bash
TEST_DEFAULT_DEADLINE_HOURS=0.1 npm run run:default-path
```

This issues a real loan with a 6-minute deadline and does NOT fund the borrower.

After 6 minutes, watch the dashboard for:
```
Default Triggered  → STATUS changes to DEFAULTED
```

Then verify blacklist:
```bash
node -e "
const { ethers } = require('ethers');
require('dotenv').config();
async function check() {
  const provider = new ethers.JsonRpcProvider(process.env.ETH_RPC_URL);
  const ABI = ['function isBlacklisted(string) view returns (bool)'];
  const contract = new ethers.Contract(
    process.env.LEDGER_CONTRACT_ADDRESS, ABI, provider
  );
  const did = 'did:key:BadBot3-YOUR_TIMESTAMP_HERE';
  const result = await contract.isBlacklisted(did);
  console.log('Agent blacklisted on-chain:', result);  // must be true
}
check().catch(console.error);
"
```

---

### STEP 8 — Test ZK Proof Generation

Click "Generate ZK Credit Proof" in the dashboard, or run:
```bash
npm run test:zk
```

Expected output:
```
[ZK] Generating proof for threshold 600...
[ZK] Proof generated in 4238ms. Result: PASS
[ZK] Proof verification: VALID
Score hidden. Threshold check revealed: true
```

---

### STEP 9 — Test Credit Score Rejection (Score Below 600)

Manually submit a loan request for a brand-new agent with no history:
```bash
curl -X POST http://localhost:3000/api/loan-request \
  -H "Content-Type: application/json" \
  -d '{
    "agentDid": "did:key:NewAgent-'$(date +%s)'",
    "walletAddress": "0xYourBorrowerAddress",
    "amountUsdt": 50,
    "token": "USDT",
    "expectedRevenue": 120,
    "taskType": "test",
    "deadlineHours": 6,
    "clientWallet": "0xYourClientAddress"
  }'
```

Expected response (new agent has no history, scores below 600):
```json
{
  "approved": false,
  "reason": "Score 450 below minimum 600"
}
```

If this returns `approved: true` — Bug 3 is not fixed yet.

---

## Part 3 — How to Read the Dashboard

```
Loan Ledger Table columns:
  LOAN ID      = Internal ID (format: LOAN-[timestamp]-[6chars])
  AGENT DID    = Must start with "did:key:" — if not, Bug 4 not fixed
  PRINCIPAL    = Amount in USDT (e.g. "1.0") — if "0.000001", Bug 2 not fixed
  STATUS       = ACTIVE | REPAID | DEFAULTED | PENDING
  TRANSACTION  = 0x... hash — click or paste into sepolia.etherscan.io

Real-time Events feed:
  Loan Request      = Borrower agent submitted autonomously
  Risk Score        = Credit Oracle scored from on-chain DID history
  Terms Negotiated  = Claude set fee % and repayment window
  Loan Disbursed    = WDK signed + sent USDT to borrower wallet
  Loan Repaid       = RevenueWatcher auto-collected via WDK
  Default Triggered = Deadline expired, agent blacklisted on-chain
  Yield Deployed    = Idle USDT sent to Aave to earn APY
```

---

## Part 4 — Demo Readiness Checklist

Complete all checks before recording your 5-minute hackathon video.

```
[ ] Pool wallet funded (100+ USDT, 0.05+ ETH on Sepolia)
[ ] Smart contract deployed and responding
[ ] Claude API key valid
[ ] ML model trained (models/credit_model.onnx exists)
[ ] ZK circuit compiled (src/zk/build/ files exist)
[ ] Nonce error gone (no "nonce too low" in dashboard)
[ ] Principal shows correctly (e.g. "1.0 USDT" not "0.000001")
[ ] Score < 600 is rejected (not approved)
[ ] Agent DID starts with "did:key:"
[ ] Happy path completes: ACTIVE → REPAID on Etherscan
[ ] Default path completes: ACTIVE → DEFAULTED, blacklist = true
[ ] ZK proof generates and verifies
[ ] BORROWER_TEST_WALLET and TEST_CLIENT_WALLET set in .env
```

All 13 must pass before you record.

---

## Part 5 — Common Errors and Exact Fixes

| Error | Cause | Fix |
|-------|-------|-----|
| nonce too low | Concurrent tx from same wallet | Add NonceManager (Bug 1 fix) |
| 0.000001 USDT | formatUnits not called | Add ethers.formatUnits(value, 6) in display |
| Score 400 approved | Score gate bypassed | Check MIN_CREDIT_SCORE gate in LendingAgent |
| LEDGER_CONTRACT_ADDRESS required | Missing from .env | Add deployed contract address |
| WDK_MNEMONIC required | Empty or missing | Add real 12-word BIP-39 phrase |
| ONNX model not found | Not trained | python3 scripts/train_credit_model.py |
| Circuit files not found | ZK not compiled | npm run setup:zk |
| insufficient funds | Pool wallet empty | Fund with Sepolia USDT |
| call revert exception | Wrong contract address | Check LEDGER_CONTRACT_ADDRESS |
| ECONNREFUSED localhost:3000 | Server not running | npm run start |
| did:key: prefix missing | DID format bug | Fix agentDid generation in run scripts |

---

## Part 6 — What Is Real vs Not Real (Answer Judges Confidently)

| Component | Status | How to prove it |
|-----------|--------|----------------|
| WDK USDT transfer | REAL | TX hash on sepolia.etherscan.io |
| On-chain credit events | REAL | getLoanEventCount() increases after each test |
| Claude term negotiation | REAL | Anthropic API usage dashboard |
| ML default prediction | PARTIAL | Model structure real, training data synthetic |
| ZK credit proof | REAL (local) | Proof generates + verifies in ~4 seconds |
| Aave yield deployment | REAL | Aave Sepolia shows aUSDT balance |
| Agent credit score | PARTIAL | Formula real, initial taskSuccessRate=0.85 is mock |
| Crash recovery | NOT YET | Active loans lost on restart — Phase 2 |
| USAT / XAUT tokens | NOT YET | All three token addresses identical — USDT only in MVP |
| Tron support | NOT YET | Phase 2 — say this clearly |
| ZK on-chain verifier | NOT YET | Verifier.sol not deployed — local verification only |

---

*FlowLend Testing Guide*
*Tether Hackathon Galáctica: WDK Edition 1, March 2026*
