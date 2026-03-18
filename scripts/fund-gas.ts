
import { ethers } from "ethers";
import dotenv from "dotenv";
dotenv.config();

async function checkAndFundGas() {
    const rpcUrl = process.env.ETH_RPC_URL;
    const mnemonic = process.env.WDK_MNEMONIC?.replace(/"/g, "").trim();
    const borrowerWallet = process.env.BORROWER_TEST_WALLET;

    if (!rpcUrl || !mnemonic || !borrowerWallet) {
        console.error("Missing env vars");
        return;
    }

    const provider = new ethers.JsonRpcProvider(rpcUrl);
    const poolWallet = ethers.Wallet.fromPhrase(mnemonic).connect(provider);

    const poolBalance = await provider.getBalance(poolWallet.address);
    const borrowerBalance = await provider.getBalance(borrowerWallet);

    console.log(`Pool (${poolWallet.address}) ETH: ${ethers.formatEther(poolBalance)}`);
    console.log(`Borrower (${borrowerWallet}) ETH: ${ethers.formatEther(borrowerBalance)}`);

    if (parseFloat(ethers.formatEther(borrowerBalance)) < 0.001) {
        if (parseFloat(ethers.formatEther(poolBalance)) > 0.002) {
            console.log("Funding borrower with 0.001 ETH for gas...");
            const tx = await poolWallet.sendTransaction({
                to: borrowerWallet,
                value: ethers.parseEther("0.001")
            });
            await tx.wait();
            console.log("Gas funded!");
        } else {
            console.log("Pool has insufficient ETH to fund borrower gas.");
        }
    } else {
        console.log("Borrower already has enough gas ETH.");
    }
}

checkAndFundGas().catch(console.error);
