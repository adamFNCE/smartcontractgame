# Snake LUKSO Arcade

## App

1. Copy [.env.example](/Users/adamerbs/Documents/Snake/.env.example) to `.env`.
2. Set `VITE_SNAKE_ESCROW_ADDRESS` to the deployed `SnakeStakeEscrow` contract address.
3. Set `VITE_SNAKE_ESCROW_ARBITER_ADDRESS` to the wallet allowed to resolve disputed match reports.
4. Run `npm run dev`.

## Escrow Contract

1. Copy [contracts/.env.example](/Users/adamerbs/Documents/Snake/contracts/.env.example) to `contracts/.env`.
2. Fill in `LUKSO_RPC_URL` and `PRIVATE_KEY`.
3. Install dependencies in [contracts/package.json](/Users/adamerbs/Documents/Snake/contracts/package.json) with `npm install`.
4. Test with `npm test` from `/Users/adamerbs/Documents/Snake/contracts`.
5. Deploy with `npm run deploy:lukso`.

## Stake Flow

- Host creates room and funds the escrow.
- Challenger joins and funds the matching stake.
- Both players report the same winner.
- Contract pays the winner automatically and sends the protocol fee to the fee recipient.
- If players report different winners, the match moves to `Disputed` and the arbiter resolves it.
- If the challenger never joins before expiry, the host can reclaim the stake.

## Safety Hardening

- Result reports are one-shot per wallet to avoid vote flipping.
- If settlement or arbitration stalls, either side can recover funds after the result window expires.
- Payouts use queued withdrawals as a fallback, so funds are not permanently stuck if a transfer fails.
