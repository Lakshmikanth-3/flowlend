import { ethers } from "ethers";
import * as fs from "fs";

const wallet = ethers.Wallet.createRandom();
const data = `MNEMONIC=${wallet.mnemonic?.phrase}\nADDRESS=${wallet.address}\n`;
fs.writeFileSync("wallet_info.txt", data, "utf8");
console.log("Wallet info saved to wallet_info.txt");
