import { ethers } from "ethers";
import Anthropic from "@anthropic-ai/sdk";
import * as fs from "fs";
import * as path from "path";
import dotenv from "dotenv";
dotenv.config();

async function check() {
  console.log('--- Step 1: Pool Wallet ---');
  const provider = new ethers.JsonRpcProvider(process.env.ETH_RPC_URL);
  const mnemonic = process.env.WDK_MNEMONIC?.replace(/"/g, '').trim();
  if (!mnemonic) throw new Error("WDK_MNEMONIC missing");
  
  const wallet = ethers.Wallet.fromPhrase(mnemonic).connect(provider);
  const usdtAddr = process.env.USDT_CONTRACT_ADDRESS;
  if (!usdtAddr) throw new Error("USDT_CONTRACT_ADDRESS missing");

  const usdt = new ethers.Contract(
    usdtAddr,
    ['function balanceOf(address) view returns (uint256)'],
    provider
  );
  
  const balance = await usdt.balanceOf(wallet.address);
  console.log('Pool wallet:', wallet.address);
  console.log('USDT balance:', ethers.formatUnits(balance, 6), 'USDT');
  
  const eth = await provider.getBalance(wallet.address);
  console.log('ETH balance:', ethers.formatEther(eth), 'ETH');

  console.log('\n--- Step 2: Smart Contract ---');
  const ledgerAddr = process.env.LEDGER_CONTRACT_ADDRESS;
  if (!ledgerAddr) throw new Error("LEDGER_CONTRACT_ADDRESS missing");

  const ABI = [
    'function getLoanEventCount() view returns (uint256)',
  ];
  const contract = new ethers.Contract(ledgerAddr, ABI, provider);
  try {
    const count = await contract.getLoanEventCount();
    console.log('Contract OK. Total events logged:', count.toString());
  } catch(e: any) { console.error('Contract FAIL:', e.message); }

  console.log('\n--- Step 3: Anthropic API ---');
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY missing");

  const client = new Anthropic({ apiKey });
  try {
    const msg = await client.messages.create({
      model: 'claude-3-5-sonnet-20240620',
      max_tokens: 20,
      messages: [{ role: 'user', content: 'Reply: API_OK' }]
    });
    console.log('Claude API:', msg.content[0].text);
  } catch(e: any) { console.error('Claude FAIL:', e.message); }

  console.log('\n--- Step 4: Files ---');
  const files = [
    'models/credit_model.onnx',
    'models/credit_model_meta.json',
    'src/zk/build/CreditProof.wasm',
    'src/zk/build/CreditProof_final.zkey',
    'src/zk/build/verification_key.json',
  ];
  files.forEach(f => {
    if (fs.existsSync(path.join(process.cwd(), f))) console.log('OK  ', f);
    else console.log('MISSING', f);
  });
}

check().catch(err => {
  console.error('Check failed:', err.message);
  process.exit(1);
});
