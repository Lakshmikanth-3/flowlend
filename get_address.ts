import { ethers } from "ethers";
const phrase = process.env.WDK_MNEMONIC;
const wallet = ethers.HDNodeWallet.fromPhrase(phrase, undefined, "m/44'/60'/0'/0/0");
console.log("WALLET_ADDRESS=" + wallet.address);
