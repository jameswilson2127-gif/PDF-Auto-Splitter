/* ===== Accounts: Google sign-in (Supabase), free-plan limits, Pro purchase (Razorpay) ===== */
(function () {
  'use strict';
  var C = window.APP_CONFIG || {};
  C.FREE = C.FREE || { books: 2, maxMB: 50 };
  C.PRICES = C.PRICES || { single: 49, yearly: 149, lifetime: 499 };
  if (!C.PRICES.single) C.PRICES.single = 49;
  var ON = !!(C.SUPABASE_URL && C.SUPABASE_ANON_KEY);
  var BASE = (C.SUPABASE_URL || '').replace(/\/+$/, '');
  var LS_S = 'pcs.session', LS_A = 'pcs.account', LS_F = 'pcs.pendingFinish';
  var MB = 1024 * 1024;

  function load(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
  function save(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function $(s, r) { return (r || document).querySelector(s); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function inr(n) { return '₹' + Number(n).toLocaleString('en-IN'); }

  var session = load(LS_S), account = load(LS_A);
  var LP = load('pcs.prices');   // live prices from the database (public_prices), cached for offline
  var pendingStart = false, currentJob = null, lastS = null, busy = false;

  /* ---------- session ---------- */
  function jwtPayload(t) {
    try { var p = t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'); return JSON.parse(decodeURIComponent(escape(atob(p)))); } catch (e) { return {}; }
  }
  function userEmail() {
    if (account && account.email) return account.email;
    return session ? jwtPayload(session.access_token).email || '' : '';
  }
  function setSession(s) { session = s; save(LS_S, s); }
  function clearLocal() { session = null; account = null; save(LS_S, null); save(LS_A, null); }

  async function refreshToken() {
    var r = await fetch(BASE + '/auth/v1/token?grant_type=refresh_token', {
      method: 'POST', headers: { apikey: C.SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: session.refresh_token }),
    });
    if (!r.ok) {
      if (r.status >= 400 && r.status < 500) { clearLocal(); render(); }
      throw new Error('signin');
    }
    var j = await r.json();
    setSession({ access_token: j.access_token, refresh_token: j.refresh_token, expires_at: j.expires_at || Math.floor(Date.now() / 1000) + (j.expires_in || 3600) });
  }
  async function accessToken() {
    if (!session) return null;
    if (!session.expires_at || session.expires_at - 60 < Date.now() / 1000) await refreshToken();
    return session && session.access_token;
  }
  async function api(path, body) {
    var t = await accessToken();
    if (!t) throw new Error('signin');
    var r = await fetch(BASE + path, {
      method: 'POST',
      headers: { apikey: C.SUPABASE_ANON_KEY, Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {}),
    });
    var txt = await r.text(), j = null;
    try { j = txt ? JSON.parse(txt) : null; } catch (e) {}
    if (r.status === 401 || (j && /not signed in|JWT expired/i.test(j.message || ''))) { clearLocal(); render(); throw new Error('signin'); }
    if (!r.ok) throw new Error((j && (j.error || j.message)) || 'Server error ' + r.status);
    return j;
  }
  var rpc = function (n, a) { return api('/rest/v1/rpc/' + n, a); };
  async function loadPrices() {
    if (!ON) return;
    try {
      var r = await fetch(BASE + '/rest/v1/rpc/public_prices', {
        method: 'POST', headers: { apikey: C.SUPABASE_ANON_KEY, Authorization: 'Bearer ' + C.SUPABASE_ANON_KEY, 'Content-Type': 'application/json' }, body: '{}',
      });
      if (!r.ok) return;
      var j = await r.json();
      if (j && j.yearly) { LP = j; save('pcs.prices', j); render(); }
    } catch (e) {}
  }
  var fn = function (n, b) { return api('/functions/v1/' + n, b); };

  async function refreshAccount() {
    account = await rpc('my_account');
    save(LS_A, account);
    render();
    return account;
  }

  /* ---------- sign in (popup, falls back to redirect) ---------- */
  function signIn() {
    var back = new URL('auth.html', location.href).href;
    var url = BASE + '/auth/v1/authorize?provider=google&redirect_to=' + encodeURIComponent(back);
    var w = null;
    try { w = window.open(url, 'pcs-auth', 'width=480,height=640'); } catch (e) {}
    if (!w) { save('pcs.returnTo', location.href); location.href = url; }
    else setSheetBusy('Finish signing in with Google in the new window…');
  }
  async function onSignedIn() {
    session = load(LS_S);
    if (!session) return;
    try { await refreshAccount(); } catch (e) {}
    closeSheet();
    toastMsg('Signed in as ' + userEmail());
    if (pendingStart && lastS && lastS.file) { pendingStart = false; resume(); }
  }
  window.addEventListener('message', function (e) { if (e.origin === location.origin && e.data && e.data.type === 'pcs-auth') onSignedIn(); });
  window.addEventListener('storage', function (e) { if (e.key === LS_S && e.newValue) onSignedIn(); });

  async function signOut() {
    try { await api('/auth/v1/logout'); } catch (e) {}
    clearLocal(); render(); closeSheet(); toastMsg('Signed out');
  }

  /* ---------- gate around splitting ---------- */
  async function resume() {
    if (await beforeStart(lastS)) window.__appApi.startJob();
  }
  async function beforeStart(S) {
    lastS = S;
    if (!ON) return true;
    if (!session) {
      pendingStart = true;
      openSignin('Sign in to split this book. Free accounts can split ' + freeBooks() + ' books up to ' + freeMB() + ' MB each — no card needed.');
      return false;
    }
    if (!navigator.onLine) {
      if (account && account.pro && (account.plan === 'lifetime' || new Date(account.pro_until) > new Date())) { currentJob = null; return true; }
      toastMsg('Connect to the internet to start (free books are counted online).');
      return false;
    }
    try {
      var r = await rpc('start_job', { p_name: S.file.name, p_size: S.file.size, p_pages: S.n });
      account = r.account; save(LS_A, account); render();
      if (r.allowed) {
        currentJob = r.job_id; pendingStart = false;
        if (r.used_credit) toastMsg('Used 1 book credit — this book is unlocked for good' + (credits() ? ' (' + credits() + ' left).' : '.'));
        return true;
      }
      pendingStart = true;
      openPaywall(r.reason, S);
      return false;
    } catch (e) {
      if (e.message === 'signin') { pendingStart = true; openSignin('Your sign-in expired. Please sign in again.'); }
      else toastMsg('Could not check your account: ' + e.message);
      return false;
    }
  }
  async function afterDone() {
    if (!ON || !currentJob) return;
    var job = currentJob; currentJob = null;
    try { account = await rpc('finish_job', { p_job: job }); save(LS_A, account); render(); }
    catch (e) { save(LS_F, job); }
  }
  async function retryFinish() {
    var job = load(LS_F);
    if (!job || !session) return;
    try { account = await rpc('finish_job', { p_job: job }); save(LS_A, account); save(LS_F, null); render(); } catch (e) {}
  }

  function onFile(S) {
    lastS = S;
    var info = $('#info'); if (!info || !ON) return;
    var old = $('#plan-warn'); if (old) old.remove();
    if (isPro()) return;
    var max = freeMB() * MB;
    if (S.file.size > max) {
      info.insertAdjacentHTML('beforeend', '<div id="plan-warn" class="planwarn">This book is ' + Math.round(S.file.size / MB) + ' MB. Free accounts can split books up to ' + freeMB() + ' MB. ' +
        (credits() ? 'Splitting it will use 1 of your ' + credits() + ' book credit' + (credits() > 1 ? 's' : '') + '.' :
          'You can still check the chapters below, then unlock just this book for ' + money('single') + '. <button class="link" data-acc="pay">See options</button>') + '</div>');
    }
  }

  /* ---------- plan helpers ---------- */
  function isPro() { return !!(account && account.pro && (account.plan === 'lifetime' || new Date(account.pro_until) > new Date())); }
  function freeBooks() { var v = account && account.free_books != null ? account.free_books : LP && LP.free_books != null ? LP.free_books : C.FREE && C.FREE.books; return v != null ? v : 2; }
  function freeMB() { return account && account.free_max_bytes ? Math.round(account.free_max_bytes / MB) : (LP && LP.free_max_mb) || (C.FREE && C.FREE.maxMB) || 50; }
  function price(k) { return (account && account['price_' + k]) || (LP && LP[k]) || C.PRICES[k]; }
  function mrp(k) {
    var v = account && account['mrp_' + k] != null ? account['mrp_' + k] : LP && LP['mrp_' + k] != null ? LP['mrp_' + k] : (C.MRP || {})[k];
    return v && +v > +price(k) ? +v : null;
  }
  function money(k) { var m = mrp(k); return (m ? '<s class="mrp">' + inr(m) + '</s> ' : '') + inr(price(k)); }
  function offerLabel() {
    var l = (account && account.offer_label) || (LP && LP.offer_label) || C.OFFER_LABEL || '';
    return (mrp('single') || mrp('yearly') || mrp('lifetime')) ? l : '';
  }
  function credits() { return (account && account.credits) || 0; }
  function creditsTxt() { var c = credits(); return c ? c + ' book credit' + (c > 1 ? 's' : '') : ''; }
  function freeLeft() { return Math.max(0, freeBooks() - ((account && account.free_used) || 0)); }
  function until() { return account && account.pro_until ? new Date(account.pro_until).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : ''; }

  /* ---------- UI ---------- */
  function render() {
    var b = $('#acct-btn');
    if (b) {
      if (!ON) { b.hidden = true; }
      else if (!session) { b.hidden = false; b.className = 'acct'; b.textContent = 'Sign in'; }
      else if (isPro()) { b.hidden = false; b.className = 'acct pro'; b.textContent = account.plan === 'lifetime' ? 'Pro · Lifetime' : 'Pro'; }
      else { b.hidden = false; b.className = 'acct'; b.textContent = 'Free · ' + freeLeft() + ' left' + (credits() ? ' + ' + credits() + ' credit' + (credits() > 1 ? 's' : '') : ''); }
    }
    var pl = $('#plan-line');
    if (pl) {
      if (!ON) pl.innerHTML = '<span class="muted">Setup mode: accounts aren’t connected yet, so everything is free. Fill in config.js to turn on sign-in and payments.</span>';
      else if (!session) pl.innerHTML = 'Free accounts: ' + freeBooks() + ' books, up to ' + freeMB() + ' MB each. <button class="link" data-acc="pay">' + money('single') + ' per extra book, or Pro ' + money('yearly') + '/year</button>';
      else if (isPro()) pl.innerHTML = '<b>Pro</b> — any size, unlimited books' + (account.plan === 'yearly' ? ' · until ' + until() : '') + '.';
      else pl.innerHTML = 'Free plan: <b>' + freeLeft() + ' of ' + freeBooks() + '</b> books left, up to ' + freeMB() + ' MB each' +
        (credits() ? ' · <b>' + creditsTxt() + '</b> (any size)' : '') + '. <button class="link" data-acc="pay">' + (credits() ? 'Buy more' : 'Upgrade') + '</button>';
    }
    var pb = $('#site-foot .pricebox'); if (pb) pb.outerHTML = priceBox();
    if (lastS && lastS.file) onFile(lastS);
  }
  function priceBox() {
    var lab = offerLabel();
    return '<div class="pricebox">' + (lab ? '<p class="offer">' + esc(lab) + '</p>' : '') +
      '<div><b>Free</b><span>' + freeBooks() + ' books · up to ' + freeMB() + ' MB each</span></div>' +
      '<div><b>' + money('single') + ' per book</b><span>one extra book, any size</span></div>' +
      '<div><b>Pro ' + money('yearly') + '/year</b><span>or ' + money('lifetime') + ' lifetime · any size, unlimited</span></div>' +
      '<button class="primary" data-acc="pay">See plans</button></div>';
  }

  function sheet(html) {
    var m = $('#acc-sheet');
    m.querySelector('.accbody').innerHTML = html;
    m.hidden = false;
  }
  function closeSheet() { var m = $('#acc-sheet'); if (m) m.hidden = true; busy = false; }
  function setSheetBusy(t) { var s = $('#acc-status'); if (s) { s.textContent = t; s.hidden = false; } }
  function toastMsg(t) { if (window.__appApi) window.__appApi.toast(t); }
  function links() {
    return '<p class="legal"><a href="terms.html" target="_blank">Terms</a> · <a href="refund.html" target="_blank">Refunds</a> · <a href="privacy.html" target="_blank">Privacy</a> · <a href="contact.html" target="_blank">Contact</a></p>';
  }

  function openSignin(reason) {
    sheet('<h3>Sign in</h3><p>' + esc(reason || ('Free accounts can split ' + freeBooks() + ' books up to ' + freeMB() + ' MB each.')) + '</p>' +
      '<button class="gbtn" data-acc="google"><svg viewBox="0 0 48 48" width="20" height="20" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>Continue with Google</button>' +
      '<p class="muted small" id="acc-status" hidden></p>' +
      '<p class="muted small">We only keep your email and how many books you’ve split. Your PDFs never leave your device.</p>' + links());
  }

  function openAccount() {
    if (!session) return openSignin();
    var plan = isPro() ? (account.plan === 'lifetime' ? 'Pro — Lifetime' : 'Pro — until ' + until()) : 'Free — ' + freeLeft() + ' of ' + freeBooks() + ' books left (up to ' + freeMB() + ' MB each)' +
      (credits() ? ' + ' + creditsTxt() + ' for books of any size' : '');
    sheet('<h3>Your account</h3><dl class="facts"><div class="wide"><dt>Signed in as</dt><dd>' + esc(userEmail()) + '</dd></div><div class="wide"><dt>Plan</dt><dd>' + esc(plan) + '</dd></div></dl>' +
      '<div class="actions">' + (account && account.plan === 'lifetime' ? '' : '<button class="primary" data-acc="pay">' + (isPro() ? 'Extend or go Lifetime' : 'Upgrade to Pro') + '</button>') +
      '<button data-acc="signout">Sign out</button></div>' + links());
    refreshAccount().catch(function () {});
  }

  function openPaywall(reason, S) {
    var why = '';
    if (reason === 'size') why = 'This book is ' + Math.round(S.file.size / MB) + ' MB. Free accounts can split books up to ' + freeMB() + ' MB.';
    else if (reason === 'limit') why = 'You’ve used your ' + freeBooks() + ' free books.';
    var lifetimeOwned = account && account.plan === 'lifetime';
    var lab = offerLabel();
    var single = !isPro() ? '<button class="plan" data-acc="buy" data-plan="single" style="grid-column:1/-1"><b>' + money('single') + '</b><span>' +
      (reason ? 'just this book' : 'one extra book') + '</span><em>Any size · doesn’t expire · re-splitting the same book is free</em></button>' : '';
    sheet('<h3>' + (isPro() ? 'Extend Pro' : 'Unlock more books') + '</h3>' + (why ? '<p class="why">' + esc(why) + '</p>' : '') +
      (lab && !lifetimeOwned ? '<p class="offer">' + esc(lab) + '</p>' : '') +
      (lifetimeOwned ? '<p>You already have Lifetime Pro.</p>' :
      '<div class="plans">' + single +
        '<button class="plan" data-acc="buy" data-plan="yearly"><b>' + money('yearly') + '</b><span>for 1 year</span><em>One payment · no auto-renew</em></button>' +
        '<button class="plan best" data-acc="buy" data-plan="lifetime"><i>Best value</i><b>' + money('lifetime') + '</b><span>lifetime</span><em>Pay once, keep it</em></button>' +
      '</div>') +
      (isPro() ? '' : '<p class="muted small" style="margin:8px 0 0">Pro includes:</p>') +
      '<ul class="feat"><li>Books of any size — 300 MB, 500 MB and up</li><li>Unlimited books</li><li>Compress to your ZIP size limit</li><li>Works on all your devices with one sign-in</li></ul>' +
      '<p class="muted small" id="acc-status" hidden></p>' +
      '<p class="muted small">Secure checkout by Razorpay — UPI, cards, net banking.' + (session ? '' : ' You’ll sign in with Google first.') + '</p>' + links());
  }

  function loadRazorpay() {
    return new Promise(function (res, rej) {
      if (window.Razorpay) return res();
      var s = document.createElement('script');
      s.src = 'https://checkout.razorpay.com/v1/checkout.js';
      s.onload = function () { res(); };
      s.onerror = function () { rej(new Error('Could not load the payment window. Check your internet.')); };
      document.head.appendChild(s);
    });
  }
  async function buy(plan) {
    if (busy) return;
    if (!session) { pendingStart = pendingStart || false; return openSignin('Sign in first so Pro is linked to your account.'); }
    busy = true;
    setSheetBusy('Opening secure checkout…');
    try {
      var creditsBefore = credits();
      var o = await fn('create-order', { plan: plan });
      if (o.error) throw new Error(o.error);
      await loadRazorpay();
      var rz = new window.Razorpay({
        key: o.key_id || C.RAZORPAY_KEY_ID, amount: o.amount, currency: o.currency || 'INR', order_id: o.order_id,
        name: C.BRAND || 'Auto PDF Splitter', description: plan === 'lifetime' ? 'Pro — Lifetime' : plan === 'single' ? '1 book credit' : 'Pro — 1 year',
        prefill: { email: userEmail() }, theme: { color: '#0d6b63' },
        handler: function (resp) { confirmPayment(resp, plan, creditsBefore); },
        modal: { ondismiss: function () { busy = false; setSheetBusy('Payment window closed. No money was taken.'); } },
      });
      rz.on('payment.failed', function (r) { busy = false; setSheetBusy('Payment failed: ' + ((r && r.error && r.error.description) || 'please try again') + '.'); });
      rz.open();
    } catch (e) {
      busy = false;
      if (e.message === 'signin') openSignin('Please sign in again.');
      else setSheetBusy(e.message);
    }
  }
  async function confirmPayment(resp, plan, creditsBefore) {
    var single = plan === 'single';
    var done = function () { return single ? credits() > (creditsBefore || 0) : isPro(); };
    setSheetBusy(single ? 'Payment received — adding your book credit…' : 'Payment received — activating Pro…');
    try {
      var v = await fn('verify-payment', resp);
      account = v.account; save(LS_A, account);
    } catch (e) {
      // The webhook will still upgrade the account; poll for it.
      for (var i = 0; i < 6 && !done(); i++) {
        await new Promise(function (r) { setTimeout(r, 4000); });
        try { await refreshAccount(); } catch (e2) {}
      }
    }
    busy = false;
    render();
    if (single && done()) {
      sheet('<h3>Book credit added 🎉</h3><p>You have ' + esc(creditsTxt()) + '. ' + (pendingStart ? 'It will be used for this book now.' : 'It’s used when you split a book that’s over the free limit, and never expires.') + '</p>' +
        '<div class="actions"><button class="primary" data-acc="done">' + (pendingStart ? 'Split my book now' : 'Done') + '</button></div>');
    } else if (!single && isPro()) {
      sheet('<h3>You’re Pro 🎉</h3><p>' + (account.plan === 'lifetime' ? 'Lifetime access is active.' : 'Active until ' + esc(until()) + '.') + ' Thank you for supporting the app.</p>' +
        '<div class="actions"><button class="primary" data-acc="done">' + (pendingStart ? 'Split my book now' : 'Done') + '</button></div>');
    } else {
      setSheetBusy('We got your payment but couldn’t ' + (single ? 'add the credit' : 'activate Pro') + ' yet. Reload in a minute — if it still says Free, email ' + (C.CONTACT_EMAIL || 'us') + ' with your payment ID: ' + (resp.razorpay_payment_id || '') + '.');
    }
  }

  /* ---------- wiring ---------- */
  function build() {
    var hdr = $('header.top');
    if (hdr && !$('#acct-btn')) {
      var b = document.createElement('button');
      b.id = 'acct-btn'; b.className = 'acct'; b.hidden = true;
      b.addEventListener('click', openAccount);
      hdr.appendChild(b);
    }
    var set = $('#v-edit .settings');
    if (set && !$('#plan-line')) set.insertAdjacentHTML('beforebegin', '<div id="plan-line" class="planline"></div>');
    var pick = $('#v-pick');
    if (pick && !$('#site-foot')) {
      pick.insertAdjacentHTML('beforeend', '<div id="site-foot" class="sitefoot">' + priceBox() + links() + '</div>');
    }
    document.head.insertAdjacentHTML('beforeend', '<style>s.mrp{font-size:.62em;color:var(--muted);font-family:inherit;font-weight:400;margin-right:2px}' +
      '.offer{grid-column:1/-1;margin:0 0 4px;font-size:13px;font-weight:700;color:var(--accent)}.offer:before{content:"🎉 "}</style>');
    document.body.insertAdjacentHTML('beforeend', '<div class="modal" id="acc-sheet" hidden><div class="sheet accsheet"><div class="row" style="justify-content:flex-end"><button class="link" data-acc="close">Close</button></div><div class="accbody"></div></div></div>');
    document.addEventListener('click', function (e) {
      var t = e.target.closest('[data-acc]'); if (!t) return;
      var a = t.dataset.acc;
      if (a === 'google') signIn();
      else if (a === 'close') { closeSheet(); }
      else if (a === 'signout') signOut();
      else if (a === 'pay') { if (!ON) return toastMsg('Payments aren’t set up yet (config.js).'); openPaywall(null, lastS); }
      else if (a === 'buy') buy(t.dataset.plan);
      else if (a === 'done') { closeSheet(); if (pendingStart && lastS && lastS.file) { pendingStart = false; resume(); } }
    });
    $('#acc-sheet').addEventListener('click', function (e) { if (e.target.id === 'acc-sheet') closeSheet(); });
    // the site name comes from BRAND in config.js
    if (C.BRAND) {
      document.title = C.BRAND;
      var h1 = document.querySelector('header.top h1'); if (h1) h1.textContent = C.BRAND;
    }
    render();
    loadPrices();
    if (ON && session) { refreshAccount().catch(function () {}); retryFinish(); }
  }

  window.__gate = { beforeStart: beforeStart, afterDone: afterDone, onFile: onFile };
  window.__acct = { refreshAccount: refreshAccount, openPaywall: openPaywall, state: function () { return { session: session, account: account }; } };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build); else build();
})();
