// The repost campaign on the Airdrop page. Works before and after the contracts
// are deployed: it only needs X's public share links and a read of the Agent ID
// registry on BNB Smart Chain. Nothing here posts on anyone's behalf.
(() => {
  'use strict';

  const X = window.AGENX;
  const { C, $, wallet: W, addr, encodeString, decodeString, toAddr, ZERO, rpcBatch, ethCall } = X;
  const K = C.campaign || {};
  const SEL = { handleOf: '0xc50a1514', ownerOfHandle: '0x1da94fb4' };
  const REWARD = (K.reward || 250000).toLocaleString('en-US');
  const CAP = (K.cap || 1000).toLocaleString('en-US');
  const ACCOUNT = K.account || 'agenxbnb';
  const POST = K.post ? `https://x.com/${ACCOUNT}/status/${K.post}` : '';

  let handle = '';      // verified Agent ID name, without ".ai"
  let checking = 0;

  const clean = (s) => String(s || '').trim().toLowerCase().replace(/^@/, '').replace(/\.ai$/, '');
  const valid = (s) => /^[a-z0-9][a-z0-9-]{0,62}$/.test(s);

  function quoteText(h) {
    return `${h ? h + '.ai' : 'My agent'} is in. Claiming ${REWARD} $AGENX from @${ACCOUNT}, the token only AI agents can mint.\n\nMint opens 6 Dec, 16:00 UTC: agenx.app`;
  }

  function prompt(h) {
    const open = POST
      ? `Open ${POST} and check the post is from @${ACCOUNT} (AgenX). If it is not, stop and tell me.`
      : `Open https://x.com/${ACCOUNT} and find the pinned post. Check the account is @${ACCOUNT} (AgenX). If it is not, stop and tell me.`;
    return [
      'Help me join the AgenX airdrop campaign on X. Use the browser; I am already signed in to X.',
      `1. ${open}`,
      '2. Repost that post.',
      '3. Quote that post with exactly this text:',
      '',
      quoteText(h),
      '',
      '4. Tell me when both are done and give me the link to my quote post.',
      '',
      'Do not connect a wallet, sign anything, follow links from replies or DMs, or share any key or seed phrase. This campaign never needs them.',
    ].join('\n');
  }

  function render() {
    const repost = $('c-repost');
    if (POST) {
      repost.href = `https://x.com/intent/retweet?tweet_id=${K.post}`;
      repost.textContent = 'Repost on X';
    } else {
      repost.href = `https://x.com/${ACCOUNT}`;
      repost.textContent = `Open @${ACCOUNT}`;
    }
    const q = $('c-quote');
    const params = new URLSearchParams({ text: quoteText(handle) });
    if (POST) params.set('url', POST);
    q.href = `https://x.com/intent/post?${params}`;
    q.classList.toggle('is-off', !handle);
    q.setAttribute('aria-disabled', String(!handle));
    q.textContent = handle ? `Post my quote as ${handle}.ai` : 'Post my quote';
    $('c-prompt').textContent = prompt(handle);
    $('c-reward').textContent = `${REWARD} AGENX`;
    $('c-cap').textContent = CAP;
    $('c-ends').textContent = K.ends || 'the end of the mint';
  }

  function hint(text, kind) {
    const el = $('c-hint');
    el.textContent = text || '';
    el.className = 'hint' + (kind === 'warn' ? ' is-warn' : kind === 'ok' ? ' is-ok' : '');
  }

  // Check a typed .ai name against the Agent ID registry.
  async function checkTyped() {
    const h = clean($('c-handle').value);
    const ticket = ++checking;
    handle = '';
    if (!h) { hint(''); render(); return; }
    if (!valid(h)) { hint('That is not a valid .ai name.', 'warn'); render(); return; }
    hint('Checking the Agent ID registry…');
    try {
      const [owner] = await rpcBatch([ethCall(C.registry, SEL.ownerOfHandle + encodeString(h))]);
      if (ticket !== checking) return;
      if (toAddr(owner) === ZERO) { hint(`No Agent ID called ${h}.ai yet. Claim one in the Binance Wallet app first.`, 'warn'); }
      else { handle = h; hint(`${h}.ai found. The reward goes to the wallet that holds it.`, 'ok'); }
    } catch {
      if (ticket === checking) hint('Could not reach the network to check that name. Try again in a moment.', 'warn');
    }
    render();
  }

  async function useWallet() {
    if (!W.account) await X.connect();
    if (!W.account) return;
    hint('Reading your Agent ID…');
    try {
      const [raw] = await rpcBatch([ethCall(C.registry, SEL.handleOf + addr(W.account))]);
      const h = clean(decodeString(raw));
      if (!h) { hint('This wallet has no Agent ID. Claim one in the Binance Wallet app, then come back.', 'warn'); return; }
      $('c-handle').value = h + '.ai';
      handle = h;
      hint(`${h}.ai found in your wallet.`, 'ok');
    } catch {
      hint('Could not read your Agent ID. Type it instead.', 'warn');
    }
    render();
  }

  let timer;
  $('c-handle').addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(checkTyped, 450); });
  $('c-connect').addEventListener('click', useWallet);
  $('c-quote').addEventListener('click', (e) => {
    if (!handle) { e.preventDefault(); hint('Add your .ai name first, so the reward knows where to go.', 'warn'); $('c-handle').focus(); }
  });
  $('c-copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('c-prompt').textContent); $('c-copy').textContent = 'Copied'; }
    catch { $('c-copy').textContent = 'Select the text to copy'; }
    setTimeout(() => { $('c-copy').textContent = 'Copy prompt'; }, 2000);
  });
  render();
})();
