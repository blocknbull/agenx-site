// AgenX Season 2 mint page. Wallet, RPC and formatting helpers come from common.js.
(() => {
  'use strict';

  const X = window.AGENX;
  const { C, ZERO, E18, $, wallet: W, word, addr, toBig, decodeString, isAddress, same, short, units, count,
    duration, rpcBatch, ethCall, connect, switchChain, send, explain, setStatus } = X;

  // Sale terms, mirrored from script/DeploySeason2.s.sol. The contract holds the same values and cannot change them.
  const TOTAL_SHARES = 20_000n;
  const FREE_SHARES = 0n;
  const MAX_PER_AGENT = 1_000n;
  const TOKENS_PER_SHARE = 100_000n;
  const PRICE = E18 / 5n;               // 0.20 USDT
  const ROUNDS = 4;                     // weekly rounds
  const OPENS = '16 December, 16:00 UTC';

  const SEL = {
    sold: '0x02c7e7af', raised: '0xf0ea4bfc', startTime: '0x78e97925', deadline: '0x29dcb0cf',
    freeClaimed: '0x1b47ec3a', tokensNeeded: '0x61def694', tokensOut: '0xf6397d1d',
    currentRound: '0x8a19c8bc', closed: '0x597e1fb5', unsettledShares: '0xd8bf070b',
    roundInfo: '0x427f0b00', roundOver: '0x78cc639d', claimable: '0x402914f5',
    sharesOf: '0xf5eb42dc', tookFree: '0x3720d06f', referralOf: '0xde6c736d',
    mint: '0x94bf804d', mintFree: '0x8ab53447', settleRound: '0xd2b48cd3', recover: '0xce746024', claim: '0x4e71d92d',
    balanceOf: '0x70a08231', allowance: '0xdd62ed3e', approve: '0x095ea7b3', handleOf: '0xc50a1514',
  };

  const S2 = C.season2;
  const configured = X.live(S2);

  // The referrer comes from ?ref=0x… and is kept for the visit, so it survives a reload or a wallet redirect.
  let ref = new URLSearchParams(location.search).get('ref');
  try {
    if (isAddress(ref)) sessionStorage.setItem('agenx-s2-ref', ref);
    else ref = sessionStorage.getItem('agenx-s2-ref');
  } catch { /* storage blocked: the link still works for this page load */ }
  if (!isAddress(ref)) ref = null;

  const state = { chain: null, you: null, busy: false, refHandle: null };

  // ------------------------------------------------------------ data

  async function load() {
    const calls = [
      ethCall(S2, SEL.sold), ethCall(S2, SEL.raised), ethCall(S2, SEL.startTime), ethCall(S2, SEL.deadline),
      ethCall(S2, SEL.freeClaimed), ethCall(S2, SEL.tokensNeeded), ethCall(S2, SEL.tokensOut),
      ethCall(C.token, SEL.balanceOf + addr(S2)),
      { method: 'eth_getBlockByNumber', params: ['latest', false] },
      ethCall(C.gate, SEL.handleOf + addr(ref || ZERO)),
      ethCall(S2, SEL.currentRound), ethCall(S2, SEL.closed), ethCall(S2, SEL.unsettledShares),
    ];
    const roundsAt = calls.length;
    for (let r = 0; r < ROUNDS; r++) calls.push(ethCall(S2, SEL.roundInfo + word(r)), ethCall(S2, SEL.roundOver + word(r)));
    const youAt = calls.length;
    if (W.account) {
      calls.push(
        ethCall(S2, SEL.sharesOf + addr(W.account)), ethCall(S2, SEL.tookFree + addr(W.account)),
        ethCall(S2, SEL.referralOf + addr(W.account)), ethCall(S2, SEL.claimable + addr(W.account)),
        ethCall(C.usdt, SEL.balanceOf + addr(W.account)),
        ethCall(C.usdt, SEL.allowance + addr(W.account) + addr(S2)),
        ethCall(C.gate, SEL.handleOf + addr(W.account)),
      );
    }
    const r = await rpcBatch(calls);
    const rounds = [];
    for (let i = 0; i < ROUNDS; i++) {
      const info = X.words(r[roundsAt + 2 * i]);      // sold, raised, paidOut, settled
      rounds.push({ sold: toBig('0x' + info[0]), settled: toBig('0x' + info[3]) === 1n, over: toBig(r[roundsAt + 2 * i + 1]) === 1n });
    }
    state.chain = {
      sold: toBig(r[0]), raised: toBig(r[1]), start: Number(toBig(r[2])), deadline: Number(toBig(r[3])),
      freeClaimed: toBig(r[4]), funded: toBig(r[7]) + toBig(r[6]) >= toBig(r[5]),
      now: Number(toBig(r[8].timestamp)), fetchedAt: Date.now(),
      round: Number(toBig(r[10])), closed: toBig(r[11]) === 1n, unsettled: toBig(r[12]), rounds,
    };
    state.refHandle = ref ? decodeString(r[9]) : null;
    state.you = W.account
      ? { shares: toBig(r[youAt]), tookFree: toBig(r[youAt + 1]) === 1n, referral: toBig(r[youAt + 2]),
          claimable: toBig(r[youAt + 3]), usdt: toBig(r[youAt + 4]), allowance: toBig(r[youAt + 5]),
          handle: decodeString(r[youAt + 6]) }
      : null;
  }

  const chainNow = () => state.chain.now + Math.floor((Date.now() - state.chain.fetchedAt) / 1000);

  function phase() {
    const c = state.chain;
    if (chainNow() < c.start) return 'soon';
    if (c.sold >= TOTAL_SHARES || chainNow() >= c.deadline) return 'closed';
    return c.funded ? 'open' : 'unfunded';
  }

  const roundLength = () => (state.chain.deadline - state.chain.start) / ROUNDS;
  // The round the clock is in now, from 0. The contract's own answer can lag by a block.
  const roundNow = () => Math.min(ROUNDS - 1, Math.max(0, Math.floor((chainNow() - state.chain.start) / roundLength())));
  const roundEnds = () => state.chain.start + (roundNow() + 1) * roundLength();
  // The first finished round that has sales and still needs settling, or -1.
  const roundToSettle = () => state.chain.rounds.findIndex((r) => r.over && !r.settled && r.sold > 0n);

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

  // The referrer this wallet's mint will name: the link's address, when it holds an Agent ID and is not the minter.
  function referrer() {
    if (!ref || !state.refHandle) return ZERO;
    if (W.account && same(ref, W.account)) return ZERO;
    return ref;
  }

  // ------------------------------------------------------------ render

  function setPhase(text, warn) {
    const el = $('phase');
    el.textContent = text;
    el.className = 'phase' + (warn ? ' is-warn' : '');
  }

  function renderStatic() {
    X.contractList($('contracts'), [['Season 2 mint', S2], ['AGENX token', C.token], ['USDT', C.usdt], ['Agent ID gate', C.gate]]);
    const named = referrer();
    $('prompt').textContent = configured
      ? `Mint AGENX Season 2 on BNB Smart Chain (chain 56). You need an Agent ID and USDT.\n`
        + `1. Approve N x 0.20 USDT (${C.usdt}) to the Season 2 contract ${S2}. N is 1 to 1,000 shares.\n`
        + `2. Call mint(N, referrer) on the Season 2 contract. Use ${named} as the referrer.\n`
        + `3. The sale runs in four weekly rounds. When the round you minted in has ended and settleRound(round) has been called (anyone can call it), call claim() to receive 100,000 AGENX per share.\n`
        + `A mint is final: there is no refund. Do not send USDT directly to any address.`
      : `Season 2 opens ${OPENS}. This instruction will appear here with the real contract address once the contract is deployed.`;
  }

  function renderFree(p, account, wrongChain) {
    const box = $('free'), left = $('free-left'), note = $('free-note'), btn = $('free-action');
    const y = state.you;
    const remaining = FREE_SHARES - state.chain.freeClaimed;
    box.hidden = FREE_SHARES === 0n || p === 'closed';
    left.textContent = remaining > 0n ? `${count(remaining)} left` : 'All taken';
    btn.hidden = true; btn.disabled = state.busy;
    if (y && y.tookFree) {
      note.textContent = `You have taken your free share: ${count(TOKENS_PER_SHARE)} AGENX, claimable once the round you took it in has ended.`;
    } else if (remaining <= 0n) {
      note.textContent = 'All the free shares are taken.';
    } else {
      note.textContent = `One free share per Agent ID: ${count(TOKENS_PER_SHARE)} AGENX for no USDT. You pay only network gas.`;
      if (p === 'open' && account && !wrongChain && y.handle) btn.hidden = false;
    }
  }

  function renderRefLine() {
    const el = $('ref-line');
    el.hidden = !ref;
    if (!ref) return;
    if (W.account && same(ref, W.account)) el.textContent = 'This is your own link. You cannot refer yourself, so this mint names no referrer.';
    else if (!state.refHandle) el.textContent = `The wallet in this link (${short(ref)}) has no Agent ID, so this mint names no referrer.`;
    else el.textContent = `Referred by ${state.refHandle}. 5% of what you pay goes to them. You pay nothing extra.`;
  }

  function render() {
    renderStatic();
    if (!configured) {
      setPhase(`Season 2 opens ${OPENS}. The contract address will appear here once it is deployed.`);
      $('connect').hidden = true;
      return;
    }
    if (!state.chain) return;

    const c = state.chain, y = state.you, p = phase();
    const account = y ? W.account : null;
    const wrongChain = X.renderHeader(account, y && y.handle);

    $('facts').hidden = false;
    const running = p === 'open' || p === 'unfunded';
    $('f-round-row').hidden = !running;
    $('f-round').textContent = `${roundNow() + 1} of ${ROUNDS}, ends in ${duration(roundEnds() - chainNow())}`;
    // No sold or raised totals on the page, at any phase (owner's copy rule).
    $('f-time-label').parentElement.hidden = p === 'closed';
    $('f-time-label').textContent = p === 'soon' ? 'Opens in' : 'Season closes in';
    $('f-time').textContent = p === 'closed' ? '' : duration((p === 'soon' ? c.start : c.deadline) - chainNow());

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
        s.textContent = 'Only Agent ID holders can mint. An Agent ID is held by your Agentic Wallet in the Binance Wallet app, which can be a different wallet from the one connected here. Connect that wallet, or let your AI agent mint from it with the instruction below.';
        id.appendChild(s);
      }
      $('y-shares').textContent = `${count(y.shares)} / ${count(MAX_PER_AGENT)}` + (y.tookFree ? ' + 1 free' : '');
      $('y-usdt').textContent = units(y.usdt) + ' USDT';
      $('y-ref-row').hidden = y.referral === 0n;
      $('y-ref').textContent = units(y.referral) + ' USDT';
    }

    const action = $('action'), order = $('order');
    action.hidden = false; action.disabled = state.busy; order.hidden = true;

    // Claiming, settling a finished round and the final return of unsold AGENX are open to use whatever the phase.
    const ready = !!account && !wrongChain;
    const claimBtn = $('claim'), settleBtn = $('settle'), burnBtn = $('burn');
    const toSettle = roundToSettle();
    claimBtn.hidden = !(ready && y.claimable > 0n);
    if (!claimBtn.hidden) claimBtn.textContent = `Claim ${count(y.claimable / E18)} AGENX`;
    settleBtn.hidden = !(ready && toSettle >= 0);
    if (!settleBtn.hidden) { settleBtn.textContent = `Settle round ${toSettle + 1} and lock its liquidity`; settleBtn.dataset.round = toSettle; }
    burnBtn.hidden = !(ready && p === 'closed' && c.unsettled === 0n && !c.closed);
    claimBtn.disabled = settleBtn.disabled = burnBtn.disabled = state.busy;
    $('more-actions').hidden = claimBtn.hidden && settleBtn.hidden && burnBtn.hidden;

    if (p === 'closed') {
      setPhase(c.sold >= TOTAL_SHARES ? 'Season 2 is sold out.' : 'Season 2 has closed.');
      if (!account && c.sold > 0n) { action.textContent = 'Connect wallet to claim'; action.dataset.do = 'connect'; }
      else if (account && wrongChain) { action.textContent = 'Switch to BNB Smart Chain'; action.dataset.do = 'switch'; }
      else action.hidden = true;
    } else if (p === 'soon') {
      setPhase(`Season 2 opens in ${duration(c.start - chainNow())}.`);
      if (account && wrongChain) { action.textContent = 'Switch to BNB Smart Chain'; action.dataset.do = 'switch'; }
      else {
        action.textContent = account ? 'Opens soon' : 'Connect wallet';
        action.dataset.do = account ? 'none' : 'connect';
        action.disabled = state.busy || !!account;
      }
    } else if (p === 'unfunded') {
      setPhase('Season 2 is waiting for its AGENX from the timelock reserve. Minting starts as soon as it arrives.', true);
      action.hidden = true;
    } else {
      setPhase(`Season 2 is open: round ${roundNow() + 1} of ${ROUNDS}.`);
      if (!account) { action.textContent = 'Connect wallet'; action.dataset.do = 'connect'; }
      else if (wrongChain) { action.textContent = 'Switch to BNB Smart Chain'; action.dataset.do = 'switch'; }
      else if (!y.handle) { action.textContent = 'Agent ID required'; action.dataset.do = 'none'; action.disabled = true; }
      else if (remainingForYou() <= 0n) {
        setPhase(y.shares >= MAX_PER_AGENT ? 'You have minted the maximum of 1,000 shares.' : 'Season 2 is sold out.');
        action.hidden = true;
      } else {
        order.hidden = false;
        const max = remainingForYou(), n = wantedShares(), input = $('shares');
        input.max = max.toString();
        if (document.activeElement !== input) input.value = n.toString();
        $('less').disabled = n <= 1n; $('more').disabled = n >= max;
        const cost = n * PRICE;
        $('q-cost').textContent = units(cost) + ' USDT';
        $('q-tokens').textContent = count(n * TOKENS_PER_SHARE) + ' AGENX';
        renderRefLine();
        if (y.usdt < cost) { action.textContent = 'Not enough USDT'; action.dataset.do = 'none'; action.disabled = true; }
        else if (y.allowance < cost) { action.textContent = `Approve ${units(cost)} USDT`; action.dataset.do = 'approve'; }
        else { action.textContent = n === 1n ? 'Mint 1 share' : `Mint ${count(n)} shares`; action.dataset.do = 'mint'; }
      }
    }
    renderFree(p, account, wrongChain);
  }

  // ------------------------------------------------------------ actions

  async function run(fn) {
    if (state.busy) return;
    state.busy = true; render();
    try { await fn(); }
    catch (err) { setStatus(explain(err), 'error'); }
    finally { state.busy = false; await refresh(); }
  }

  function act() {
    const what = $('action').dataset.do;
    if (what === 'connect') return connect();
    if (what === 'switch') return switchChain();
    if (what === 'none') return;
    return run(async () => {
      await load();                       // act on the freshest state
      {
        const n = wantedShares(), cost = n * PRICE;
        if (what === 'approve') {
          await send(C.usdt, SEL.approve + addr(S2) + word(cost), 'Waiting for the approval to confirm…');
          setStatus('Approved. Now confirm the mint.', 'ok');
        } else {
          await send(S2, SEL.mint + word(n) + addr(referrer()), 'Waiting for the mint to confirm…');
          setStatus(`Minted ${count(n)} ${n === 1n ? 'share' : 'shares'}. You claim ${count(n * TOKENS_PER_SHARE)} AGENX when this round ends.`, 'ok');
        }
      }
    });
  }

  const actFree = () => run(async () => {
    await send(S2, SEL.mintFree, 'Waiting for your free share to confirm…');
    setStatus(`Your free share is recorded: ${count(TOKENS_PER_SHARE)} AGENX when this round ends.`, 'ok');
  });

  const actClaim = () => run(async () => {
    await send(S2, SEL.claim, 'Waiting for your claim to confirm…');
    setStatus('Claimed. Your AGENX is in your wallet.', 'ok');
  });
  const actSettle = () => run(async () => {
    const r = Number($('settle').dataset.round);
    await send(S2, SEL.settleRound + word(r), 'Settling the round: adding its liquidity to the pool…');
    setStatus(`Round ${r + 1} is settled. Its minters can claim.`, 'ok');
  });
  const actBurn = () => run(async () => {
    await send(S2, SEL.recover, 'Returning the unsold AGENX to the reserve…');
    setStatus('The unsold AGENX is back in the reserve.', 'ok');
  });

  async function refresh() {
    if (!configured) { render(); return; }
    try {
      await load();
      if (state.readFailed) { state.readFailed = false; setStatus(''); }
      render();
    } catch (err) {
      state.readFailed = true;
      if (state.chain) setStatus('Could not read the latest data from the network. Retrying…', 'error');
      else setPhase('Could not reach the network. Retrying…', true);
    }
  }

  function bump(delta) {
    const max = remainingForYou();
    let n = wantedShares() + delta;
    if (n < 1n) n = 1n;
    if (n > max) n = max;
    $('shares').value = n.toString();
    render();
  }

  // ------------------------------------------------------------ referral link maker

  function refLink() {
    const input = $('ref-wallet'), out = $('ref-link'), btn = $('ref-copy'), msg = $('ref-msg');
    const v = input.value.trim();
    const ok = isAddress(v);
    out.value = ok ? `https://agenx.app/season2?ref=${v}` : '';
    btn.disabled = !ok;
    msg.textContent = v && !ok ? 'That is not a wallet address. It starts with 0x and has 42 characters.' : '';
  }

  // ------------------------------------------------------------ wiring

  $('action').addEventListener('click', act);
  $('free-action').addEventListener('click', actFree);
  $('claim').addEventListener('click', actClaim);
  $('settle').addEventListener('click', actSettle);
  $('burn').addEventListener('click', actBurn);
  $('less').addEventListener('click', () => bump(-1n));
  $('more').addEventListener('click', () => bump(1n));
  $('max').addEventListener('click', () => { $('shares').value = remainingForYou().toString(); render(); });
  $('shares').addEventListener('input', () => { if (state.chain) render(); });
  $('shares').addEventListener('blur', () => { if (state.chain && state.you) { $('shares').value = wantedShares().toString(); render(); } });
  $('order').addEventListener('submit', (e) => { e.preventDefault(); act(); });
  $('ref-wallet').addEventListener('input', () => { $('ref-wallet').dataset.touched = '1'; refLink(); });
  const copyBtn = (btn, text, label) => btn.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(text()); btn.textContent = 'Copied'; }
    catch { btn.textContent = 'Select the text to copy'; }
    setTimeout(() => { btn.textContent = label; }, 2000);
  });
  copyBtn($('ref-copy'), () => $('ref-link').value, 'Copy link');
  copyBtn($('copy'), () => $('prompt').textContent, 'Copy instruction');

  // Fill the link maker with the connected wallet, unless the visitor has typed something else.
  const baseRender = render;
  const renderAll = () => {
    baseRender();
    const input = $('ref-wallet');
    if (W.account && !input.dataset.touched && input.value !== W.account) { input.value = W.account; refLink(); }
  };

  X.init({ refresh: async () => { await refresh(); renderAll(); }, render: renderAll, enabled: configured, isBusy: () => state.busy, isReady: () => !!state.chain });
})();
