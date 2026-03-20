require('dotenv').config();
require('@nomicfoundation/hardhat-ethers');
require('@nomicfoundation/hardhat-chai-matchers');

const PRIVATE_KEY_RAW = (process.env.PRIVATE_KEY || '').trim();
const PRIVATE_KEY_SANITIZED = PRIVATE_KEY_RAW.startsWith('0x')
  ? PRIVATE_KEY_RAW.slice(2)
  : PRIVATE_KEY_RAW;
const PRIVATE_KEY =
  /^[0-9a-fA-F]{64}$/.test(PRIVATE_KEY_SANITIZED) ? `0x${PRIVATE_KEY_SANITIZED}` : '';
const LUKSO_RPC_URL = process.env.LUKSO_RPC_URL || '';

module.exports = {
  solidity: {
    version: '0.8.24',
    settings: {
      optimizer: { enabled: true, runs: 200 }
    }
  },
  paths: {
    sources: './src',
    tests: './test',
    cache: './cache',
    artifacts: './artifacts'
  },
  networks: {
    hardhat: {},
    lukso: {
      url: LUKSO_RPC_URL,
      accounts: PRIVATE_KEY ? [PRIVATE_KEY] : []
    }
  }
};
