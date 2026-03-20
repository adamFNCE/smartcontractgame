// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

contract SnakeStakeEscrow {
  uint16 public constant BPS_DENOMINATOR = 10_000;

  enum MatchStatus {
    None,
    Open,
    Ready,
    Reported,
    Disputed,
    Settled,
    Cancelled
  }

  struct Match {
    address host;
    address challenger;
    uint256 stakeAmount;
    uint64 lockDeadline;
    uint64 resultDeadline;
    MatchStatus status;
    address winner;
    bool hostLocked;
    bool challengerLocked;
    address hostVote;
    address challengerVote;
  }

  mapping(bytes32 => Match) public matches;
  mapping(address => uint256) public pendingWithdrawals;

  address public immutable arbiter;
  address public immutable feeRecipient;
  uint16 public immutable protocolFeeBps;
  uint64 public immutable lockWindowSeconds;
  uint64 public immutable resultWindowSeconds;

  uint256 private _reentrancyLock;

  error Reentrancy();
  error InvalidState();
  error InvalidPlayer();
  error InvalidAmount();
  error DeadlinePassed();
  error DeadlineNotPassed();
  error TransferFailed();
  error OnlyArbiter();
  error AlreadyReported();
  error NoPendingWithdrawal();

  event MatchCreated(
    bytes32 indexed matchId,
    address indexed host,
    address indexed challenger,
    uint256 stakeAmount,
    uint64 lockDeadline
  );
  event MatchJoined(bytes32 indexed matchId, address indexed challenger);
  event WinnerReported(bytes32 indexed matchId, address indexed reporter, address indexed winner);
  event MatchDisputed(bytes32 indexed matchId, address indexed hostVote, address indexed challengerVote);
  event MatchSettled(bytes32 indexed matchId, address indexed winner, uint256 payout, uint256 fee);
  event MatchCancelled(bytes32 indexed matchId);
  event RefundIssued(bytes32 indexed matchId, address indexed player, uint256 amount);
  event WithdrawalClaimed(address indexed recipient, uint256 amount);

  modifier nonReentrant() {
    if (_reentrancyLock == 1) revert Reentrancy();
    _reentrancyLock = 1;
    _;
    _reentrancyLock = 0;
  }

  constructor(
    address _arbiter,
    address _feeRecipient,
    uint16 _protocolFeeBps,
    uint64 _lockWindowSeconds,
    uint64 _resultWindowSeconds
  ) {
    if (
      _arbiter == address(0) ||
      _feeRecipient == address(0) ||
      _protocolFeeBps > BPS_DENOMINATOR ||
      _lockWindowSeconds == 0 ||
      _resultWindowSeconds == 0
    ) revert InvalidState();

    arbiter = _arbiter;
    feeRecipient = _feeRecipient;
    protocolFeeBps = _protocolFeeBps;
    lockWindowSeconds = _lockWindowSeconds;
    resultWindowSeconds = _resultWindowSeconds;
  }

  function createMatch(bytes32 matchId, address challenger) external payable nonReentrant {
    if (challenger == address(0) || challenger == msg.sender) revert InvalidPlayer();
    if (msg.value == 0) revert InvalidAmount();

    Match storage m = matches[matchId];
    if (m.host != address(0)) revert InvalidState();

    matches[matchId] = Match({
      host: msg.sender,
      challenger: challenger,
      stakeAmount: msg.value,
      lockDeadline: uint64(block.timestamp) + lockWindowSeconds,
      resultDeadline: 0,
      status: MatchStatus.Open,
      winner: address(0),
      hostLocked: true,
      challengerLocked: false,
      hostVote: address(0),
      challengerVote: address(0)
    });

    emit MatchCreated(matchId, msg.sender, challenger, msg.value, uint64(block.timestamp) + lockWindowSeconds);
  }

  function joinMatch(bytes32 matchId) external payable nonReentrant {
    Match storage m = matches[matchId];
    if (m.status != MatchStatus.Open) revert InvalidState();
    if (block.timestamp > m.lockDeadline) revert DeadlinePassed();
    if (msg.sender != m.challenger) revert InvalidPlayer();
    if (m.challengerLocked) revert InvalidState();
    if (msg.value != m.stakeAmount) revert InvalidAmount();

    m.challengerLocked = true;
    m.status = MatchStatus.Ready;
    m.resultDeadline = uint64(block.timestamp) + resultWindowSeconds;

    emit MatchJoined(matchId, msg.sender);
  }

  function reportWinner(bytes32 matchId, address winner) external nonReentrant {
    Match storage m = matches[matchId];
    if (m.status != MatchStatus.Ready && m.status != MatchStatus.Reported) revert InvalidState();
    if (block.timestamp > m.resultDeadline) revert DeadlinePassed();
    if (winner != m.host && winner != m.challenger) revert InvalidPlayer();

    if (msg.sender == m.host) {
      if (m.hostVote != address(0)) revert AlreadyReported();
      m.hostVote = winner;
    } else if (msg.sender == m.challenger) {
      if (m.challengerVote != address(0)) revert AlreadyReported();
      m.challengerVote = winner;
    } else {
      revert InvalidPlayer();
    }

    emit WinnerReported(matchId, msg.sender, winner);

    if (m.hostVote != address(0) && m.hostVote == m.challengerVote) {
      _settle(matchId, m, winner);
    } else if (m.hostVote != address(0) && m.challengerVote != address(0) && m.hostVote != m.challengerVote) {
      m.status = MatchStatus.Disputed;
      emit MatchDisputed(matchId, m.hostVote, m.challengerVote);
    } else {
      m.status = MatchStatus.Reported;
    }
  }

  function resolveDispute(bytes32 matchId, address winner) external nonReentrant {
    if (msg.sender != arbiter) revert OnlyArbiter();

    Match storage m = matches[matchId];
    if (m.status != MatchStatus.Disputed) revert InvalidState();
    if (winner != m.host && winner != m.challenger) revert InvalidPlayer();

    _settle(matchId, m, winner);
  }

  function cancelExpired(bytes32 matchId) external nonReentrant {
    Match storage m = matches[matchId];
    if (m.status != MatchStatus.Open) revert InvalidState();
    if (block.timestamp <= m.lockDeadline) revert DeadlineNotPassed();
    if (msg.sender != m.host && msg.sender != m.challenger) revert InvalidPlayer();

    m.status = MatchStatus.Cancelled;
    m.hostLocked = false;
    m.resultDeadline = 0;

    _queuePayout(m.host, m.stakeAmount);
    emit RefundIssued(matchId, m.host, m.stakeAmount);
    emit MatchCancelled(matchId);
  }

  function refundTimedOut(bytes32 matchId) external nonReentrant {
    Match storage m = matches[matchId];
    if (
      m.status != MatchStatus.Ready &&
      m.status != MatchStatus.Reported &&
      m.status != MatchStatus.Disputed
    ) revert InvalidState();
    if (block.timestamp <= m.resultDeadline) revert DeadlineNotPassed();
    if (msg.sender != m.host && msg.sender != m.challenger && msg.sender != arbiter) revert InvalidPlayer();

    m.status = MatchStatus.Cancelled;
    m.hostLocked = false;
    m.challengerLocked = false;

    _queuePayout(m.host, m.stakeAmount);
    _queuePayout(m.challenger, m.stakeAmount);
    emit RefundIssued(matchId, m.host, m.stakeAmount);
    emit RefundIssued(matchId, m.challenger, m.stakeAmount);
    emit MatchCancelled(matchId);
  }

  function claimWithdrawal() external nonReentrant {
    uint256 amount = pendingWithdrawals[msg.sender];
    if (amount == 0) revert NoPendingWithdrawal();

    pendingWithdrawals[msg.sender] = 0;
    _safeTransferNative(msg.sender, amount);
    emit WithdrawalClaimed(msg.sender, amount);
  }

  function _settle(bytes32 matchId, Match storage m, address winner) private {
    m.status = MatchStatus.Settled;
    m.winner = winner;
    m.hostLocked = false;
    m.challengerLocked = false;

    uint256 pot = m.stakeAmount * 2;
    uint256 fee = (pot * protocolFeeBps) / BPS_DENOMINATOR;
    uint256 payout = pot - fee;

    if (fee > 0) {
      _queuePayout(feeRecipient, fee);
    }
    _queuePayout(winner, payout);

    emit MatchSettled(matchId, winner, payout, fee);
  }

  function _queuePayout(address recipient, uint256 amount) private {
    pendingWithdrawals[recipient] += amount;
    _attemptPayout(recipient, amount);
  }

  function _attemptPayout(address recipient, uint256 amount) private {
    (bool ok, ) = recipient.call{ value: amount }("");
    if (ok) {
      pendingWithdrawals[recipient] -= amount;
      emit WithdrawalClaimed(recipient, amount);
    }
  }

  function _safeTransferNative(address to, uint256 amount) private {
    (bool ok, ) = to.call{ value: amount }('');
    if (!ok) revert TransferFailed();
  }
}
