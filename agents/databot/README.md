# DataBot — Real Autonomous AI Agent

DataBot is a real AI agent that borrows money from FlowLend to complete jobs.

## What it does

1. Wakes up and looks for jobs on the job board
2. Realizes it needs 0.001 USDT to buy a data API
3. Calls FlowLend API and gets a loan approved
4. Does the actual job (real API calls: sentiment analysis, price data)
5. Delivers work to client and receives payment
6. FlowLend Revenue Watcher automatically collects repayment
7. DataBot keeps the profit

Zero humans involved at any step.

## Setup

Add to `.env`:
```
AGENT_WALLET_MNEMONIC=twelve word seed phrase for databot's own wallet
AGENT_WALLET_ADDRESS=0xDataBotWalletAddress
FLOWLEND_URL=http://localhost:3000
```

Get a fresh wallet for DataBot (different from pool wallet):
```
node -e "const{ethers}=require('ethers');const w=ethers.Wallet.createRandom();console.log('Mnemonic:',w.mnemonic.phrase);console.log('Address:',w.address)"
```

Fund DataBot's wallet with a small amount of ETH for gas fees.

## Run

```bash
# Terminal 1: Start FlowLend
npm run start

# Terminal 2: Run DataBot
npm run run:databot
```

## Watch it live

Open http://localhost:3000 while DataBot runs.
You will see events appear in the Real-Time panel as each step happens.
