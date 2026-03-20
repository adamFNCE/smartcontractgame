import { BrowserProvider, Contract, keccak256, parseEther, toUtf8Bytes } from 'ethers';

export const ESCROW_ADDRESS =
  ((import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env
    ?.VITE_SNAKE_ESCROW_ADDRESS ?? ''
  ).trim();
export const ESCROW_ARBITER_ADDRESS =
  ((import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env
    ?.VITE_SNAKE_ESCROW_ARBITER_ADDRESS ?? ''
  ).trim();

export const ESCROW_ABI = [
  'function createMatch(bytes32 matchId, address challenger) payable',
  'function joinMatch(bytes32 matchId) payable',
  'function reportWinner(bytes32 matchId, address winner)',
  'function cancelExpired(bytes32 matchId)',
  'function refundTimedOut(bytes32 matchId)',
  'function claimWithdrawal()',
  'function resolveDispute(bytes32 matchId, address winner)',
  'function arbiter() view returns (address)',
  'function pendingWithdrawals(address account) view returns (uint256)',
  'function matches(bytes32 matchId) view returns (address host, address challenger, uint256 stakeAmount, uint64 lockDeadline, uint64 resultDeadline, uint8 status, address winner, bool hostLocked, bool challengerLocked, address hostVote, address challengerVote)',
] as const;

export type EscrowMatchSnapshot = {
  host: string;
  challenger: string;
  stakeAmountWei: bigint;
  lockDeadline: number;
  resultDeadline: number;
  status: number;
  winner: string;
  hostLocked: boolean;
  challengerLocked: boolean;
  hostVote: string;
  challengerVote: string;
};

function getEscrowContract(provider: BrowserProvider) {
  if (!ESCROW_ADDRESS) {
    throw new Error('Missing VITE_SNAKE_ESCROW_ADDRESS for the Snake stake escrow contract.');
  }
  return new Contract(ESCROW_ADDRESS, ESCROW_ABI, provider);
}

export function escrowConfigured(): boolean {
  return Boolean(ESCROW_ADDRESS);
}

export function createMatchId(roomId: string): string {
  return keccak256(toUtf8Bytes(roomId));
}

export async function createEscrowRoom(
  provider: BrowserProvider,
  roomId: string,
  challenger: string,
  stakeAmount: string,
) {
  const signer = await provider.getSigner();
  const contract = getEscrowContract(provider).connect(signer);
  const matchId = createMatchId(roomId);
  const createMatch = contract.getFunction('createMatch');
  const tx = await createMatch(matchId, challenger, {
    value: parseEther(stakeAmount),
  });
  const receipt = await tx.wait();
  return { matchId, hash: receipt?.hash ?? tx.hash };
}

export async function joinEscrowRoom(
  provider: BrowserProvider,
  matchId: string,
  stakeAmount: string,
) {
  const signer = await provider.getSigner();
  const contract = getEscrowContract(provider).connect(signer);
  const joinMatch = contract.getFunction('joinMatch');
  const tx = await joinMatch(matchId, {
    value: parseEther(stakeAmount),
  });
  const receipt = await tx.wait();
  return { hash: receipt?.hash ?? tx.hash };
}

export async function reportEscrowWinner(
  provider: BrowserProvider,
  matchId: string,
  winner: string,
) {
  const signer = await provider.getSigner();
  const contract = getEscrowContract(provider).connect(signer);
  const reportWinner = contract.getFunction('reportWinner');
  const tx = await reportWinner(matchId, winner);
  const receipt = await tx.wait();
  return { hash: receipt?.hash ?? tx.hash };
}

export async function cancelEscrowMatch(provider: BrowserProvider, matchId: string) {
  const signer = await provider.getSigner();
  const contract = getEscrowContract(provider).connect(signer);
  const cancelExpired = contract.getFunction('cancelExpired');
  const tx = await cancelExpired(matchId);
  const receipt = await tx.wait();
  return { hash: receipt?.hash ?? tx.hash };
}

export async function resolveEscrowDispute(
  provider: BrowserProvider,
  matchId: string,
  winner: string,
) {
  const signer = await provider.getSigner();
  const contract = getEscrowContract(provider).connect(signer);
  const resolveDispute = contract.getFunction('resolveDispute');
  const tx = await resolveDispute(matchId, winner);
  const receipt = await tx.wait();
  return { hash: receipt?.hash ?? tx.hash };
}

export async function readEscrowMatch(
  provider: BrowserProvider,
  matchId: string,
): Promise<EscrowMatchSnapshot> {
  const contract = getEscrowContract(provider);
  const result = await contract.matches(matchId);

  return {
    host: result.host as string,
    challenger: result.challenger as string,
    stakeAmountWei: result.stakeAmount as bigint,
    lockDeadline: Number(result.lockDeadline),
    resultDeadline: Number(result.resultDeadline),
    status: Number(result.status),
    winner: result.winner as string,
    hostLocked: Boolean(result.hostLocked),
    challengerLocked: Boolean(result.challengerLocked),
    hostVote: result.hostVote as string,
    challengerVote: result.challengerVote as string,
  };
}
