const { ethers } = require('ethers');
const m = 'plug culture elbow subject dwarf nasty side flee rather devote surface easily';
for (let i = 0; i < 20; i++) {
  const p = `m/44'/60'/0'/0/${i}`;
  const w = ethers.HDNodeWallet.fromPhrase(m, undefined, p);
  if (w.address.toLowerCase() === '0x46bbe2bd0a66d8e1e71e005b049d511d46134ae6fe') {
     console.log('FOUND! Index:', i, 'Path:', p);
     process.exit(0);
  }
}
console.log('NOT FOUND in plug culture...');
