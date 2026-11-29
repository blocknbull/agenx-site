// Shared by every AgenX page. No dependencies: reads go straight to a JSON-RPC
// endpoint, writes go through the visitor's own wallet (EIP-1193). These pages
// never see a key.
window.AGENX = (() => {
  'use strict';

  const C = window.AGENX_CONFIG || {};
  const ZERO = '0x0000000000000000000000000000000000000000';
  const E18 = 10n ** 18n;
  const live = (a) => !!a && a !== ZERO;

  const $ = (id) => document.getElementById(id);

  // The Telegram links stay hidden until a group link is configured.
  if (/^https:\/\/t\.me\/[A-Za-z0-9_+]+$/.test(C.telegram || '')) {
    for (const el of document.querySelectorAll('[data-telegram]')) { el.href = C.telegram; el.hidden = false; }
  }
  const wallet = { account: null, chain: null };
  const hooks = { refresh: async () => {}, render: () => {} };

  // ------------------------------------------------------------ encoding

  const word = (n) => BigInt(n).toString(16).padStart(64, '0');
  const addr = (a) => a.toLowerCase().replace(/^0x/, '').padStart(64, '0');
  const toBig = (hex) => (hex && hex !== '0x' ? BigInt(hex) : 0n);
  const toAddr = (hex) => '0x' + hex.replace(/^0x/, '').slice(-40);
  const words = (hex) => hex.replace(/^0x/, '').match(/.{64}/g) || [];
  const isAddress = (s) => /^0x[0-9a-fA-F]{40}$/.test(s || '');
  const same = (a, b) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

  function decodeString(hex) {
    const raw = hex.replace(/^0x/, '');
    if (raw.length < 128) return '';
    const len = Number(BigInt('0x' + raw.slice(64, 128)));
    const body = raw.slice(128, 128 + len * 2);
    const bytes = new Uint8Array(body.match(/.{2}/g)?.map((b) => parseInt(b, 16)) || []);
    return new TextDecoder().decode(bytes);
  }

  // ABI-encode a single string argument.
  function encodeString(s) {
    const bytes = new TextEncoder().encode(s);
    const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
    return word(32) + word(bytes.length) + hex.padEnd(Math.ceil(hex.length / 64) * 64, '0');
  }

  // ------------------------------------------------------------ formatting

  function units(wei, dp = 2) {
    const neg = wei < 0n;
    const v = neg ? -wei : wei;
    const scale = 10n ** BigInt(18 - dp);
    const rounded = (v + scale / 2n) / scale;
    const whole = rounded / 10n ** BigInt(dp);
    const frac = (rounded % 10n ** BigInt(dp)).toString().padStart(dp, '0');
    return (neg ? '-' : '') + whole.toLocaleString('en-US') + (dp ? '.' + frac : '');
  }
  const count = (n) => BigInt(n).toLocaleString('en-US');
  const short = (a) => a.slice(0, 6) + '…' + a.slice(-4);

  // "1,250.5" -> wei. Returns null when the text is not a positive amount.
  function parseUnits(text) {
    const t = String(text || '').replace(/[,\s]/g, '');
    if (!/^\d*\.?\d*$/.test(t) || !/\d/.test(t)) return null;
    const [whole, frac = ''] = t.split('.');
    if (frac.length > 18) return null;
    const wei = BigInt(whole || '0') * E18 + BigInt(frac.padEnd(18, '0') || '0');
    return wei > 0n ? wei : null;
  }
  // Exact decimal text for an input field, without thousands separators.
  function plain(wei) {
    const whole = wei / E18;
    const frac = (wei % E18).toString().padStart(18, '0').replace(/0+$/, '');
    return whole.toString() + (frac ? '.' + frac : '');
  }

  function duration(seconds) {
    let s = Math.max(0, Math.floor(seconds));
    const d = Math.floor(s / 86400); s -= d * 86400;
    const h = Math.floor(s / 3600); s -= h * 3600;
    const m = Math.floor(s / 60); s -= m * 60;
    if (d) return `${d}d ${h}h`;
    if (h) return `${h}h ${m}m`;
    if (m) return `${m}m ${s}s`;
    return `${s}s`;
  }
  const when = (ts) => new Date(ts * 1000).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

  // ------------------------------------------------------------ rpc

  let rpcId = 0;
  // With soft set, a call the node could not answer comes back as null instead of failing the whole batch.
  async function rpcBatch(calls, soft = false) {
    if (!calls.length) return [];
    const body = calls.map((c) => ({ jsonrpc: '2.0', id: ++rpcId, method: c.method, params: c.params }));
    const res = await fetch(C.rpc, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`The network node answered ${res.status}`);
    const out = await res.json();
    const byId = new Map(out.map((o) => [o.id, o]));
    return body.map((b) => {
      const o = byId.get(b.id);
      if (!o || o.error) {
        if (soft) return null;
        throw new Error(o?.error?.message || 'The network node returned no answer');
      }
      return o.result;
    });
  }
  const ethCall = (to, data) => ({ method: 'eth_call', params: [{ to, data }, 'latest'] });

  // ------------------------------------------------------------ wallet

  // Local rehearsal only: on localhost against a local node, ?dev=0x… drives the
  // page as that address through the node's own impersonation. Never active on a real site.
  function devProvider() {
    const dev = new URLSearchParams(location.search).get('dev');
    const local = (h) => h === 'localhost' || h === '127.0.0.1';
    let rpcHost = '';
    try { rpcHost = new URL(C.rpc).hostname; } catch { /* not a URL */ }
    if (!dev || !isAddress(dev) || !local(location.hostname) || !local(rpcHost)) return null;
    return {
      isDev: true,
      on() {},
      async request({ method, params }) {
        if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [dev];
        if (method === 'wallet_switchEthereumChain') return null;
        // The local node's gas estimate can run short once its clock has been moved, so set a fixed limit.
        if (method === 'eth_sendTransaction') params = [{ gas: '0x7a120', ...params[0] }];
        return (await rpcBatch([{ method, params: params || [] }]))[0];
      },
    };
  }
  const provider = devProvider() || window.ethereum || window.BinanceChain || null;

  function setStatus(text, kind) {
    const el = $('status');
    if (!el) return;
    el.textContent = text || '';
    el.className = 'status' + (kind ? ' is-' + kind : '');
  }

  function explain(err) {
    const msg = String(err?.message || err || '');
    if (err?.code === 4001 || /user rejected|denied/i.test(msg)) return 'You cancelled the request in your wallet.';
    if (/insufficient funds/i.test(msg)) return 'This wallet does not have enough BNB to pay network gas.';
    return msg || 'Something went wrong. Nothing was charged.';
  }

  async function connect() {
    if (!provider) {
      setStatus('No wallet found in this browser. Open this page inside Binance Wallet or another BNB Chain wallet.', 'error');
      return;
    }
    try {
      const accounts = await provider.request({ method: 'eth_requestAccounts' });
      wallet.account = accounts[0] || null;
      wallet.chain = Number(BigInt(await provider.request({ method: 'eth_chainId' })));
      setStatus('');
      await hooks.refresh();
    } catch (err) {
      setStatus(explain(err), 'error');
    }
  }

  async function switchChain() {
    const chainId = '0x' + C.chainId.toString(16);
    try {
      try {
        await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId }] });
      } catch (err) {
        // 4902: the wallet does not know this network yet, so offer to add it.
        if (err?.code !== 4902 && err?.data?.originalError?.code !== 4902) throw err;
        const params = {
          chainId, chainName: C.chainName || 'BNB Smart Chain',
          nativeCurrency: { name: 'BNB', symbol: 'BNB', decimals: 18 }, rpcUrls: [C.rpc],
        };
        if (C.chainId === 56 && /^https:/.test(C.explorer)) params.blockExplorerUrls = [C.explorer];
        await provider.request({ method: 'wallet_addEthereumChain', params: [params] });
      }
      wallet.chain = Number(BigInt(await provider.request({ method: 'eth_chainId' })));
      setStatus('');
      hooks.render();
    } catch (err) {
      setStatus(err?.code === 4001 ? explain(err) : `Switch your wallet to ${C.chainName || 'BNB Smart Chain'}, then try again.`, 'error');
    }
  }

  async function send(to, data, waitingText) {
    setStatus('Confirm the transaction in your wallet…');
    const hash = await provider.request({ method: 'eth_sendTransaction', params: [{ from: wallet.account, to, data }] });
    setStatus(waitingText);
    for (let i = 0; i < 120; i++) {
      await new Promise((r) => setTimeout(r, 1500));
      const [receipt] = await rpcBatch([{ method: 'eth_getTransactionReceipt', params: [hash] }]);
      if (receipt) {
        if (receipt.status !== '0x1') throw new Error('The transaction was reverted by the contract. Nothing was charged except network gas.');
        return hash;
      }
    }
    throw new Error('The transaction is still pending. Check your wallet before trying again.');
  }

  // The header button: shows the Agent ID handle when there is one.
  function renderHeader(account, handle) {
    const btn = $('connect');
    btn.textContent = account ? (handle || short(account)) : 'Connect wallet';
    btn.title = account || '';
    const wrong = !!account && wallet.chain !== C.chainId;
    $('network').hidden = !wrong;
    $('network').textContent = wrong ? 'Wrong network' : '';
    return wrong;
  }

  // Keep ?dev=… on links between pages during a local rehearsal.
  function keepDevParam() {
    const dev = new URLSearchParams(location.search).get('dev');
    if (!dev || !provider?.isDev) return;
    document.querySelectorAll('a[data-nav]').forEach((a) => {
      const u = new URL(a.getAttribute('href'), location.href);
      u.searchParams.set('dev', dev);
      a.href = u.pathname.split('/').pop() + u.search;
    });
  }

  function contractList(el, rows) {
    el.textContent = '';
    for (const [label, a] of rows) {
      if (!live(a)) continue;
      const div = document.createElement('div');
      const dt = document.createElement('dt'); dt.textContent = label;
      const dd = document.createElement('dd');
      const link = document.createElement('a');
      link.href = `${C.explorer}/address/${a}`; link.rel = 'noopener'; link.textContent = a;
      dd.appendChild(link); div.append(dt, dd); el.appendChild(div);
    }
  }

  // Wire the header, wallet events, silent reconnect and the refresh timers.
  function init({ refresh, render, enabled, isBusy, isReady }) {
    hooks.refresh = refresh; hooks.render = render;
    keepDevParam();
    $('connect').addEventListener('click', () => (wallet.account ? null : connect()));
    if (provider && provider.on) {
      provider.on('accountsChanged', (a) => { wallet.account = a[0] || null; refresh(); });
      provider.on('chainChanged', (id) => { wallet.chain = Number(BigInt(id)); render(); });
    }
    refresh().then(async () => {
      // Reconnect silently if the wallet already trusts this page.
      if (provider && enabled) {
        try {
          const accounts = await provider.request({ method: 'eth_accounts' });
          if (accounts && accounts[0]) {
            wallet.account = accounts[0];
            wallet.chain = Number(BigInt(await provider.request({ method: 'eth_chainId' })));
            await refresh();
          }
        } catch { /* stay disconnected */ }
      }
    });
    setInterval(() => { if (enabled && isReady() && !isBusy()) render(); }, 1000);
    setInterval(() => { if (enabled && !isBusy()) refresh(); }, 15000);
  }

  return {
    C, ZERO, E18, live, $, wallet, provider,
    word, addr, toBig, toAddr, words, isAddress, same, decodeString, encodeString,
    units, count, short, parseUnits, plain, duration, when,
    rpcBatch, ethCall, connect, switchChain, send, explain, setStatus,
    renderHeader, contractList, init,
  };
})();
