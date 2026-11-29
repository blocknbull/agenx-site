// AgenX Airdrop page. Reads the AgentDrop contract and the published campaign
// lists (drops/drop-<id>.json); claims go through the visitor's own wallet.
(() => {
  'use strict';

  const X = window.AGENX;
  const { C, $, wallet: W, word, addr, toBig, words, decodeString, units, rpcBatch, ethCall,
    connect, switchChain, send, explain, setStatus } = X;

  const SEL = {
    dropCount: '0x66c14e0a', drops: '0x5eb39968', grants: '0x7526f517', releasable: '0x775952c6',
    available: '0x48a0d754', claim: '0xae0b51df', release: '0x37bdc99b',
    tradingEnabled: '0x4ada218b', balanceOf: '0x70a08231', handleOf: '0xc50a1514',
  };
  const VESTING = 30 * 86400;
  const WINDOW = 90 * 86400;
  const MAX_DROPS = 24;

  const configured = X.live(C.drop) && X.live(C.token);
  const state = { chain: null, drops: [], handle: '', busy: false, readFailed: false };
  const lists = new Map(); // dropId -> published list, or null when not found

  async function list(id) {
    if (lists.has(id)) return lists.get(id);
    let doc = null;
    try {
      const res = await fetch(`drops/drop-${id}.json`, { cache: 'no-store' });
      if (res.ok) doc = await res.json();
    } catch { /* no list published */ }
    lists.set(id, doc);
    return doc;
  }

  // ------------------------------------------------------------ data

  async function load() {
    const head = await rpcBatch([
      ethCall(C.drop, SEL.dropCount), ethCall(C.drop, SEL.available), ethCall(C.token, SEL.balanceOf + addr(C.drop)),
      ethCall(C.token, SEL.tradingEnabled), { method: 'eth_getBlockByNumber', params: ['latest', false] },
      ...(W.account ? [ethCall(C.gate, SEL.handleOf + addr(W.account))] : []),
    ]);
    const n = Math.min(MAX_DROPS, Number(toBig(head[0])));
    const chain = {
      count: n, available: toBig(head[1]), pool: toBig(head[2]), trading: toBig(head[3]) === 1n,
      now: Number(toBig(head[4].timestamp)), fetchedAt: Date.now(),
    };
    const calls = [];
    for (let id = 0; id < n; id++) {
      calls.push(ethCall(C.drop, SEL.drops + word(id)));
      if (W.account) {
        calls.push(ethCall(C.drop, SEL.grants + word(id) + addr(W.account)));
        calls.push(ethCall(C.drop, SEL.releasable + word(id) + addr(W.account)));
      }
    }
    const r = await rpcBatch(calls);
    const per = W.account ? 3 : 1;
    const drops = [];
    for (let id = 0; id < n; id++) {
      const d = words(r[id * per]);
      const doc = await list(id);
      const mine = W.account && doc ? doc.claims[W.account.toLowerCase()] : null;
      const g = W.account ? words(r[id * per + 1]) : null;
      drops.push({
        id, name: doc ? doc.name : `Campaign ${id + 1}`, listed: !!doc, count: doc ? doc.count : null,
        root: '0x' + d[0], start: Number(BigInt('0x' + d[1])), swept: BigInt('0x' + d[2]) === 1n,
        total: BigInt('0x' + d[3]), claimed: BigInt('0x' + d[4]),
        mine: mine ? { amount: BigInt(mine.amount), proof: mine.proof } : null,
        granted: g ? BigInt('0x' + g[0]) : 0n, released: g ? BigInt('0x' + g[1]) : 0n,
        releasable: W.account ? toBig(r[id * per + 2]) : 0n,
      });
    }
    state.chain = chain;
    state.drops = drops;
    state.handle = W.account ? decodeString(head[5]) : '';
  }

  const chainNow = () => state.chain.now + Math.floor((Date.now() - state.chain.fetchedAt) / 1000);

  // ------------------------------------------------------------ render

  function setPhase(text, warn) {
    const el = $('phase');
    el.textContent = text;
    el.className = 'phase' + (warn ? ' is-warn' : '');
  }

  function button(label, act, id, disabled) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'btn btn-primary btn-small'; b.textContent = label;
    b.dataset.act = act; b.dataset.id = id; b.disabled = !!disabled || state.busy;
    return b;
  }

  function render() {
    if (!configured) {
      setPhase('The airdrop opens when trading starts. Campaigns are announced on @agenxbnb.');
      $('connect').hidden = true;
      return;
    }
    if (!state.chain) return;
    const c = state.chain, now = chainNow();
    const wrong = X.renderHeader(W.account, state.handle);
    $('f-pool').textContent = units(c.pool, 0) + ' AGENX';
    $('f-open').textContent = units(c.available, 0) + ' AGENX';
    $('f-drops').textContent = String(c.count);
    $('facts').hidden = false;

    const action = $('action');
    action.hidden = true;
    if (!c.trading) setPhase('Claims open when trading starts. You can already check whether you are on a list.');
    else setPhase(c.count ? 'Claims are open.' : 'No campaign list has been published yet.');
    if (!W.account) { action.hidden = false; action.textContent = 'Connect wallet to check'; action.dataset.do = 'connect'; }
    else if (wrong) { action.hidden = false; action.textContent = 'Switch to BNB Smart Chain'; action.dataset.do = 'switch'; }

    const ul = $('mine');
    ul.textContent = '';
    let any = false;
    for (const d of state.drops) {
      if (!W.account) break;
      if (!d.mine && d.granted === 0n) continue;
      any = true;
      const li = document.createElement('li');
      const title = document.createElement('div'); title.className = 'who';
      const name = document.createElement('strong'); name.textContent = d.name;
      const sub = document.createElement('small');
      const amount = d.granted || d.mine.amount;
      const closed = now > d.start + WINDOW || d.swept;
      if (d.granted > 0n) {
        const pct = Math.min(100, Math.max(0, Math.floor(((now - d.start) / VESTING) * 100)));
        sub.textContent = `${units(d.released, 0)} of ${units(amount, 0)} AGENX released · ${pct}% vested`;
      } else {
        sub.textContent = `${units(amount, 0)} AGENX` + (closed ? ' · claim window closed' : '');
      }
      title.append(name, sub);
      li.appendChild(title);
      if (d.granted > 0n) {
        if (d.releasable > 0n) li.appendChild(button(`Release ${units(d.releasable, 0)}`, 'release', d.id, wrong));
      } else if (!closed) {
        if (!c.trading) li.appendChild(button('Opens at launch', 'none', d.id, true));
        else if (!state.handle) li.appendChild(button('Agent ID required', 'none', d.id, true));
        else li.appendChild(button(`Claim ${units(amount, 0)}`, 'claim', d.id, wrong));
      }
      ul.appendChild(li);
    }
    $('mine-block').hidden = !W.account;
    $('mine-empty').hidden = !W.account || any;
    if (W.account && !state.handle) $('mine-empty').textContent = 'This wallet has no Agent ID. Claims need one; Agent IDs are claimed in the Binance Wallet app.';
    else $('mine-empty').textContent = 'This wallet is not on a published list yet. Win a campaign on @agenxbnb to get on the next one.';
  }

  // ------------------------------------------------------------ actions

  async function run(act, id) {
    if (act === 'connect') return connect();
    if (act === 'switch') return switchChain();
    if (!act || act === 'none' || state.busy) return;
    const d = state.drops.find((x) => x.id === Number(id));
    if (!d) return;
    state.busy = true; render();
    try {
      if (act === 'claim') {
        const p = d.mine.proof;
        const data = SEL.claim + word(d.id) + word(d.mine.amount) + word(96) + word(p.length) + p.map((h) => h.replace(/^0x/, '')).join('');
        await send(C.drop, data, 'Waiting for the claim to confirm…');
        setStatus(`Claimed. ${units(d.mine.amount, 0)} AGENX releases over 30 days from the campaign start.`, 'ok');
      } else if (act === 'release') {
        await send(C.drop, SEL.release + word(d.id), 'Waiting for the release to confirm…');
        setStatus(`Released ${units(d.releasable, 0)} AGENX to your wallet.`, 'ok');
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
      state.readFailed = true;
      if (state.chain) setStatus('Could not read the latest data from the network. Retrying…', 'error');
      else setPhase('Could not reach the network. Retrying…', true);
    }
  }

  $('action').addEventListener('click', () => run($('action').dataset.do));
  $('mine').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-act]');
    if (b) run(b.dataset.act, b.dataset.id);
  });

  X.contractList($('contracts'), [['Airdrop', C.drop], ['AGENX token', C.token]]);
  X.init({ refresh, render, enabled: configured, isBusy: () => state.busy, isReady: () => !!state.chain });
})();
