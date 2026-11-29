// AgenX staking page. Wallet, RPC and formatting helpers come from common.js.
(() => {
  'use strict';

  const X = window.AGENX;
  const { C, E18, $, wallet: W, word, addr, toBig, decodeString, units, parseUnits, plain,
    rpcBatch, ethCall, connect, switchChain, send, explain, setStatus } = X;

  const SEL = {
    stake: '0xa694fc3a', unstake: '0x2e17de78', claim: '0x4e71d92d', exit: '0xe9fad8ee',
    earned: '0x008cc262', stakedOf: '0xaf500ba3', totalStaked: '0x817b1cd2', rewardRate: '0x7b0a47ee',
    periodFinish: '0xebe2b12b', accountedUsdt: '0x13904fe6', tradingEnabled: '0x4ada218b',
    balanceOf: '0x70a08231', allowance: '0xdd62ed3e', approve: '0x095ea7b3', handleOf: '0xc50a1514',
  };
  const MIN_NEW_REWARD = E18;

  const configured = X.live(C.staking) && X.live(C.token);
  const state = { chain: null, you: null, busy: false, readFailed: false };

  // ------------------------------------------------------------ data

  async function load() {
    const calls = [
      ethCall(C.staking, SEL.totalStaked), ethCall(C.staking, SEL.rewardRate), ethCall(C.staking, SEL.periodFinish),
      ethCall(C.staking, SEL.accountedUsdt), ethCall(C.usdt, SEL.balanceOf + addr(C.staking)),
      ethCall(C.token, SEL.tradingEnabled), { method: 'eth_getBlockByNumber', params: ['latest', false] },
    ];
    if (W.account) {
      calls.push(
        ethCall(C.staking, SEL.stakedOf + addr(W.account)), ethCall(C.staking, SEL.earned + addr(W.account)),
        ethCall(C.token, SEL.balanceOf + addr(W.account)),
        ethCall(C.token, SEL.allowance + addr(W.account) + addr(C.staking)),
        ethCall(C.gate, SEL.handleOf + addr(W.account)),
      );
    }
    const r = await rpcBatch(calls);
    state.chain = {
      total: toBig(r[0]), rate: toBig(r[1]), finish: Number(toBig(r[2])),
      unscheduled: toBig(r[4]) - toBig(r[3]), trading: toBig(r[5]) === 1n,
      now: Number(toBig(r[6].timestamp)), fetchedAt: Date.now(),
    };
    state.you = W.account
      ? { staked: toBig(r[7]), earned: toBig(r[8]), wallet: toBig(r[9]), allowance: toBig(r[10]), handle: decodeString(r[11]) }
      : null;
  }

  const elapsed = () => Math.floor((Date.now() - state.chain.fetchedAt) / 1000);
  const chainNow = () => state.chain.now + elapsed();

  // USDT still to be released by the current stream.
  function streamLeft() {
    const c = state.chain;
    const left = c.finish - chainNow();
    return left > 0 && c.total > 0n ? (c.rate * BigInt(left)) / E18 : 0n;
  }

  // The contract's earned() figure, moved forward by the seconds since it was read.
  function earnedNow() {
    const c = state.chain, y = state.you;
    if (!y) return 0n;
    if (c.total === 0n || y.staked === 0n) return y.earned;
    const secs = Math.max(0, Math.min(elapsed(), c.finish - c.now));
    return y.earned + (y.staked * c.rate * BigInt(secs)) / c.total / E18;
  }

  const mode = () => document.querySelector('input[name="mode"]:checked').value;

  // ------------------------------------------------------------ render

  function setPhase(text, warn) {
    const el = $('phase');
    el.textContent = text;
    el.className = 'phase' + (warn ? ' is-warn' : '');
  }

  function renderStatic() {
    X.contractList($('contracts'), [['Staking', C.staking], ['AGENX token', C.token], ['USDT', C.usdt]]);
    $('prompt').textContent = configured
      ? `Stake AGENX on BNB Smart Chain (chain 56) to earn USDT.\n1. Approve the amount of AGENX (${C.token}) to the staking contract ${C.staking}.\n2. Call stake(amount) on the staking contract. Amounts use 18 decimals.\n3. Read earned(yourAddress) to see claimable USDT, and call claim() to collect it.\n4. Call unstake(amount) at any time, or exit() to unstake everything and claim.\nDo not send AGENX directly to the staking contract; only stake() counts.`
      : 'The staking contract is not deployed yet. This instruction will appear here with the real contract address.';
  }

  function render() {
    if (!configured) {
      setPhase('Staking is not live yet. It opens when AGENX starts trading.');
      $('connect').hidden = true;
      return;
    }
    if (!state.chain) return;

    const c = state.chain, y = state.you;
    const account = y ? W.account : null;
    const wrongChain = X.renderHeader(account, y && y.handle);

    $('facts').hidden = false;
    $('f-total').textContent = units(c.total, 0) + ' AGENX';
    const left = streamLeft();
    $('f-stream').textContent = left > 0n ? `${units(left)} USDT over ${X.duration(c.finish - chainNow())}` : 'Nothing right now';
    const perDay = left > 0n ? (c.rate * 86400n * 1000n) / c.total : 0n; // rate is scaled by 1e18, and so is 1,000 AGENX
    $('f-rate').textContent = left > 0n ? units(perDay, 4) + ' USDT' : '–';

    const note = $('pending-note');
    note.hidden = c.unscheduled < MIN_NEW_REWARD;
    if (!note.hidden) note.textContent = `${units(c.unscheduled)} USDT has arrived and joins the payout the next time anyone stakes, unstakes or claims.`;

    $('you').hidden = !y;
    if (y) {
      $('y-staked').textContent = units(y.staked) + ' AGENX';
      $('y-wallet').textContent = units(y.wallet) + ' AGENX';
      $('y-earned').textContent = units(earnedNow(), 4) + ' USDT';
    }

    const action = $('action'), order = $('order'), more = $('more');
    action.hidden = false; action.disabled = state.busy;
    order.hidden = true; more.hidden = true;

    if (!c.trading) {
      setPhase('Staking opens when AGENX starts trading. Until then AGENX cannot be moved.');
      action.hidden = true;
      return;
    }
    setPhase(c.total === 0n ? 'Nobody has staked yet. The first staker starts the payout.' : 'Staking is open.');
    if (!account) { action.textContent = 'Connect wallet'; action.dataset.do = 'connect'; return; }
    if (wrongChain) { action.textContent = 'Switch to BNB Smart Chain'; action.dataset.do = 'switch'; return; }

    order.hidden = false;
    const m = mode();
    const have = m === 'stake' ? y.wallet : y.staked;
    $('amount-label').textContent = m === 'stake' ? 'AGENX to stake' : 'AGENX to unstake';
    $('max').disabled = have === 0n;
    const amount = parseUnits($('amount').value);
    const verb = m === 'stake' ? 'Stake' : 'Unstake';

    if (have === 0n) {
      action.textContent = m === 'stake' ? 'No AGENX in this wallet' : 'Nothing staked yet';
      action.dataset.do = 'none'; action.disabled = true;
    } else if (amount === null) {
      action.textContent = 'Enter an amount'; action.dataset.do = 'none'; action.disabled = true;
    } else if (amount > have) {
      action.textContent = m === 'stake' ? 'More than your wallet holds' : 'More than you have staked';
      action.dataset.do = 'none'; action.disabled = true;
    } else if (m === 'stake' && y.allowance < amount) {
      action.textContent = `Approve ${units(amount)} AGENX`; action.dataset.do = 'approve';
    } else {
      action.textContent = `${verb} ${units(amount)} AGENX`; action.dataset.do = m;
    }

    const earned = earnedNow();
    more.hidden = y.staked === 0n && earned === 0n;
    $('claim').disabled = state.busy || earned === 0n;
    $('claim').textContent = earned === 0n ? 'Nothing to claim yet' : `Claim ${units(earned, 4)} USDT`;
    $('exit').hidden = y.staked === 0n;
    $('exit').disabled = state.busy;
  }

  // ------------------------------------------------------------ actions

  async function run(what) {
    if (what === 'connect') return connect();
    if (what === 'switch') return switchChain();
    if (!what || what === 'none' || state.busy) return;

    state.busy = true; render();
    try {
      await load();
      const y = state.you;
      const amount = parseUnits($('amount').value);
      if (what === 'approve') {
        await send(C.token, SEL.approve + addr(C.staking) + word(amount), 'Waiting for the approval to confirm…');
        setStatus('Approved. Now confirm the stake.', 'ok');
      } else if (what === 'stake') {
        await send(C.staking, SEL.stake + word(amount), 'Waiting for the stake to confirm…');
        $('amount').value = '';
        setStatus(`Staked ${units(amount)} AGENX. It starts earning straight away.`, 'ok');
      } else if (what === 'unstake') {
        const n = amount > y.staked ? y.staked : amount;
        await send(C.staking, SEL.unstake + word(n), 'Waiting for the unstake to confirm…');
        $('amount').value = '';
        setStatus(`Unstaked ${units(n)} AGENX. It is back in your wallet.`, 'ok');
      } else if (what === 'claim') {
        const before = earnedNow();
        await send(C.staking, SEL.claim, 'Waiting for the claim to confirm…');
        setStatus(`Claimed about ${units(before, 4)} USDT.`, 'ok');
      } else if (what === 'exit') {
        await send(C.staking, SEL.exit, 'Unstaking everything and claiming…');
        setStatus('Everything is unstaked and your USDT is claimed.', 'ok');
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

  // ------------------------------------------------------------ wiring

  $('action').addEventListener('click', () => run($('action').dataset.do));
  $('claim').addEventListener('click', () => run('claim'));
  $('exit').addEventListener('click', () => run('exit'));
  $('order').addEventListener('submit', (e) => { e.preventDefault(); run($('action').dataset.do); });
  $('amount').addEventListener('input', () => { if (state.chain) render(); });
  document.querySelectorAll('input[name="mode"]').forEach((el) => el.addEventListener('change', () => {
    $('amount').value = ''; setStatus(''); if (state.chain) render();
  }));
  $('max').addEventListener('click', () => {
    if (!state.you) return;
    $('amount').value = plain(mode() === 'stake' ? state.you.wallet : state.you.staked);
    render();
  });
  $('copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('prompt').textContent); $('copy').textContent = 'Copied'; }
    catch { $('copy').textContent = 'Select the text to copy'; }
    setTimeout(() => { $('copy').textContent = 'Copy instruction'; }, 2000);
  });

  renderStatic();
  X.init({ refresh, render, enabled: configured, isBusy: () => state.busy, isReady: () => !!state.chain });
})();
