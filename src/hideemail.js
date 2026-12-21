'use strict';
// Hide-email for screen recording: blur leaf elements whose text looks
// like an email address, on muse.ai pages only. The scan happens inside
// the page; only a count comes back — emails are never read out, stored,
// or logged. DOM-fragile by nature: if muse.ai changes markup, some
// emails may stay visible. Default OFF.

const HIDE_EMAIL_CSS = '.muse-multi-hide-email { filter: blur(6px) !important; }';

// Returns a script that installs (or removes) the blur + a
// MutationObserver so newly rendered emails are blurred too.
function hideEmailScript(enabled) {
  if (!enabled) {
    return `(() => {
  if (window.__museMultiHideEmailObserver) {
    window.__museMultiHideEmailObserver.disconnect();
    window.__museMultiHideEmailObserver = null;
  }
  document.querySelectorAll('.muse-multi-hide-email')
    .forEach((el) => el.classList.remove('muse-multi-hide-email'));
  const style = document.getElementById('muse-multi-hide-email-style');
  if (style) style.remove();
  return 0;
})()`;
  }
  return `(() => {
  const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}/;
  if (!document.getElementById('muse-multi-hide-email-style')) {
    const style = document.createElement('style');
    style.id = 'muse-multi-hide-email-style';
    style.textContent = ${JSON.stringify(HIDE_EMAIL_CSS)};
    document.head.appendChild(style);
  }
  const scan = () => {
    let count = 0;
    const els = document.querySelectorAll('span, div, p, a, li, td, button');
    for (const el of els) {
      if (el.children.length > 2) continue; // leaf-ish elements only
      const text = String(el.innerText || el.textContent || '');
      if (text.length > 200) continue;
      if (EMAIL_RE.test(text)) { el.classList.add('muse-multi-hide-email'); count += 1; }
    }
    return count;
  };
  const first = scan();
  if (window.__museMultiHideEmailObserver) window.__museMultiHideEmailObserver.disconnect();
  let timer = null;
  window.__museMultiHideEmailObserver = new MutationObserver(() => {
    if (timer) return;
    timer = setTimeout(() => { timer = null; scan(); }, 500);
  });
  window.__museMultiHideEmailObserver.observe(document.body, { childList: true, subtree: true });
  return first;
})()`;
}

module.exports = { HIDE_EMAIL_CSS, hideEmailScript };
