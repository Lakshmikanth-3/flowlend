import { ethers } from "ethers";
import dotenv from "dotenv";
dotenv.config();

async function check() {
    const provider = new ethers.JsonRpcProvider(process.env.ETH_RPC_URL);
    const mnemonic = process.env.WDK_MNEMONIC?.replace(/"/g, '').trim();
    const wallet = ethers.HDNodeWallet.fromPhrase(mnemonic!, undefined, "m/44'/60'/0'/0/0").connect(provider);
    
    console.log("--- POOL ---");
    console.log("Wallet Address:", wallet.address);
    const ethBalance = await provider.getBalance(wallet.address);
    console.log("ETH Balance:", ethers.formatEther(ethBalance));

    const usdtAddress = process.env.USDT_CONTRACT_ADDRESS!;
    const abi = ["function balanceOf(address) view returns (uint256)"];
    const contract = new ethers.Contract(usdtAddress, abi, provider);
    const usdtBalance = await contract.balanceOf(wallet.address);
    console.log("USDT Balance:", ethers.formatUnits(usdtBalance, 6));

    console.log("\n--- BORROWER ---");
    const bMnemonic = process.env.BORROWER_TEST_MNEMONIC?.replace(/"/g, '').trim();
    const bWallet = ethers.HDNodeWallet.fromPhrase(bMnemonic!, undefined, "m/44'/60'/0'/0/0").connect(provider);
    console.log("Borrower Address:", bWallet.address);
    const bEth = await provider.getBalance(bWallet.address);
    console.log("ETH Balance:", ethers.formatEther(bEth));
    const bUsdt = await contract.balanceOf(bWallet.address);
    console.log("USDT Balance:", ethers.formatUnits(bUsdt, 6));
}

check().catch(console.error);
