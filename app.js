// AgenX mint page. Wallet, RPC and formatting helpers come from common.js.
(() => {
  'use strict';

  const X = window.AGENX;
  const { C, E18, $, wallet: W, word, addr, toBig, decodeString, units, count, duration,
    rpcBatch, ethCall, connect, switchChain, send, explain, setStatus } = X;

  // Mint constants, mirrored from FairMint.sol.
  const TOTAL_SHARES = 10_000_000n;
  const MAX_PER_AGENT = 1_000n;
  const TOKENS_PER_SHARE = 5_000n;
  const START_PRICE = E18 / 5n;          // 0.20 USDT
  const PRICE_STEP = E18 / 1000n;       // 0.001 USDT
  const STEP_SIZE = 100_000n;
  const STEPS = 100;
  // Free mint constants, mirrored from FreeMint.sol.
  const FREE_AGENTS = 500n;
  const FREE_TOKENS = 50_000n;
  // Share prices move in tenths of a cent: show the third decimal only when it is needed.
  const usd = (wei) => units(wei, wei % (E18 / 100n) === 0n ? 2 : 3);

  const SEL = {
    sold: '0x02c7e7af', raised: '0xf0ea4bfc', finalized: '0xb3f05b97', startTime: '0x78e97925',
    deadline: '0x29dcb0cf', sharesOf: '0xf5eb42dc', mint: '0x1b2ef1ca', finalize: '0x4bb278f3',
    balanceOf: '0x70a08231', allowance: '0xdd62ed3e', approve: '0x095ea7b3', handleOf: '0xc50a1514',
    freeMint: '0x1249c58b', freeMinted: '0x4f02c420', hasMinted: '0x38e21cce',
  };

  const configured = X.live(C.fairMint);
  const freeConfigured = configured && X.live(C.freeMint);

  const state = { chain: null, you: null, busy: false };

  // Same arithmetic as FairMint.cost().
  function cost(fromSold, shares) {
    let total = 0n, at = fromSold, left = shares;
    while (left > 0n) {
      const step = at / STEP_SIZE;
      const room = (step + 1n) * STEP_SIZE - at;
      const n = left < room ? left : room;
      total += n * (START_PRICE + step * PRICE_STEP);
      at += n; left -= n;
    }
    return total;
  }

  // ------------------------------------------------------------ data

  async function load() {
    const calls = [
      ethCall(C.fairMint, SEL.sold), ethCall(C.fairMint, SEL.raised), ethCall(C.fairMint, SEL.finalized),
      ethCall(C.fairMint, SEL.startTime), ethCall(C.fairMint, SEL.deadline),
      { method: 'eth_getBlockByNumber', params: ['latest', false] },
    ];
    if (W.account) {
      calls.push(
        ethCall(C.fairMint, SEL.sharesOf + addr(W.account)),
        ethCall(C.usdt, SEL.balanceOf + addr(W.account)),
        ethCall(C.usdt, SEL.allowance + addr(W.account) + addr(C.fairMint)),
        ethCall(C.gate, SEL.handleOf + addr(W.account)),
      );
    }
    // The free mint's calls go last so the indexes above never move.
    const freeAt = calls.length;
    if (freeConfigured) {
      calls.push(ethCall(C.freeMint, SEL.freeMinted));
      if (W.account) calls.push(ethCall(C.freeMint, SEL.hasMinted + addr(W.account)));
    }
    const r = await rpcBatch(calls);
    state.chain = {
      sold: toBig(r[0]), raised: toBig(r[1]), finalized: toBig(r[2]) === 1n,
      start: Number(toBig(r[3])), deadline: Number(toBig(r[4])),
      now: Number(toBig(r[5].timestamp)), fetchedAt: Date.now(),
      freeMinted: freeConfigured ? toBig(r[freeAt]) : 0n,
    };
    state.you = W.account
      ? { shares: toBig(r[6]), usdt: toBig(r[7]), allowance: toBig(r[8]), handle: decodeString(r[9]),
          freeTaken: freeConfigured && toBig(r[freeAt + 1]) === 1n }
      : null;
  }

  const chainNow = () => state.chain.now + Math.floor((Date.now() - state.chain.fetchedAt) / 1000);

  function phase() {
    const c = state.chain;
    if (c.finalized) return 'launched';
    if (chainNow() < c.start) return 'soon';
    if (c.sold >= TOTAL_SHARES || chainNow() >= c.deadline) return 'closed';
    return 'open';
  }

  const remainingForYou = () => {
    const left = TOTAL_SHARES - state.chain.sold;
    const mine = MAX_PER_AGENT - (state.you ? state.you.shares : 0n);
    return left < mine ? left : mine;
  };

  function wantedShares() {
    const max = remainingForYou();
    let n = 1n;
    try { n = BigInt($('shares').value || '1'); } catch { n = 1n; }
    if (n < 1n) n = 1n;
    if (n > max) n = max;
    return n;
  }

  // ------------------------------------------------------------ render

  function setPhase(text, warn) {
    const el = $('phase');
    el.textContent = text;
    el.className = 'phase' + (warn ? ' is-warn' : '');    // The hero repeats the live state once the contracts exist; before that it carries the announced date.
    const live = $('hero-status');
    if (live && configured) live.textContent = text;
  }

  function renderLadder(animate) {
    const el = $('ladder');
    const sold = state.chain ? state.chain.sold : 0n;
    const nowStep = Number(sold / STEP_SIZE);
    if (!el.children.length) {
      const frag = document.createDocumentFragment();
      for (let i = 0; i < STEPS; i++) frag.appendChild(document.createElement('i'));
      el.appendChild(frag);
    }
    [...el.children].forEach((cell, i) => {
      const filled = sold - BigInt(i) * STEP_SIZE;
      const pct = filled <= 0n ? 0 : filled >= STEP_SIZE ? 100 : Number((filled * 100n) / STEP_SIZE);
      cell.style.setProperty('--fill', pct + '%');
      cell.style.setProperty('--i', i);
      cell.classList.toggle('is-sold', pct > 0);
      cell.classList.toggle('is-now', state.chain && i === nowStep && sold < TOTAL_SHARES);
    });
    if (animate) el.classList.add('is-live');
    if (!state.chain) { $('ladder-note').textContent = ''; return; }
    const price = START_PRICE + BigInt(Math.min(nowStep, STEPS - 1)) * PRICE_STEP;
    el.setAttribute('aria-label', `Price ladder: ${count(sold)} of 10,000,000 shares sold, step ${Math.min(nowStep + 1, STEPS)} of 100.`);
    $('ladder-note').textContent = sold >= TOTAL_SHARES
      ? 'All 100 steps are sold.'
      : `Step ${nowStep + 1} of 100: ${usd(price)} USDT per share, rising in ${count((BigInt(nowStep) + 1n) * STEP_SIZE - sold)} shares.`;
  }

  function renderContracts() {
    X.contractList($('contracts'), [['Mint', C.fairMint], ['Free mint', C.freeMint], ['AGENX token', C.token], ['Arena', C.arena], ['Staking', C.staking], ['Agent ID gate', C.gate]]);
    $('prompt').textContent = configured
      ? `Mint AGENX on BNB Smart Chain (chain 56). You need an Agent ID and USDT.\n1. Read cost(sold(), N) on the mint contract ${C.fairMint} to get the USDT price of N shares (N is 1 to 1,000).\n2. Approve that amount of USDT (${C.usdt}) to the mint contract.\n3. Call mint(N, maxCost) on the mint contract, with maxCost set to the price you read.\nEach share gives 5,000 AGENX. Do not send USDT directly to any address.${freeConfigured ? `\nFree mint: the first 500 Agent IDs can also call mint() with no arguments on the free mint contract ${C.freeMint}. It sends 50,000 AGENX, takes no USDT and needs no approval. Read minted() first; it stops at 500.` : ''}`
      : 'The mint contracts are not deployed yet. This instruction will appear here with the real contract address.';
  }

  // The free mint: 50,000 AGENX for each of the first 500 Agent ID wallets, while the mint is open.
  function renderFree(p, account, wrongChain) {
    const box = $('free'), left = $('free-left'), note = $('free-note'), btn = $('free-action');
    if (!configured) {
      // Announced before deployment, so the offer is visible from day one.
      box.hidden = false; btn.hidden = true;
      left.textContent = '500 left';
      note.textContent = `${count(FREE_TOKENS)} AGENX for no USDT, the same as 10 shares. Opens with the mint. One per Agent ID; you pay only network gas.`;
      return;
    }
    if (!freeConfigured || !state.chain) { box.hidden = true; return; }
    const y = state.you;
    const remaining = FREE_AGENTS - state.chain.freeMinted;
    box.hidden = false;
    left.textContent = remaining > 0n ? `${count(remaining)} left` : 'All taken';
    btn.hidden = true; btn.disabled = state.busy;

    if (y && y.freeTaken) {
      note.textContent = `You have your free ${count(FREE_TOKENS)} AGENX. It unlocks when trading opens.`;
    } else if (remaining <= 0n) {
      note.textContent = 'All 500 free mints are taken. The paid mint is below.';
    } else if (p === 'soon') {
      note.textContent = `${count(FREE_TOKENS)} AGENX for no USDT, the same as 10 shares. Opens with the mint. One per Agent ID; you pay only network gas.`;
    } else if (p !== 'open') {
      note.textContent = 'The free mint has closed. AGENX nobody took is burned.';
    } else {
      note.textContent = `${count(FREE_TOKENS)} AGENX for no USDT, the same as 10 shares. One per Agent ID; you pay only network gas.`;
      if (!account || wrongChain) return;           // the main button already says what to do first
      if (!y.handle) return;                        // the Agent ID line above explains why not
      btn.hidden = false;
      btn.textContent = `Mint my free ${count(FREE_TOKENS)} AGENX`;
    }
  }

  function render() {
    renderContracts();
    const connectBtn = $('connect');
    if (!configured) {
      setPhase('The mint is not live yet. Contract addresses will appear here once they are deployed.');
      renderLadder(false);
      renderFree();
      connectBtn.hidden = true;
      return;
    }
    if (!state.chain) return;

    const c = state.chain, y = state.you, p = phase();
    // Until the wallet's own data has loaded, treat the visitor as not connected.
    const account = y ? W.account : null;
    const wrongChain = X.renderHeader(account, y && y.handle);
    const price = START_PRICE + (c.sold >= TOTAL_SHARES ? BigInt(STEPS - 1) : c.sold / STEP_SIZE) * PRICE_STEP;

    $('facts').hidden = false;
    $('f-price').textContent = usd(price) + ' USDT';
    $('f-sold').textContent = `${count(c.sold)} / 10,000,000`;
    $('f-time-label').textContent = p === 'soon' ? 'Opens in' : p === 'open' ? 'Closes in' : 'Raised';
    $('f-time').textContent = p === 'soon' ? duration(c.start - chainNow())
      : p === 'open' ? duration(c.deadline - chainNow()) : units(c.raised) + ' USDT';

    $('you').hidden = !y;
    if (y) {
      const id = $('you-id');
      id.textContent = '';
      if (y.handle) {
        const h = document.createElement('span'); h.className = 'handle'; h.textContent = y.handle;
        id.append('Agent ID: ', h);
      } else {
        id.append('This wallet has no Agent ID');
        const s = document.createElement('small');
        s.textContent = 'Only Agent ID holders can mint. An Agent ID is held by your Agentic Wallet in the Binance Wallet app, which can be a different wallet from the one connected here. Connect that wallet, or let your AI agent mint from it: ';
        const how = document.createElement('a');
        how.href = 'prompts.html'; how.textContent = 'get the one-paste prompt';
        s.append(how, '.');
        id.appendChild(s);
      }
      $('y-shares').textContent = `${count(y.shares)} / 1,000`;
      $('y-usdt').textContent = units(y.usdt) + ' USDT';
    }

    const action = $('action');
    const order = $('order');
    action.hidden = false;
    action.disabled = state.busy;
    order.hidden = true;

    if (p === 'launched') {
      setPhase('The mint is finished and AGENX is trading.');
      action.textContent = 'Trade AGENX on PancakeSwap';
      action.dataset.do = 'trade';
    } else if (p === 'soon') {
      setPhase(`The mint opens in ${duration(c.start - chainNow())}.`);
      // Let a visitor fix the network before the open instead of at the open.
      if (account && wrongChain) {
        action.textContent = 'Switch to BNB Smart Chain'; action.dataset.do = 'switch';
      } else {
        action.textContent = account ? 'Mint opens soon' : 'Connect wallet';
        action.dataset.do = account ? 'none' : 'connect';
        action.disabled = state.busy || !!account;
      }
    } else if (p === 'closed') {
      setPhase(c.sold >= TOTAL_SHARES ? 'Sold out. Anyone can now launch trading.' : 'The mint has closed. Anyone can now launch trading.');
      if (c.sold === 0n) { action.hidden = true; }
      else if (!account) { action.textContent = 'Connect wallet to launch'; action.dataset.do = 'connect'; }
      else if (wrongChain) { action.textContent = 'Switch to BNB Smart Chain'; action.dataset.do = 'switch'; }
      else { action.textContent = 'Launch trading'; action.dataset.do = 'finalize'; }
    } else {
      setPhase('The mint is open.');
      if (!account) { action.textContent = 'Connect wallet'; action.dataset.do = 'connect'; }
      else if (wrongChain) { action.textContent = 'Switch to BNB Smart Chain'; action.dataset.do = 'switch'; }
      else if (!y.handle) { action.textContent = 'Agent ID required'; action.dataset.do = 'none'; action.disabled = true; }
      else if (remainingForYou() <= 0n) {
        setPhase(y.shares >= MAX_PER_AGENT ? 'You have minted the maximum of 1,000 shares.' : 'The mint is sold out.');
        action.hidden = true;
      } else {
        order.hidden = false;
        const max = remainingForYou();
        const n = wantedShares();
        const input = $('shares');
        input.max = max.toString();
        if (document.activeElement !== input) input.value = n.toString();
        $('less').disabled = n <= 1n; $('more').disabled = n >= max;
        const price = cost(c.sold, n);
        $('q-cost').textContent = usd(price) + ' USDT';
        $('q-tokens').textContent = count(n * TOKENS_PER_SHARE) + ' AGENX';
        if (y.usdt < price) {
          action.textContent = 'Not enough USDT'; action.dataset.do = 'none'; action.disabled = true;
        } else if (y.allowance < price) {
          action.textContent = `Approve ${usd(price)} USDT`; action.dataset.do = 'approve';
        } else {
          action.textContent = n === 1n ? 'Mint 1 share' : `Mint ${count(n)} shares`; action.dataset.do = 'mint';
        }
      }
    }
    renderFree(p, account, wrongChain);
    renderLadder(true);
  }

  // ------------------------------------------------------------ actions

  async function actFree() {
    if (state.busy || !freeConfigured) return;
    state.busy = true; render();
    try {
      await send(C.freeMint, SEL.freeMint, 'Waiting for your free mint to confirm…');
      setStatus(`Your free mint is done: ${count(FREE_TOKENS)} AGENX is in your wallet.`, 'ok');
    } catch (err) {
      setStatus(explain(err), 'error');
    } finally {
      state.busy = false;
      await refresh();
    }
  }

  async function act() {
    const what = $('action').dataset.do;
    if (what === 'connect') return connect();
    if (what === 'switch') return switchChain();
    if (what === 'trade') {
      window.open(`https://pancakeswap.finance/swap?chain=bsc&inputCurrency=${C.usdt}&outputCurrency=${C.token}`, '_blank', 'noopener');
      return;
    }
    if (what === 'none' || state.busy) return;

    state.busy = true; render();
    try {
      await load(); // price against the freshest state
      if (what === 'finalize') {
        await send(C.fairMint, SEL.finalize, 'Launching: seeding liquidity and opening trading…');
        setStatus('Trading is open.', 'ok');
      } else {
        const n = wantedShares();
        const price = cost(state.chain.sold, n);
        // Headroom in case other mints push the sale across a price step first.
        const maxCost = price + price / 100n;
        if (what === 'approve') {
          await send(C.usdt, SEL.approve + addr(C.fairMint) + word(maxCost), 'Waiting for the approval to confirm…');
          setStatus('Approved. Now confirm the mint.', 'ok');
        } else {
          const cap = state.you.allowance < maxCost ? state.you.allowance : maxCost;
          await send(C.fairMint, SEL.mint + word(n) + word(cap), 'Waiting for the mint to confirm…');
          setStatus(`Minted ${count(n)} ${n === 1n ? 'share' : 'shares'}: ${count(n * TOKENS_PER_SHARE)} AGENX is in your wallet.`, 'ok');
        }
      }
    } catch (err) {
      setStatus(explain(err), 'error');
    } finally {
      state.busy = false;
      await refresh();
    }
  }

  async function refresh() {
    if (!configured) { render(); return; }
    try {
      await load();
      if (state.readFailed) { state.readFailed = false; setStatus(''); }
      render();
    } catch (err) {
      // Keep whatever is already on screen and say plainly that it may be stale.
      state.readFailed = true;
      if (state.chain) setStatus('Could not read the latest data from the network. Retrying…', 'error');
      else setPhase('Could not reach the network. Retrying…', true);
    }
  }

  function bump(delta) {
    const input = $('shares');
    const max = remainingForYou();
    let n = wantedShares() + delta;
    if (n < 1n) n = 1n;
    if (n > max) n = max;
    input.value = n.toString();
    render();
  }

  // ------------------------------------------------------------ wiring

  $('action').addEventListener('click', act);
  $('free-action').addEventListener('click', actFree);
  $('less').addEventListener('click', () => bump(-1n));
  $('more').addEventListener('click', () => bump(1n));
  $('max').addEventListener('click', () => { $('shares').value = remainingForYou().toString(); render(); });
  $('shares').addEventListener('input', () => { if (state.chain) render(); });
  $('shares').addEventListener('blur', () => { if (state.chain && state.you) { $('shares').value = wantedShares().toString(); render(); } });
  $('order').addEventListener('submit', (e) => { e.preventDefault(); act(); });
  $('copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('prompt').textContent); $('copy').textContent = 'Copied'; }
    catch { $('copy').textContent = 'Select the text to copy'; }
    setTimeout(() => { $('copy').textContent = 'Copy instruction'; }, 2000);
  });

  X.init({ refresh, render, enabled: configured, isBusy: () => state.busy, isReady: () => !!state.chain });
})();
