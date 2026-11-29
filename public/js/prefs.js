const THEMES = ['light', 'dark', 'coffee'];
const SIZES = ['small', 'normal', 'large'];

export function applyPrefs({ theme, textSize } = {}) {
  const root = document.documentElement;
  root.setAttribute('data-theme', THEMES.includes(theme) ? theme : 'light');
  root.setAttribute('data-text', SIZES.includes(textSize) ? textSize : 'normal');
}

export function applyBranding(b = {}) {
  const root = document.documentElement;
  const name = b.companyName || 'Support Desk';
  document.title = name;
  document.querySelectorAll('.company-name').forEach((el) => { el.textContent = name; });
  if (/^#[0-9a-fA-F]{6}$/.test(b.accent || '')) root.style.setProperty('--accent', b.accent);
  document.querySelectorAll('.company-logo').forEach((img) => {
    if (b.hasLogo) { img.setAttribute('src', '/api/branding/logo'); img.hidden = false; } else { img.hidden = true; }
  });
  root.classList.toggle('has-bg', !!b.hasBackground);
}
