const region = document.getElementById('toasts');

/** Shows a message, optionally with one action: { label, run } or { label, href }. */
export function toast(message, { kind = 'info', action, duration = action || kind === 'error' ? 9000 : 4000 } = {}) {
  const node = document.createElement('div');
  node.className = `toast ${kind}`;
  const text = document.createElement('span');
  text.textContent = message;
  node.append(text);
  const close = () => {
    clearTimeout(timer);
    node.classList.add('leaving');
    setTimeout(() => node.remove(), 180);
  };
  if (action) {
    const control = document.createElement(action.href ? 'a' : 'button');
    control.textContent = action.label;
    if (action.href) Object.assign(control, { href: action.href, target: '_blank', rel: 'noopener noreferrer' });
    else control.type = 'button';
    control.addEventListener('click', () => {
      close();
      action.run?.();
    });
    node.append(control);
  }
  const dismiss = document.createElement('button');
  dismiss.type = 'button';
  dismiss.className = 'dismiss';
  dismiss.setAttribute('aria-label', 'Dismiss');
  dismiss.textContent = '×';
  dismiss.addEventListener('click', close);
  node.append(dismiss);
  const timer = setTimeout(close, duration);
  while (region.children.length > 2) region.firstChild.remove();
  region.append(node);
  return close;
}
