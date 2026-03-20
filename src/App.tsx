import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { BrowserProvider, ethers } from 'ethers';
import {
  chooseAiDirection,
  createArena,
  queueDirection,
  stepArena,
  type ArenaState,
  type Direction,
} from './game';
import {
  cancelEscrowMatch,
  createEscrowRoom,
  ESCROW_ARBITER_ADDRESS,
  escrowConfigured,
  joinEscrowRoom,
  readEscrowMatch,
  reportEscrowWinner,
  resolveEscrowDispute,
} from './escrow';
import { connectUniversalProfile, type UniversalProfile } from './wallet';

type TabKey = 'play' | 'stakes' | 'how';
type ViewMode = 'solo' | 'duel' | 'ai';
type WalletState = {
  address: string;
  profile: UniversalProfile;
};

type StakeRoom = {
  id: string;
  matchId: string;
  hostAddress: string;
  hostName: string;
  challengerAddress: string;
  stakeAmount: string;
  prize: string;
  createdAt: number;
  status: 'draft' | 'open' | 'ready' | 'reported' | 'disputed' | 'settled' | 'cancelled';
  hostLocked: boolean;
  challengerLocked: boolean;
  winnerAddress: string;
  hostVote: string;
  challengerVote: string;
  txHash: string;
};

type StakeModalState =
  | {
      type: 'create';
      pending: boolean;
      error: string;
    }
  | {
      type: 'join';
      pending: boolean;
      error: string;
      roomId: string;
    }
  | {
      type: 'report';
      pending: boolean;
      error: string;
      roomId: string;
      winnerAddress: string;
    }
  | {
      type: 'cancel';
      pending: boolean;
      error: string;
      roomId: string;
    }
  | {
      type: 'resolve';
      pending: boolean;
      error: string;
      roomId: string;
      winnerAddress: string;
    }
  | {
      type: 'status';
      pending: false;
      error: string;
      title: string;
      body: string;
    };

const STORAGE_KEY = 'lukso-snake-stakes-v1';
const LUKSO_CHAIN_ID = 42;
const LUKSO_TESTNET_CHAIN_ID = 4201;
const BRAND_WORD = 'LUKSO';
const TICK_MS: Record<ViewMode, number> = {
  solo: 130,
  duel: 150,
  ai: 110,
};

const seededRooms: StakeRoom[] = [
  {
    id: 'UP-SNAKE-51',
    matchId: '',
    hostAddress: '0x6230143Fe178d1C790748cFB03C544166Bf0c86a',
    hostName: 'Frozeman',
    challengerAddress: '',
    stakeAmount: '1.20',
    prize: 'Winner takes 2.32 LYX after protocol split',
    createdAt: Date.now() - 1000 * 60 * 18,
    status: 'open',
    hostLocked: true,
    challengerLocked: false,
    winnerAddress: '',
    hostVote: '',
    challengerVote: '',
    txHash: '',
  },
];

function shortAddress(address: string): string {
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

function createRoomCode(): string {
  return `UP-SNAKE-${Math.floor(Math.random() * 90 + 10)}`;
}

function loadRooms(): StakeRoom[] {
  if (typeof window === 'undefined') {
    return seededRooms;
  }

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return seededRooms;
    }
    const parsed = JSON.parse(raw) as Partial<StakeRoom>[];
    if (!Array.isArray(parsed) || !parsed.length) {
      return seededRooms;
    }
    return parsed.map((room, index) => ({
      id: room.id ?? `UP-SNAKE-${index + 10}`,
      matchId: room.matchId ?? '',
      hostAddress: room.hostAddress ?? '',
      hostName: room.hostName ?? 'Unknown',
      challengerAddress: room.challengerAddress ?? '',
      stakeAmount: room.stakeAmount ?? '0.25',
      prize: room.prize ?? 'Winner takes the pot',
      createdAt: room.createdAt ?? Date.now(),
      status: room.status ?? 'draft',
      hostLocked: room.hostLocked ?? false,
      challengerLocked: room.challengerLocked ?? false,
      winnerAddress: room.winnerAddress ?? '',
      hostVote: room.hostVote ?? '',
      challengerVote: room.challengerVote ?? '',
      txHash: room.txHash ?? '',
    }));
  } catch {
    return seededRooms;
  }
}

function formatModeTitle(mode: ViewMode): string {
  if (mode === 'duel') {
    return 'PvP Stakes';
  }
  if (mode === 'ai') {
    return 'AI Demo';
  }
  return 'Solo Sprint';
}

function roomStatusLabel(room: StakeRoom): string {
  switch (room.status) {
    case 'draft':
      return 'Draft';
    case 'open':
      return room.hostLocked ? 'Host funded' : 'Open';
    case 'ready':
      return 'Escrow live';
    case 'reported':
      return 'Waiting on result';
    case 'disputed':
      return 'Disputed';
    case 'settled':
      return 'Paid out';
    case 'cancelled':
      return 'Cancelled';
  }
}

function mapSnapshotStatus(status: number, hostVote: string, challengerVote: string): StakeRoom['status'] {
  if (status === 1) {
    return 'open';
  }
  if (status === 2) {
    return 'ready';
  }
  if (status === 3) {
    return 'reported';
  }
  if (status === 4) {
    return 'disputed';
  }
  if (status === 5) {
    return 'settled';
  }
  if (status === 6) {
    return 'cancelled';
  }
  return 'draft';
}

function isSupportedChain(chainId: number): boolean {
  return chainId === LUKSO_CHAIN_ID || chainId === LUKSO_TESTNET_CHAIN_ID;
}

function roomWinnerLabel(room: StakeRoom): string {
  if (!room.winnerAddress) {
    return 'Winner pending';
  }
  return room.winnerAddress === room.hostAddress ? `${room.hostName} won` : 'Challenger won';
}

function formatOutcome(viewMode: ViewMode, arena: ArenaState, wallet: WalletState | null): string {
  if (arena.outcome === 'running') {
    return arena.winnerReason;
  }
  if (viewMode === 'solo') {
    return `${wallet?.profile.username ?? 'Runner'} crashed. Final score ${arena.snakes.alpha.score}.`;
  }
  if (arena.outcome === 'alpha') {
    return `${wallet?.profile.username ?? 'Alpha'} takes the arena.`;
  }
  if (arena.outcome === 'beta') {
    return viewMode === 'ai' ? 'Ghost AI closes the loop and wins.' : 'Beta serpent secures the pot.';
  }
  return 'Dead heat. Reset and run it back.';
}

function keyToDirection(key: string): Direction | null {
  switch (key) {
    case 'ArrowUp':
    case 'w':
    case 'W':
      return 'up';
    case 'ArrowDown':
    case 's':
    case 'S':
      return 'down';
    case 'ArrowLeft':
    case 'a':
    case 'A':
      return 'left';
    case 'ArrowRight':
    case 'd':
    case 'D':
      return 'right';
    default:
      return null;
  }
}

function directionLabel(direction: Direction): string {
  switch (direction) {
    case 'up':
      return '↑';
    case 'down':
      return '↓';
    case 'left':
      return '←';
    case 'right':
      return '→';
  }
}

function createArenaForView(viewMode: ViewMode): ArenaState {
  return createArena(viewMode === 'solo' ? 'solo' : 'duel');
}

function getCenteredBodyLetter(segmentIndex: number, length: number): string {
  const bodyLength = length - 1;
  if (segmentIndex === 0 || bodyLength < BRAND_WORD.length) {
    return '';
  }

  const startIndex = 1 + Math.floor((bodyLength - BRAND_WORD.length) / 2);
  const letterIndex = segmentIndex - startIndex;
  if (letterIndex < 0 || letterIndex >= BRAND_WORD.length) {
    return '';
  }

  return BRAND_WORD[letterIndex];
}

export default function App() {
  const [tab, setTab] = useState<TabKey>('play');
  const [viewMode, setViewMode] = useState<ViewMode>('solo');
  const [arena, setArena] = useState<ArenaState>(() => createArenaForView('solo'));
  const [running, setRunning] = useState(true);

  const [wallet, setWallet] = useState<WalletState | null>(null);
  const [networkName, setNetworkName] = useState('Not connected');
  const [walletBalance, setWalletBalance] = useState('0');
  const [walletError, setWalletError] = useState('');
  const [isConnecting, setIsConnecting] = useState(false);

  const [stakeAmount, setStakeAmount] = useState('0.25');
  const [challengerAddress, setChallengerAddress] = useState('');
  const [stakeMessage, setStakeMessage] = useState('Create an on-brand duel room and share the code.');
  const [rooms, setRooms] = useState<StakeRoom[]>(() => loadRooms());
  const [stakeModal, setStakeModal] = useState<StakeModalState | null>(null);

  const leaderboard = useMemo(
    () => [
      { name: wallet?.profile.username ?? 'You', score: arena.snakes.alpha.score, tag: formatModeTitle(viewMode) },
      { name: 'Ghost AI', score: arena.snakes.beta.score, tag: 'Simulation' },
      { name: 'Frozeman', score: 11, tag: 'Stakes' },
    ],
    [arena.snakes.alpha.score, arena.snakes.beta.score, viewMode, wallet?.profile.username],
  );

  const statusText = useMemo(() => formatOutcome(viewMode, arena, wallet), [arena, viewMode, wallet]);
  const alphaLabel = wallet?.profile.username ?? 'Alpha Runner';
  const betaLabel = viewMode === 'ai' ? 'Ghost AI' : 'Beta Rival';
  const isGameOver = arena.outcome !== 'running';
  const isArbiter =
    wallet?.address && ESCROW_ARBITER_ADDRESS
      ? wallet.address.toLowerCase() === ESCROW_ARBITER_ADDRESS.toLowerCase()
      : false;

  function steerSnake(target: 'alpha' | 'beta', direction: Direction) {
    setArena((current) => {
      const base = current.outcome === 'running' ? current : createArenaForView(viewMode);
      return {
        ...base,
        snakes: {
          ...base.snakes,
          [target]: queueDirection(base.snakes[target], direction),
        },
      };
    });
    setRunning(true);
  }

  function restartRound() {
    setArena(createArenaForView(viewMode));
    setRunning(true);
  }

  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(rooms));
    }
  }, [rooms]);

  useEffect(() => {
    setArena(createArenaForView(viewMode));
    setRunning(true);
  }, [viewMode]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === ' ') {
        event.preventDefault();
        if (isGameOver) {
          restartRound();
        } else {
          setRunning((value) => !value);
        }
        return;
      }

      const direction = keyToDirection(event.key);
      if (!direction) {
        return;
      }

      event.preventDefault();

      const alphaKey = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key);
      const betaKey = ['w', 'W', 'a', 'A', 's', 'S', 'd', 'D'].includes(event.key);

      if (alphaKey) {
        steerSnake('alpha', direction);
      }

      if (viewMode === 'duel' && betaKey) {
        steerSnake('beta', direction);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isGameOver, viewMode]);

  useEffect(() => {
    if (!running || arena.outcome !== 'running') {
      return;
    }

    const timer = window.setTimeout(() => {
      setArena((current) => {
        let next = current;

        if (viewMode === 'ai') {
          next = {
            ...next,
            snakes: {
              ...next.snakes,
              alpha: queueDirection(next.snakes.alpha, chooseAiDirection(next, 'alpha')),
              beta: queueDirection(next.snakes.beta, chooseAiDirection(next, 'beta')),
            },
          };
        }

        return stepArena(next);
      });
    }, TICK_MS[viewMode]);

    return () => window.clearTimeout(timer);
  }, [arena, running, viewMode]);

  async function handleConnectWallet() {
    setIsConnecting(true);
    setWalletError('');

    try {
      const connection = await connectUniversalProfile();
      if (!connection.account || !connection.profile) {
        throw new Error('Wallet connected but no account was returned.');
      }

      const provider = new BrowserProvider(connection.provider);
      const [network, balanceWei] = await Promise.all([
        provider.getNetwork(),
        provider.getBalance(connection.account),
      ]);

      const chainId = Number(network.chainId);
      const networkLabel =
        chainId === LUKSO_CHAIN_ID
          ? 'LUKSO Mainnet'
          : chainId === LUKSO_TESTNET_CHAIN_ID
            ? 'LUKSO Testnet'
            : network.name || `Chain ${chainId}`;

      setWallet({
        address: connection.account,
        profile: connection.profile,
      });
      setNetworkName(networkLabel);
      setWalletBalance(Number(ethers.formatEther(balanceWei)).toFixed(3));
      setStakeMessage(
        isSupportedChain(chainId)
          ? 'Universal Profile linked. You can create or join a duel room now.'
          : 'Universal Profile linked, but stake actions require LUKSO Mainnet or LUKSO Testnet.',
      );
    } catch (error) {
      setWalletError(error instanceof Error ? error.message : 'Unable to connect wallet.');
    } finally {
      setIsConnecting(false);
    }
  }

  function resetArena() {
    restartRound();
  }

  function openCreateStakeModal() {
    if (!wallet) {
      setStakeMessage('Connect a Universal Profile before opening a stake room.');
      return;
    }

    const amount = Number(stakeAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setStakeMessage('Enter a valid LYX amount to seed the room.');
      return;
    }

    if (!challengerAddress.trim()) {
      setStakeMessage('Add a challenger UP address so the escrow contract knows who can join.');
      return;
    }

    setStakeModal({
      type: 'create',
      pending: false,
      error: '',
    });
  }

  function openJoinModal(roomId: string) {
    if (!wallet) {
      setStakeMessage('Connect your Universal Profile before joining a room.');
      return;
    }

    setStakeModal({
      type: 'join',
      pending: false,
      error: '',
      roomId,
    });
  }

  function openReportModal(roomId: string, winnerAddress: string) {
    setStakeModal({
      type: 'report',
      pending: false,
      error: '',
      roomId,
      winnerAddress,
    });
  }

  function openCancelModal(roomId: string) {
    setStakeModal({
      type: 'cancel',
      pending: false,
      error: '',
      roomId,
    });
  }

  function openResolveModal(roomId: string, winnerAddress: string) {
    setStakeModal({
      type: 'resolve',
      pending: false,
      error: '',
      roomId,
      winnerAddress,
    });
  }

  function closeModal() {
    setStakeModal(null);
  }

  async function refreshWalletBalance(walletAddress: string) {
    if (!wallet || !window.ethereum) {
      return;
    }
    const provider = new BrowserProvider(window.ethereum!);
    const balanceWei = await provider.getBalance(walletAddress);
    setWalletBalance(Number(ethers.formatEther(balanceWei)).toFixed(3));
  }

  async function ensureSupportedStakeNetwork(provider: BrowserProvider): Promise<boolean> {
    const network = await provider.getNetwork();
    const chainId = Number(network.chainId);
    if (isSupportedChain(chainId)) {
      return true;
    }

    setStakeModal({
      type: 'status',
      pending: false,
      error: '',
      title: 'Unsupported network',
      body: `Stake actions require LUKSO Mainnet or LUKSO Testnet. Current wallet network: ${network.name || `Chain ${chainId}`}.`,
    });
    return false;
  }

  async function syncRoomsFromChain() {
    if (typeof window === 'undefined' || !window.ethereum || !escrowConfigured()) {
      return;
    }

    const provider = new BrowserProvider(window.ethereum);
    const nextRooms = await Promise.all(
      rooms.map(async (room) => {
        if (!room.matchId) {
          return room;
        }
        try {
          const snapshot = await readEscrowMatch(provider, room.matchId);
          return {
            ...room,
            challengerAddress: snapshot.challenger || room.challengerAddress,
            hostLocked: snapshot.hostLocked,
            challengerLocked: snapshot.challengerLocked,
            winnerAddress: snapshot.winner,
            hostVote: snapshot.hostVote,
            challengerVote: snapshot.challengerVote,
            status: mapSnapshotStatus(snapshot.status, snapshot.hostVote, snapshot.challengerVote),
          };
        } catch {
          return room;
        }
      }),
    );

    setRooms(nextRooms);
  }

  useEffect(() => {
    void syncRoomsFromChain();
  }, [wallet?.address]);

  async function confirmCreateStakeRoom() {
    if (!wallet) {
      return;
    }
    if (!window.ethereum) {
      setStakeModal({
        type: 'create',
        pending: false,
        error: 'No injected wallet provider found in the browser.',
      });
      return;
    }

    if (!escrowConfigured()) {
      setStakeModal({
        type: 'status',
        pending: false,
        error: '',
        title: 'Escrow address missing',
        body: 'Deploy `contracts/src/SnakeStakeEscrow.sol`, then set `VITE_SNAKE_ESCROW_ADDRESS` before creating live stake rooms.',
      });
      return;
    }

    const roomId = createRoomCode();
    const amount = Number(stakeAmount).toFixed(2);
    const provider = new BrowserProvider(window.ethereum!);
    if (!(await ensureSupportedStakeNetwork(provider))) {
      return;
    }

    try {
      setStakeModal({ type: 'create', pending: true, error: '' });
      const { matchId, hash } = await createEscrowRoom(provider, roomId, challengerAddress.trim(), amount);

      const room: StakeRoom = {
        id: roomId,
        matchId,
        hostAddress: wallet.address,
        hostName: wallet.profile.username,
        challengerAddress: challengerAddress.trim(),
        stakeAmount: amount,
        prize: `Winner takes ${(Number(amount) * 2 * 0.97).toFixed(2)} LYX after protocol split`,
        createdAt: Date.now(),
        status: 'open',
        hostLocked: true,
        challengerLocked: false,
        winnerAddress: '',
        hostVote: '',
        challengerVote: '',
        txHash: hash,
      };

      setRooms((current) => [room, ...current].slice(0, 8));
      setStakeMessage(`Escrow room ${room.id} created onchain. Waiting for challenger funding.`);
      setStakeModal({
        type: 'status',
        pending: false,
        error: '',
        title: 'Stake room created',
        body: `Host stake locked. Share ${room.id} with the challenger so they can fund the escrow.`,
      });
      await syncRoomsFromChain();
      await refreshWalletBalance(wallet.address);
    } catch (error) {
      setStakeModal({
        type: 'create',
        pending: false,
        error: error instanceof Error ? error.message : 'Unable to create escrow room.',
      });
    }
  }

  async function confirmJoinRoom(roomId: string) {
    if (!wallet) {
      return;
    }
    if (!window.ethereum) {
      setStakeModal({
        type: 'join',
        pending: false,
        error: 'No injected wallet provider found in the browser.',
        roomId,
      });
      return;
    }

    const room = rooms.find((entry) => entry.id === roomId);
    if (!room) {
      return;
    }
    if (room.challengerAddress && room.challengerAddress.toLowerCase() !== wallet.address.toLowerCase()) {
      setStakeModal({
        type: 'join',
        pending: false,
        error: 'This escrow room is locked to a different challenger address.',
        roomId,
      });
      return;
    }

    if (!escrowConfigured() || !room.matchId) {
      setStakeModal({
        type: 'status',
        pending: false,
        error: '',
        title: 'Room not wired',
        body: 'This room does not have an onchain match id yet. Create a fresh room after the escrow contract is deployed.',
      });
      return;
    }

    const provider = new BrowserProvider(window.ethereum!);
    if (!(await ensureSupportedStakeNetwork(provider))) {
      return;
    }

    try {
      setStakeModal({ type: 'join', pending: true, error: '', roomId });
      await joinEscrowRoom(provider, room.matchId, room.stakeAmount);
      const snapshot = await readEscrowMatch(provider, room.matchId);

      setRooms((current) =>
        current.map((entry) =>
          entry.id === roomId
            ? {
                ...entry,
                challengerAddress: wallet.address,
                challengerLocked: snapshot.challengerLocked,
                hostLocked: snapshot.hostLocked,
                hostVote: snapshot.hostVote,
                challengerVote: snapshot.challengerVote,
                winnerAddress: snapshot.winner,
                status: mapSnapshotStatus(snapshot.status, snapshot.hostVote, snapshot.challengerVote),
              }
            : entry,
        ),
      );
      setViewMode('duel');
      setTab('play');
      setStakeMessage(`Stake funded for ${roomId}. Duel lane is ready.`);
      setStakeModal({
        type: 'status',
        pending: false,
        error: '',
        title: 'Escrow funded',
        body: 'Both players are locked. Play the round, then both wallets can report the winner to release funds.',
      });
      await syncRoomsFromChain();
      await refreshWalletBalance(wallet.address);
    } catch (error) {
      setStakeModal({
        type: 'join',
        pending: false,
        error: error instanceof Error ? error.message : 'Unable to join escrow room.',
        roomId,
      });
    }
  }

  async function confirmReportWinner(roomId: string, winnerAddress: string) {
    if (!wallet) {
      return;
    }
    if (!window.ethereum) {
      setStakeModal({
        type: 'report',
        pending: false,
        error: 'No injected wallet provider found in the browser.',
        roomId,
        winnerAddress,
      });
      return;
    }

    const room = rooms.find((entry) => entry.id === roomId);
    if (!room || !room.matchId) {
      return;
    }

    const provider = new BrowserProvider(window.ethereum!);
    if (!(await ensureSupportedStakeNetwork(provider))) {
      return;
    }

    try {
      setStakeModal({ type: 'report', pending: true, error: '', roomId, winnerAddress });
      await reportEscrowWinner(provider, room.matchId, winnerAddress);
      const snapshot = await readEscrowMatch(provider, room.matchId);

      setRooms((current) =>
        current.map((entry) =>
          entry.id === roomId
            ? {
                ...entry,
                hostVote: snapshot.hostVote,
                challengerVote: snapshot.challengerVote,
                winnerAddress: snapshot.winner,
                status: mapSnapshotStatus(snapshot.status, snapshot.hostVote, snapshot.challengerVote),
              }
            : entry,
        ),
      );

      setStakeModal({
        type: 'status',
        pending: false,
        error: '',
        title: snapshot.status === 5 ? 'Payout sent' : snapshot.status === 4 ? 'Match disputed' : 'Winner reported',
        body:
          snapshot.status === 5
            ? 'Both players reported the same winner. Escrow settled and payout was sent automatically.'
            : snapshot.status === 4
              ? 'Players reported different winners. This room now requires the arbiter wallet to resolve the dispute.'
            : 'Your result is recorded. The other player must report the same winner to release funds.',
      });
      setStakeMessage(
        snapshot.status === 5
          ? `${roomId} settled.`
          : snapshot.status === 4
            ? `${roomId} is disputed and awaiting arbiter resolution.`
            : `Waiting on second result confirmation for ${roomId}.`,
      );
      await syncRoomsFromChain();
      await refreshWalletBalance(wallet.address);
    } catch (error) {
      setStakeModal({
        type: 'report',
        pending: false,
        error: error instanceof Error ? error.message : 'Unable to report winner.',
        roomId,
        winnerAddress,
      });
    }
  }

  async function confirmCancelRoom(roomId: string) {
    if (!wallet) {
      return;
    }
    if (!window.ethereum) {
      setStakeModal({
        type: 'cancel',
        pending: false,
        error: 'No injected wallet provider found in the browser.',
        roomId,
      });
      return;
    }

    const room = rooms.find((entry) => entry.id === roomId);
    if (!room || !room.matchId) {
      return;
    }
    if (room.hostAddress.toLowerCase() !== wallet.address.toLowerCase()) {
      setStakeModal({
        type: 'cancel',
        pending: false,
        error: 'Only the host can reclaim an expired room.',
        roomId,
      });
      return;
    }

    const provider = new BrowserProvider(window.ethereum!);
    if (!(await ensureSupportedStakeNetwork(provider))) {
      return;
    }
    try {
      setStakeModal({ type: 'cancel', pending: true, error: '', roomId });
      await cancelEscrowMatch(provider, room.matchId);
      setRooms((current) =>
        current.map((entry) =>
          entry.id === roomId
            ? {
                ...entry,
                status: 'cancelled',
                hostLocked: false,
              }
            : entry,
        ),
      );
      setStakeModal({
        type: 'status',
        pending: false,
        error: '',
        title: 'Refund sent',
        body: 'The challenger did not fund in time. The escrow was cancelled and the host stake was returned.',
      });
      setStakeMessage(`${roomId} expired and the host stake was refunded.`);
      await syncRoomsFromChain();
      await refreshWalletBalance(wallet.address);
    } catch (error) {
      setStakeModal({
        type: 'cancel',
        pending: false,
        error: error instanceof Error ? error.message : 'Unable to cancel expired room.',
        roomId,
      });
    }
  }

  async function confirmResolveDispute(roomId: string, winnerAddress: string) {
    if (!wallet) {
      return;
    }
    if (!window.ethereum) {
      setStakeModal({
        type: 'resolve',
        pending: false,
        error: 'No injected wallet provider found in the browser.',
        roomId,
        winnerAddress,
      });
      return;
    }
    if (!isArbiter) {
      setStakeModal({
        type: 'resolve',
        pending: false,
        error: 'Only the configured arbiter wallet can resolve disputes.',
        roomId,
        winnerAddress,
      });
      return;
    }

    const room = rooms.find((entry) => entry.id === roomId);
    if (!room || !room.matchId) {
      return;
    }

    const provider = new BrowserProvider(window.ethereum!);
    if (!(await ensureSupportedStakeNetwork(provider))) {
      return;
    }

    try {
      setStakeModal({ type: 'resolve', pending: true, error: '', roomId, winnerAddress });
      await resolveEscrowDispute(provider, room.matchId, winnerAddress);
      const snapshot = await readEscrowMatch(provider, room.matchId);
      setRooms((current) =>
        current.map((entry) =>
          entry.id === roomId
            ? {
                ...entry,
                winnerAddress: snapshot.winner,
                hostVote: snapshot.hostVote,
                challengerVote: snapshot.challengerVote,
                status: mapSnapshotStatus(snapshot.status, snapshot.hostVote, snapshot.challengerVote),
              }
            : entry,
        ),
      );
      setStakeModal({
        type: 'status',
        pending: false,
        error: '',
        title: 'Dispute resolved',
        body: 'The arbiter resolved the mismatch and payout was sent to the selected winner.',
      });
      setStakeMessage(`${roomId} resolved by arbiter.`);
      await syncRoomsFromChain();
      await refreshWalletBalance(wallet.address);
    } catch (error) {
      setStakeModal({
        type: 'resolve',
        pending: false,
        error: error instanceof Error ? error.message : 'Unable to resolve dispute.',
        roomId,
        winnerAddress,
      });
    }
  }

  return (
    <main className="shell">
      <div className="glow glow--pink" />
      <div className="glow glow--lime" />

      <section className="hero">
        <div className="hero__copy">
          <p className="eyebrow">LUKSO Arcade / Snake Protocol</p>
          <h1>UP Snake Arena.</h1>
          <p className="hero__lede">
            Solo runs, local PvP stake rooms, and an AI mode in one tighter LUKSO arcade shell.
          </p>

          <div className="hero__metrics">
            <div>
              <strong>{arena.snakes.alpha.score}</strong>
              <span>Alpha score</span>
            </div>
            <div>
              <strong>{rooms.length}</strong>
              <span>Open rooms</span>
            </div>
            <div>
              <strong>{viewMode === 'ai' ? '2x AI' : 'UP-ready'}</strong>
              <span>Session mode</span>
            </div>
          </div>
        </div>

        <aside className="wallet-card">
          <div className="wallet-card__header">
            <div>
              <p className="eyebrow">Universal Profile</p>
              <h2>Connect your identity</h2>
            </div>
            <button className="button button--primary" onClick={handleConnectWallet} disabled={isConnecting}>
              {isConnecting ? 'Connecting...' : wallet ? 'Connected' : 'Connect UP'}
            </button>
          </div>

          {wallet ? (
            <div className="wallet-profile">
              <img src={wallet.profile.avatar} alt={wallet.profile.username} />
              <div>
                <strong>{wallet.profile.username}</strong>
                <span>{shortAddress(wallet.address)}</span>
              </div>
            </div>
          ) : (
            <p className="wallet-copy">
              Link a Universal Profile to stamp your runs, create rooms, and show your identity in
              the stake feed.
            </p>
          )}

          <div className="wallet-stats">
            <div>
              <span>Network</span>
              <strong>{networkName}</strong>
            </div>
            <div>
              <span>Balance</span>
              <strong>{walletBalance} LYX</strong>
            </div>
          </div>

          {walletError ? <p className="inline-error">{walletError}</p> : null}
        </aside>
      </section>

      <nav className="tabs">
        {[
          ['play', 'Arena'],
          ['stakes', 'Stakes'],
          ['how', 'How'],
        ].map(([key, label]) => (
          <button
            key={key}
            className={`tab ${tab === key ? 'tab--active' : ''}`}
            onClick={() => setTab(key as TabKey)}
          >
            {label}
          </button>
        ))}
      </nav>

      <section className={`panel ${tab === 'play' ? '' : 'panel--hidden'}`}>
        <div className="mode-strip">
          {[
            ['solo', 'Solo'],
            ['duel', 'PvP'],
            ['ai', 'AI'],
          ].map(([key, label]) => (
            <button
              key={key}
              className={`mode-chip ${viewMode === key ? 'mode-chip--active' : ''}`}
              onClick={() => setViewMode(key as ViewMode)}
            >
              {label}
            </button>
          ))}
          <button className="button button--ghost" onClick={() => setRunning((value) => !value)}>
            {running ? 'Pause' : 'Resume'}
          </button>
          <button className="button button--ghost" onClick={resetArena}>
            Reset
          </button>
        </div>

        <div className="layout">
          <section className="game-card">
            <div className="game-card__top">
              <div>
                <p className="eyebrow">Arena feed</p>
                <h2>{formatModeTitle(viewMode)}</h2>
              </div>
              <div className="status-stack">
                <p className="status-pill">{statusText}</p>
                {isGameOver ? (
                  <button className="button button--primary status-reset" onClick={restartRound}>
                    Play again
                  </button>
                ) : null}
              </div>
            </div>

            <div
              className="board"
              role="img"
              aria-label="Snake game board"
              onClick={isGameOver ? restartRound : undefined}
              style={
                {
                  '--cols': arena.width,
                  '--rows': arena.height,
                } as CSSProperties
              }
            >
              {Array.from({ length: arena.width * arena.height }).map((_, index) => {
                const x = index % arena.width;
                const y = Math.floor(index / arena.width);
                const isFood = arena.food.x === x && arena.food.y === y;
                const alphaIndex = arena.snakes.alpha.body.findIndex(
                  (segment) => segment.x === x && segment.y === y,
                );
                const betaIndex = arena.snakes.beta.body.findIndex(
                  (segment) => segment.x === x && segment.y === y,
                );
                const isAlpha = alphaIndex === 0;
                const isAlphaBody = alphaIndex > 0;
                const isBeta = betaIndex === 0;
                const isBetaBody = betaIndex > 0;
                const alphaLetter = getCenteredBodyLetter(alphaIndex, arena.snakes.alpha.body.length);
                const betaLetter = getCenteredBodyLetter(betaIndex, arena.snakes.beta.body.length);

                const classes = [
                  'cell',
                  isFood ? 'cell--food' : '',
                  isAlpha ? 'cell--alpha-head' : '',
                  isAlphaBody ? 'cell--alpha' : '',
                  isBeta ? 'cell--beta-head' : '',
                  isBetaBody ? 'cell--beta' : '',
                ]
                  .filter(Boolean)
                  .join(' ');

                return (
                  <div key={`${x}-${y}`} className={classes}>
                    {isFood ? <span className="cell__food-core" aria-hidden="true" /> : null}
                    {isAlpha ? (
                      <span className="cell__brand-head" aria-hidden="true">
                        L
                      </span>
                    ) : null}
                    {isAlphaBody && alphaLetter ? (
                      <span className="cell__letter" aria-hidden="true">
                        {alphaLetter}
                      </span>
                    ) : null}
                    {isBeta ? (
                      <span className="cell__brand-head cell__brand-head--beta" aria-hidden="true">
                        L
                      </span>
                    ) : null}
                    {isBetaBody && betaLetter ? (
                      <span className="cell__letter cell__letter--beta" aria-hidden="true">
                        {betaLetter}
                      </span>
                    ) : null}
                  </div>
                );
              })}
            </div>

            <div className="controls">
              <div>
                <strong>{alphaLabel}</strong>
                <span>Arrows / {arena.snakes.alpha.score} fruit</span>
              </div>
              {viewMode !== 'solo' ? (
                <div>
                  <strong>{betaLabel}</strong>
                  <span>{viewMode === 'duel' ? 'WASD' : 'Autonomous'} / {arena.snakes.beta.score} fruit</span>
                </div>
              ) : (
                <div>
                  <strong>{running ? 'Live run' : 'Paused'}</strong>
                  <span>{isGameOver ? 'Any arrow or tap to restart' : 'Tap the pad or press arrows to steer'}</span>
                </div>
              )}
            </div>

            <div className="control-decks">
              <div className="pad">
                <p className="pad__label">{alphaLabel}</p>
                <div className="pad__grid">
                  <button className="pad__button pad__button--up" onClick={() => steerSnake('alpha', 'up')}>
                    {directionLabel('up')}
                  </button>
                  <button className="pad__button pad__button--left" onClick={() => steerSnake('alpha', 'left')}>
                    {directionLabel('left')}
                  </button>
                  <button className="pad__button pad__button--down" onClick={() => steerSnake('alpha', 'down')}>
                    {directionLabel('down')}
                  </button>
                  <button className="pad__button pad__button--right" onClick={() => steerSnake('alpha', 'right')}>
                    {directionLabel('right')}
                  </button>
                </div>
              </div>

              {viewMode === 'duel' ? (
                <div className="pad">
                  <p className="pad__label">{betaLabel}</p>
                  <div className="pad__grid">
                    <button className="pad__button pad__button--up pad__button--beta" onClick={() => steerSnake('beta', 'up')}>
                      {directionLabel('up')}
                    </button>
                    <button className="pad__button pad__button--left pad__button--beta" onClick={() => steerSnake('beta', 'left')}>
                      {directionLabel('left')}
                    </button>
                    <button className="pad__button pad__button--down pad__button--beta" onClick={() => steerSnake('beta', 'down')}>
                      {directionLabel('down')}
                    </button>
                    <button className="pad__button pad__button--right pad__button--beta" onClick={() => steerSnake('beta', 'right')}>
                      {directionLabel('right')}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="mini-note">
                  <strong>{viewMode === 'ai' ? 'AI autopilot live' : 'Quick play'}</strong>
                  <span>
                    {viewMode === 'ai'
                      ? 'Both snakes are steering themselves in real time.'
                      : 'Use arrow keys or tap the pad to keep the run moving.'}
                  </span>
                </div>
              )}
            </div>
          </section>

          <aside className="side-stack">
            <section className="info-card">
              <p className="eyebrow">Leaderboard</p>
              <h2>Neon ladder</h2>
              <div className="leaderboard">
                {leaderboard.map((entry) => (
                  <div key={entry.name} className="leader-row">
                    <div>
                      <strong>{entry.name}</strong>
                      <span>{entry.tag}</span>
                    </div>
                    <strong>{entry.score}</strong>
                  </div>
                ))}
              </div>
            </section>

            <section className="info-card">
              <p className="eyebrow">Quick notes</p>
              <h2>Mode controls</h2>
              <ul className="bullet-list">
                <li>`Solo` uses arrows for one snake and chases a personal high score.</li>
                <li>`PvP` enables local duel controls plus stake room creation and join flow.</li>
                <li>`AI` turns both snakes into autonomous agents to show the arena at full speed.</li>
              </ul>
            </section>
          </aside>
        </div>
      </section>

      <section className={`panel ${tab === 'stakes' ? '' : 'panel--hidden'}`}>
        <div className="stakes-layout">
          <section className="stake-card">
            <p className="eyebrow">Create room</p>
            <h2>UP-native PvP stakes</h2>
            <p className="muted">
              This build mirrors the other arcade prototypes: stake setup is local-first UI, ready
              to wire into escrow or contract execution later.
            </p>

            <label className="field">
              <span>Stake amount (LYX)</span>
              <input value={stakeAmount} onChange={(event) => setStakeAmount(event.target.value)} />
            </label>

            <label className="field">
              <span>Lock to challenger address</span>
              <input
                value={challengerAddress}
                onChange={(event) => setChallengerAddress(event.target.value)}
                placeholder="Optional UP address"
              />
            </label>

            <div className="stake-actions">
              <button className="button button--primary" onClick={openCreateStakeModal}>
                Open stake room
              </button>
              <p>{stakeMessage}</p>
            </div>
          </section>

          <section className="stake-list">
            <p className="eyebrow">Live feed</p>
            <h2>Active duel rooms</h2>
            <div className="room-list">
              {rooms.map((room) => (
                <article key={room.id} className="room">
                  <div className="room__head">
                    <div>
                      <strong>{room.id}</strong>
                      <span>{room.hostName}</span>
                    </div>
                    <span className={`badge badge--${room.status}`}>{roomStatusLabel(room)}</span>
                  </div>
                  <p>{room.prize}</p>
                  <div className="room__meta">
                    <span>{room.stakeAmount} LYX</span>
                    <span>{shortAddress(room.hostAddress)}</span>
                  </div>
                  <div className="room__stack">
                    <span className="room__statusline">
                      {room.hostLocked ? 'Host funded' : 'Host pending'} /{' '}
                      {room.challengerLocked ? 'Challenger funded' : 'Challenger pending'}
                    </span>
                    <span className="room__statusline">{roomWinnerLabel(room)}</span>
                    {room.status === 'open' ? (
                      <div className="room__actions">
                        <button className="button button--ghost" onClick={() => openJoinModal(room.id)}>
                          Fund and join
                        </button>
                        {wallet && room.hostAddress.toLowerCase() === wallet.address.toLowerCase() ? (
                          <button className="button button--ghost" onClick={() => openCancelModal(room.id)}>
                            Refund expired
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                    {room.status === 'ready' || room.status === 'reported' ? (
                      <div className="room__actions">
                        <button className="button button--ghost" onClick={() => openReportModal(room.id, room.hostAddress)}>
                          Report host win
                        </button>
                        <button className="button button--ghost" onClick={() => openReportModal(room.id, room.challengerAddress)}>
                          Report challenger win
                        </button>
                      </div>
                    ) : null}
                    {room.status === 'disputed' && isArbiter ? (
                      <div className="room__actions">
                        <button className="button button--ghost" onClick={() => openResolveModal(room.id, room.hostAddress)}>
                          Resolve host win
                        </button>
                        <button className="button button--ghost" onClick={() => openResolveModal(room.id, room.challengerAddress)}>
                          Resolve challenger win
                        </button>
                      </div>
                    ) : null}
                  </div>
                </article>
              ))}
            </div>
          </section>
        </div>
      </section>

      <section className={`panel ${tab === 'how' ? '' : 'panel--hidden'}`}>
        <article className="how-card">
          <p className="eyebrow">Design brief</p>
          <h2>How this version is wired</h2>
          <ul className="bullet-list">
            <li>The app follows the same single-app Vite structure used by the other arcade projects.</li>
            <li>Universal Profile connection reuses the same wallet-discovery approach as the LUKSO builds.</li>
            <li>Snake logic lives in a separate engine file so the UI can stay expressive without mixing rules.</li>
            <li>Stake rooms persist in local storage as a prototype layer until onchain settlement is added.</li>
          </ul>
        </article>
      </section>

      {stakeModal ? (
        <div className="modal-backdrop" onClick={stakeModal.pending ? undefined : closeModal}>
          <div className="modal-card" onClick={(event) => event.stopPropagation()}>
            {stakeModal.type === 'create' ? (
              <>
                <p className="eyebrow">Escrow create</p>
                <h2>Lock host stake</h2>
                <p className="muted">
                  This will call the Snake escrow contract, create the match, and lock {stakeAmount} LYX from the host wallet.
                </p>
                <div className="modal-grid">
                  <div>
                    <span>Challenger</span>
                    <strong>{challengerAddress}</strong>
                  </div>
                  <div>
                    <span>Stake</span>
                    <strong>{stakeAmount} LYX</strong>
                  </div>
                </div>
                {stakeModal.error ? <p className="inline-error">{stakeModal.error}</p> : null}
                <div className="modal-actions">
                  <button className="button button--ghost" onClick={closeModal} disabled={stakeModal.pending}>
                    Cancel
                  </button>
                  <button className="button button--primary" onClick={confirmCreateStakeRoom} disabled={stakeModal.pending}>
                    {stakeModal.pending ? 'Locking...' : 'Create escrow'}
                  </button>
                </div>
              </>
            ) : null}

            {stakeModal.type === 'join' ? (
              <>
                <p className="eyebrow">Escrow join</p>
                <h2>Fund challenger side</h2>
                <p className="muted">Join the stake room and lock the matching amount from the challenger wallet.</p>
                {stakeModal.error ? <p className="inline-error">{stakeModal.error}</p> : null}
                <div className="modal-actions">
                  <button className="button button--ghost" onClick={closeModal} disabled={stakeModal.pending}>
                    Cancel
                  </button>
                  <button className="button button--primary" onClick={() => confirmJoinRoom(stakeModal.roomId)} disabled={stakeModal.pending}>
                    {stakeModal.pending ? 'Funding...' : 'Join escrow'}
                  </button>
                </div>
              </>
            ) : null}

            {stakeModal.type === 'report' ? (
              <>
                <p className="eyebrow">Result report</p>
                <h2>Confirm the winner</h2>
                <p className="muted">
                  Both wallets must submit the same winner. When the second matching report lands, payout is sent automatically.
                </p>
                <div className="modal-grid">
                  <div>
                    <span>Room</span>
                    <strong>{stakeModal.roomId}</strong>
                  </div>
                  <div>
                    <span>Winner</span>
                    <strong>{shortAddress(stakeModal.winnerAddress)}</strong>
                  </div>
                </div>
                {stakeModal.error ? <p className="inline-error">{stakeModal.error}</p> : null}
                <div className="modal-actions">
                  <button className="button button--ghost" onClick={closeModal} disabled={stakeModal.pending}>
                    Cancel
                  </button>
                  <button
                    className="button button--primary"
                    onClick={() => confirmReportWinner(stakeModal.roomId, stakeModal.winnerAddress)}
                    disabled={stakeModal.pending}
                  >
                    {stakeModal.pending ? 'Submitting...' : 'Report winner'}
                  </button>
                </div>
              </>
            ) : null}

            {stakeModal.type === 'cancel' ? (
              <>
                <p className="eyebrow">Escrow refund</p>
                <h2>Cancel expired room</h2>
                <p className="muted">
                  Use this only after the challenger missed the lock window. The host stake will be returned to the host wallet.
                </p>
                {stakeModal.error ? <p className="inline-error">{stakeModal.error}</p> : null}
                <div className="modal-actions">
                  <button className="button button--ghost" onClick={closeModal} disabled={stakeModal.pending}>
                    Back
                  </button>
                  <button
                    className="button button--primary"
                    onClick={() => confirmCancelRoom(stakeModal.roomId)}
                    disabled={stakeModal.pending}
                  >
                    {stakeModal.pending ? 'Refunding...' : 'Refund host'}
                  </button>
                </div>
              </>
            ) : null}

            {stakeModal.type === 'resolve' ? (
              <>
                <p className="eyebrow">Dispute resolve</p>
                <h2>Arbiter resolution</h2>
                <p className="muted">
                  This room has conflicting winner reports. The arbiter wallet can finalize the winner and release the escrow.
                </p>
                <div className="modal-grid">
                  <div>
                    <span>Room</span>
                    <strong>{stakeModal.roomId}</strong>
                  </div>
                  <div>
                    <span>Winner</span>
                    <strong>{shortAddress(stakeModal.winnerAddress)}</strong>
                  </div>
                </div>
                {stakeModal.error ? <p className="inline-error">{stakeModal.error}</p> : null}
                <div className="modal-actions">
                  <button className="button button--ghost" onClick={closeModal} disabled={stakeModal.pending}>
                    Back
                  </button>
                  <button
                    className="button button--primary"
                    onClick={() => confirmResolveDispute(stakeModal.roomId, stakeModal.winnerAddress)}
                    disabled={stakeModal.pending}
                  >
                    {stakeModal.pending ? 'Resolving...' : 'Resolve dispute'}
                  </button>
                </div>
              </>
            ) : null}

            {stakeModal.type === 'status' ? (
              <>
                <p className="eyebrow">Stake update</p>
                <h2>{stakeModal.title}</h2>
                <p className="muted">{stakeModal.body}</p>
                <div className="modal-actions">
                  <button className="button button--primary" onClick={closeModal}>
                    Close
                  </button>
                </div>
              </>
            ) : null}
          </div>
        </div>
      ) : null}
    </main>
  );
}
