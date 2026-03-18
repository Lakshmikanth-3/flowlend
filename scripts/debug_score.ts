import { CreditOracle } from "./src/agents/CreditOracle";
import { LocalCache } from "./src/storage/LocalCache";
import { OnChainLedger } from "./src/storage/OnChainLedger";
import { WDKManager } from "./src/wdk/WDKManager";
import dotenv from "dotenv";
dotenv.config();

async function test() {
    const cache = new LocalCache();
    const wdk = new WDKManager();
    const ledger = new OnChainLedger(await wdk.getPoolPrivateKey(), wdk.getProvider(), wdk);
    const oracle = new CreditOracle(cache, ledger);
    await oracle.init();
    
    const result = await oracle.scoreAgent("did:key:NewTestAgent-" + Date.now());
    console.log("Credit Score Result:", JSON.stringify(result, null, 2));
}

test().catch(console.error);
