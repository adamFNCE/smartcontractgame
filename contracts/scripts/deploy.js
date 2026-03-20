const hre = require('hardhat');

async function main() {
  const [deployer] = await hre.ethers.getSigners();
  const Escrow = await hre.ethers.getContractFactory('SnakeStakeEscrow');
  const arbiter = process.env.ARBITER_ADDRESS || deployer.address;
  const feeRecipient = process.env.FEE_RECIPIENT_ADDRESS || deployer.address;
  const lockWindowSeconds = Number(process.env.LOCK_WINDOW_SECONDS || 1800);
  const resultWindowSeconds = Number(process.env.RESULT_WINDOW_SECONDS || 1800);
  const escrow = await Escrow.deploy(arbiter, feeRecipient, 300, lockWindowSeconds, resultWindowSeconds);
  await escrow.waitForDeployment();

  console.log('SnakeStakeEscrow deployed by:', deployer.address);
  console.log('Arbiter address:', arbiter);
  console.log('Fee recipient:', feeRecipient);
  console.log('Lock window seconds:', lockWindowSeconds);
  console.log('Result window seconds:', resultWindowSeconds);
  console.log('SnakeStakeEscrow address:', await escrow.getAddress());
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
