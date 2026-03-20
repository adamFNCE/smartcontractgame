const { expect } = require('chai');
const { ethers } = require('hardhat');

describe('SnakeStakeEscrow', function () {
  const stake = ethers.parseEther('1');

  async function deployFixture() {
    const [deployer, arbiter, host, challenger] = await ethers.getSigners();
    const Escrow = await ethers.getContractFactory('SnakeStakeEscrow');
    const escrow = await Escrow.deploy(arbiter.address, deployer.address, 300, 300, 300);
    await escrow.waitForDeployment();
    return { deployer, arbiter, host, challenger, escrow };
  }

  it('creates, joins, and auto-settles when both players report the same winner', async function () {
    const { deployer, host, challenger, escrow } = await deployFixture();
    const matchId = ethers.id('snake-match-1');

    await escrow.connect(host).createMatch(matchId, challenger.address, { value: stake });
    await escrow.connect(challenger).joinMatch(matchId, { value: stake });

    const winnerBefore = await ethers.provider.getBalance(host.address);
    const feeBefore = await ethers.provider.getBalance(deployer.address);

    const hostReportTx = await escrow.connect(host).reportWinner(matchId, host.address);
    const hostReportReceipt = await hostReportTx.wait();
    const hostGasPaid = hostReportReceipt.gasUsed * hostReportReceipt.gasPrice;

    const tx = await escrow.connect(challenger).reportWinner(matchId, host.address);
    const receipt = await tx.wait();
    const gasPaid = receipt.gasUsed * receipt.gasPrice;

    const winnerAfter = await ethers.provider.getBalance(host.address);
    const feeAfter = await ethers.provider.getBalance(deployer.address);

    const expectedFee = (stake * 2n * 300n) / 10_000n;
    const expectedPayout = stake * 2n - expectedFee;

    expect(winnerAfter).to.equal(winnerBefore + expectedPayout - hostGasPaid);
    expect(feeAfter).to.equal(feeBefore + expectedFee);

    const matchData = await escrow.matches(matchId);
    expect(matchData.status).to.equal(5n);
    expect(matchData.winner).to.equal(host.address);
    expect(gasPaid > 0n).to.equal(true);
  });

  it('refunds the host if the challenger never joins before expiry', async function () {
    const { host, challenger, escrow } = await deployFixture();
    const matchId = ethers.id('snake-match-2');

    await escrow.connect(host).createMatch(matchId, challenger.address, { value: stake });
    await ethers.provider.send('evm_increaseTime', [301]);
    await ethers.provider.send('evm_mine', []);

    const before = await ethers.provider.getBalance(host.address);
    const tx = await escrow.connect(host).cancelExpired(matchId);
    const receipt = await tx.wait();
    const gasPaid = receipt.gasUsed * receipt.gasPrice;
    const after = await ethers.provider.getBalance(host.address);

    expect(after).to.equal(before + stake - gasPaid);

    const matchData = await escrow.matches(matchId);
    expect(matchData.status).to.equal(6n);
  });

  it('moves to disputed when players report different winners and lets arbiter resolve', async function () {
    const { arbiter, host, challenger, escrow } = await deployFixture();
    const matchId = ethers.id('snake-match-3');

    await escrow.connect(host).createMatch(matchId, challenger.address, { value: stake });
    await escrow.connect(challenger).joinMatch(matchId, { value: stake });
    await escrow.connect(host).reportWinner(matchId, host.address);
    await escrow.connect(challenger).reportWinner(matchId, challenger.address);

    let matchData = await escrow.matches(matchId);
    expect(matchData.status).to.equal(4n);

    await escrow.connect(arbiter).resolveDispute(matchId, challenger.address);

    matchData = await escrow.matches(matchId);
    expect(matchData.status).to.equal(5n);
    expect(matchData.winner).to.equal(challenger.address);
  });

  it('marks first winner report as reported and rejects duplicate reports from same wallet', async function () {
    const { host, challenger, escrow } = await deployFixture();
    const matchId = ethers.id('snake-match-4');

    await escrow.connect(host).createMatch(matchId, challenger.address, { value: stake });
    await escrow.connect(challenger).joinMatch(matchId, { value: stake });
    await escrow.connect(host).reportWinner(matchId, host.address);

    const matchData = await escrow.matches(matchId);
    expect(matchData.status).to.equal(3n);

    await expect(escrow.connect(host).reportWinner(matchId, host.address)).to.be.reverted;
  });

  it('refunds both players if result resolution times out', async function () {
    const { host, challenger, escrow } = await deployFixture();
    const matchId = ethers.id('snake-match-5');

    await escrow.connect(host).createMatch(matchId, challenger.address, { value: stake });
    await escrow.connect(challenger).joinMatch(matchId, { value: stake });
    await escrow.connect(host).reportWinner(matchId, host.address);

    await ethers.provider.send('evm_increaseTime', [301]);
    await ethers.provider.send('evm_mine', []);

    const hostBefore = await ethers.provider.getBalance(host.address);
    const challengerBefore = await ethers.provider.getBalance(challenger.address);

    const tx = await escrow.connect(challenger).refundTimedOut(matchId);
    const receipt = await tx.wait();
    const gasPaid = receipt.gasUsed * receipt.gasPrice;

    const hostAfter = await ethers.provider.getBalance(host.address);
    const challengerAfter = await ethers.provider.getBalance(challenger.address);
    const matchData = await escrow.matches(matchId);

    expect(hostAfter).to.equal(hostBefore + stake);
    expect(challengerAfter).to.equal(challengerBefore + stake - gasPaid);
    expect(matchData.status).to.equal(6n);
  });
});
