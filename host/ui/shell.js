// The sidebar. `shell` is what shell-preload.js offers this page.
const $ = (id) => document.getElementById(id);
const buttons = [...document.querySelectorAll('[data-go]')];

for (const b of buttons) b.addEventListener('click', () => shell.go(b.dataset.go));
$('update').addEventListener('click', () => shell.go('pc'));

shell.onState(({ where, account, pc, update, version }) => {
  for (const b of buttons) {
    if (b.dataset.go === where) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    b.hidden = ('signedIn' in b.dataset && !account.signedIn) || ('admin' in b.dataset && !(account.signedIn && account.admin)) || ('linked' in b.dataset && !pc.linked);
  }
  $('pcName').textContent = pc.name;
  $('pcName').classList.toggle('off', !pc.ready);
  $('pcStatus').textContent = pc.status;
  $('update').hidden = !update;
  $('update').textContent = update ? `Version ${update} is out. See how to get it` : '';
  $('version').textContent = `Version ${version}`;
});
