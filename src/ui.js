// Interface behaviour that needs no game state: trail-map search, the desktop controls panel, and the
// controls help in the pause menu. Works on the page's DOM only, so it loads before the resort is built.
import { pref } from './riders.js';

const $ = id => document.getElementById(id);

// Trail map: filter both destination lists as you type, opening the list that has matches.
{
  const input = $('mapSearch'), empty = $('mapSearchEmpty');
  const lists = [...document.querySelectorAll('#map .lift-list')];
  const norm = t => t.toLowerCase().normalize('NFKC').replace(/\s+/g, ' ').trim();
  const filter = () => {
    const q = norm(input.value);
    let total = 0;
    const hits = lists.map(list => {
      let n = 0;
      for (const item of list.querySelectorAll('.lift-list-items button')) {
        const show = !q || norm(item.textContent).includes(q);
        item.hidden = !show; n += show;
      }
      total += n;
      return n;
    });
    empty.hidden = !q || total > 0;
    if (q && total && !lists.some((l, i) => l.open && hits[i])) {
      const first = lists[hits.findIndex(n => n > 0)];
      if (first) first.open = true;
    }
  };
  input.addEventListener('input', filter);
  input.addEventListener('keydown', e => {
    e.stopPropagation();   // typing "m" or "r" here must not close the map or respawn
    if (e.key === 'Escape' && input.value) { e.preventDefault(); input.value = ''; filter(); }
    if (e.key === 'Enter') {
      const first = lists.find(l => l.open)?.querySelector('.lift-list-items button:not([hidden])');
      first?.click();
    }
  });
}

// Desktop controls panel: H or the button folds it away; it folds itself after the first minute of riding.
{
  const panel = $('keys'), button = $('keysToggle');
  let auto = pref.get('keysPanel') == null;
  const set = (open, save = true) => {
    panel.classList.toggle('folded', !open);
    button.setAttribute('aria-expanded', String(open));
    if (save) { pref.set('keysPanel', open ? 'open' : 'folded'); auto = false; }
  };
  set(pref.get('keysPanel') !== 'folded', false);
  button.addEventListener('click', () => set(panel.classList.contains('folded')));
  addEventListener('keydown', e => {
    if (e.repeat || e.key.toLowerCase() !== 'h' || e.target.closest?.('select, input, textarea')) return;
    set(panel.classList.contains('folded'));
  });
  $('start').addEventListener('click', () => setTimeout(() => { if (auto) set(false, false); }, 60000), { once: true });
}

// Pause menu: the same controls list the intro card shows, for whichever input this device has.
{
  const help = $('pauseHelp');
  for (const dl of document.querySelectorAll('#intro dl')) help.append(dl.cloneNode(true));
}
