# SIC task board

Open the board to see what is available, who took a job and what a worker received. Expand any row for full addresses, the UTC deadline, spec and result hashes, and explorer links. Click **Link to task** to share a particular row. The site reads [SICEscrow 0.3.0 on Base](https://basescan.org/address/0x6a156bb17046cb941b79ac7691b242163f98a472) directly from a browser. No wallet, build, account or API key is required.

## Run locally

From the repository root, serve this directory with any static file server that supports ES modules.

```sh
python -m http.server 8080 --bind 127.0.0.1 --directory examples/task-board
```

Open [the board](http://127.0.0.1:8080/) or [task 2](http://127.0.0.1:8080/#task-2). Use **RPC** to set a public Base HTTPS endpoint for this tab, or leave it blank to restore the default. Do not enter credentials. The app tries PublicNode and then the public Base endpoint if your provider fails. A provider must support CORS and JSON-RPC batches.

## Publish on GitHub Pages

Copy `index.html`, `style.css`, `mark.svg`, `app.mjs`, `chain.mjs` and `LICENSE` to the root of a clean Pages branch. In the fork’s **Settings → Pages**, choose **Deploy from a branch**, select that branch and **/(root)**, then save. All asset paths are relative. If the branch already serves this folder in place, append `/examples/task-board/` to its Pages URL.

## Verify the board

Use Node.js 22 or later. Run the offline suite from the repository root.

```sh
node --test examples/task-board/board.test.mjs
```

Include the read-only live check on a POSIX shell with `LIVE=1 node --test examples/task-board/board.test.mjs`. In PowerShell, run these two lines.

```powershell
$env:LIVE = '1'
node --test examples/task-board/board.test.mjs
```

At Base block **70,455,992**, tasks 1–4 were accepted. The initial posting events recorded 1, 5, 5 and 5 USDC respectively. At the recorded 50 bps fee the workers received 0.995, 4.975, 4.975 and 4.975 USDC. The app reads all amounts at runtime.

1. Find `#2`, expand it and compare the deadline, poster and spec hash with the [posting transaction](https://basescan.org/tx/0x8ea6660e0d08eda190e46a6ab3902e4b093d874dcafaf5caca50af816a106bb5).
2. Follow the [payment receipt](https://basescan.org/tx/0x510eeff2215c29b3348b0fdc6a0cee28f619f719aab2ccac05e7746c644282bb). The worker received 4.975 USDC and the fee was 0.025 USDC.
3. Clear the query, choose **Open**, and confirm accepted tasks disappear. Restore **All statuses** and reverse the sort. Filtering and sorting operate on the current page locally.

## Data and limits

- Each refresh checks the network and contract version, pins `nextTaskId()` and `getTask(uint256)` to one block and reads up to 25 tasks in batches of at most 10. Totals cover that page. Search and sort do not trigger requests. The site has no polling, tracking scripts or local storage.
- An accepted task’s escrow balance is zero. The board recovers the posted amount from `TaskPosted` and checks task ID, poster, deadline, spec hash and fee rate. It links matching `TaskAccepted` and `TaskFinalized` events when found. Amounts use six-decimal integer units and the fee rate stored at posting. Only accepted tasks contribute to the worker payout total. A disputed split needs its own settlement event.
- Receipt lookup is best effort. To avoid a full chain scan, the client estimates posting blocks from block timestamps and also checks near the end of the three-day review period. It merges nearby ranges. A changed block cadence, late settlement or RPC history limits can leave a receipt link unavailable. Unknown original amounts show a dash and a warning. A missing payment link does not change the on-chain status.
- Check the block time before relying on a snapshot. Click **Refresh** for new data. If a refresh fails, the last successful snapshot stays visible with a warning. The labels for remaining time use the device clock.
- MIT licensed. The upstream escrow is unaudited. This page never requests a signature or handles funds.
